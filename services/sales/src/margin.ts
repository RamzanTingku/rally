import { z } from "zod";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";
import { quoteStore, type Quote } from "./db/quotes.js";

export const DEFAULT_MIN_MARGIN_BP = 1500;
const STATES = ["not-needed", "needed", "requested", "approved", "rejected"] as const;
type State = (typeof STATES)[number];
const pct = (bp: number) => `${(bp / 100).toFixed(1).replace(/\.0$/, "")}%`;

export async function minMarginBp(pool: DbPool, tenantId: string): Promise<number> {
  const { rows } = await pool.query<{ min_margin_bp: number }>(
    "SELECT min_margin_bp FROM quote_settings WHERE tenant_id = $1",
    [tenantId],
  );
  return rows[0]?.min_margin_bp ?? DEFAULT_MIN_MARGIN_BP;
}

/** Where a quote stands on FR-4.4. A decision only counts for the version the owner saw: an edit asks again. */
export function marginState(q: Quote, minBp: number): State {
  if (q.lines.length === 0 || q.totals.marginBp >= minBp) return "not-needed";
  const a = q.marginApproval;
  if (a.decision && a.decidedVersion === q.version) return a.decision;
  return a.requestedAt ? "requested" : "needed";
}

const isOwner = (req: FastifyRequest) => req.rallyContext?.role === "owner";

/**
 * Called before a quote is sent (FR-4.4). Below the agency's minimum margin, only an approved quote goes out;
 * the owner may send it anyway, and that is recorded as their approval.
 */
export async function checkMarginBeforeSend(pool: DbPool, req: FastifyRequest, q: Quote): Promise<void> {
  const { tenantId, userId } = member(req);
  const minBp = await minMarginBp(pool, tenantId);
  const state = marginState(q, minBp);
  if (state === "not-needed" || state === "approved") return;
  if (!isOwner(req))
    throw new AppError(
      "forbidden",
      `This quote's margin is ${pct(q.totals.marginBp)}, below your agency's ${pct(minBp)}. Ask the owner to approve it first.`,
    );
  await pool.query(
    `UPDATE quotes SET margin_decision = 'approved', margin_decided_by = $3, margin_decided_at = now(),
       margin_decided_version = version, margin_decision_note = 'Sent by the owner', margin_requested_at = NULL
     WHERE tenant_id = $1 AND id = $2`,
    [tenantId, q.id, userId],
  );
}

/** Low-margin approval (FR-4.4): planners ask, the owner approves or rejects, and the decision is kept. */
export function marginRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const tags = ["sales"];
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "sales has no database connection");
    return deps.pool;
  };
  const Id = z.object({ id: z.string().length(26) });
  const MarginState = z.object({
    state: z.enum(STATES),
    marginBp: z.number(),
    minMarginBp: z.number().int(),
    note: z.string().nullable(),
    /** The person asking is the owner and can decide */
    canDecide: z.boolean(),
  });
  const load = async (req: FastifyRequest, id: string) => {
    const { tenantId } = member(req);
    const q = await quoteStore(pool()).get(tenantId, id);
    if (!q) throw new AppError("not-found", "No such quote");
    const minBp = await minMarginBp(pool(), tenantId);
    return { q, minBp, state: marginState(q, minBp) };
  };
  const view = (req: FastifyRequest, l: Awaited<ReturnType<typeof load>>) => ({
    state: l.state,
    marginBp: l.q.totals.marginBp,
    minMarginBp: l.minBp,
    note: l.q.marginApproval.decidedVersion === l.q.version ? l.q.marginApproval.note : null,
    canDecide:
      isOwner(req) && (l.state === "needed" || l.state === "requested") && ["draft", "sent"].includes(l.q.status),
  });

  v1.get(
    "/quotes/:id/margin",
    {
      schema: {
        tags,
        summary: "Whether the quote's margin needs the owner's approval before it is sent, and where that stands",
        params: Id,
        response: { 200: MarginState },
      },
    },
    async (req) => view(req, await load(req, req.params.id)),
  );

  v1.post(
    "/quotes/:id/margin/request",
    {
      schema: {
        tags,
        summary: "Ask the owner to approve a low-margin quote; it then waits in their approvals",
        params: Id,
        response: { 200: MarginState },
      },
    },
    async (req) => {
      const l = await load(req, req.params.id);
      if (l.state !== "needed" && l.state !== "rejected")
        throw new AppError("conflict", "This quote doesn't need approval now");
      await pool().query(
        `UPDATE quotes SET margin_requested_at = now(), margin_requested_by = $3, margin_decision = NULL,
           margin_decided_version = NULL WHERE tenant_id = $1 AND id = $2`,
        [member(req).tenantId, req.params.id, member(req).userId],
      );
      return view(req, await load(req, req.params.id));
    },
  );

  v1.post(
    "/quotes/:id/margin/decide",
    {
      schema: {
        tags,
        summary: "The owner approves or rejects a low-margin quote, with an optional note; recorded for this version",
        params: Id,
        body: z.object({ approve: z.boolean(), note: z.string().trim().max(300).optional() }),
        response: { 200: MarginState },
      },
    },
    async (req) => {
      if (!isOwner(req)) throw new AppError("forbidden", "Only the owner can approve a low-margin quote");
      const l = await load(req, req.params.id);
      if (!view(req, l).canDecide) throw new AppError("conflict", "This quote doesn't need a decision now");
      await pool().query(
        `UPDATE quotes SET margin_decision = $3, margin_decided_by = $4, margin_decided_at = now(),
           margin_decided_version = version, margin_decision_note = $5, margin_requested_at = NULL
         WHERE tenant_id = $1 AND id = $2`,
        [
          member(req).tenantId,
          req.params.id,
          req.body.approve ? "approved" : "rejected",
          member(req).userId,
          req.body.note || null,
        ],
      );
      return view(req, await load(req, req.params.id));
    },
  );

  v1.get(
    "/quote-approvals",
    {
      schema: {
        tags,
        summary: "Low-margin quotes waiting for the owner (empty for everyone else)",
        response: {
          200: z.object({
            quotes: z.array(
              z.object({ id: z.string(), number: z.number(), title: z.string(), clientName: z.string() }),
            ),
          }),
        },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      if (!isOwner(req)) return { quotes: [] };
      const { rows } = await pool().query<{ id: string; number: number; title: string; client_name: string }>(
        `SELECT id, number, title, client_name FROM quotes
         WHERE tenant_id = $1 AND margin_requested_at IS NOT NULL AND status IN ('draft', 'sent')
         ORDER BY margin_requested_at`,
        [tenantId],
      );
      return { quotes: rows.map((r) => ({ id: r.id, number: r.number, title: r.title, clientName: r.client_name })) };
    },
  );

  v1.get(
    "/quote-settings",
    {
      schema: {
        tags,
        summary: "The agency's quote rules: the minimum margin before the owner must approve",
        response: { 200: z.object({ minMarginBp: z.number().int() }) },
      },
    },
    async (req) => ({ minMarginBp: await minMarginBp(pool(), member(req).tenantId) }),
  );

  v1.put(
    "/quote-settings",
    {
      schema: {
        tags,
        summary: "Change the minimum margin (owner only)",
        body: z.object({ minMarginBp: z.number().int().min(0).max(10_000) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      if (!isOwner(req)) throw new AppError("forbidden", "Only the owner can change the minimum margin");
      await pool().query(
        `INSERT INTO quote_settings (tenant_id, min_margin_bp) VALUES ($1, $2)
         ON CONFLICT (tenant_id) DO UPDATE SET min_margin_bp = EXCLUDED.min_margin_bp`,
        [member(req).tenantId, req.body.minMarginBp],
      );
      return reply.code(204).send(null);
    },
  );
}
