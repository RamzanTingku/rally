import { ulid } from "ulid";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, typedDate } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";
import { REVIEWERS } from "./expenses.js";
import { settleUp } from "./settle.js";

const AGENCY = "agency";
const Party = z.union([z.literal(AGENCY), z.string().length(26)]);
const Move = z.object({ from: z.string(), to: z.string(), amountMinor: z.number().int() });

/**
 * Reimbursements and settle-up (FR-11.4). A member who paid an approved expense with their own money is owed it;
 * money the agency or a member hands over (an advance, a reimbursement) moves the balances the other way.
 */
export function reimbursementRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return deps.pool;
  };
  const tags = ["money"];

  v1.get(
    "/reimbursements",
    {
      schema: {
        tags,
        summary:
          "Who is owed what (positive) or owes (negative), the fewest transfers to settle up, and past transfers",
        querystring: z.object({ currency: z.string().length(3).default("BDT") }),
        response: {
          200: z.object({
            balances: z.array(z.object({ party: z.string(), balanceMinor: z.number().int() })),
            suggested: z.array(Move),
            history: z.array(
              Move.extend({ id: z.string(), note: z.string().nullable(), paidOn: z.string(), currency: z.string() }),
            ),
          }),
        },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const currency = req.query.currency;
      const { rows } = await pool().query<{ party: string; balance: string }>(
        `SELECT party, sum(amount) AS balance FROM (
           SELECT recorded_by::text AS party, amount_minor AS amount FROM expenses
             WHERE tenant_id = $1 AND currency = $2 AND status = 'approved' AND paid_personally
           UNION ALL
           SELECT '${AGENCY}', -amount_minor FROM expenses
             WHERE tenant_id = $1 AND currency = $2 AND status = 'approved' AND paid_personally
           UNION ALL
           SELECT from_party, amount_minor FROM staff_transfers WHERE tenant_id = $1 AND currency = $2
           UNION ALL
           SELECT to_party, -amount_minor FROM staff_transfers WHERE tenant_id = $1 AND currency = $2
         ) b GROUP BY party HAVING sum(amount) <> 0 ORDER BY sum(amount) DESC, party`,
        [tenantId, currency],
      );
      const balances = rows.map((r) => ({ party: r.party.trim(), balanceMinor: Number(r.balance) }));
      const { rows: past } = await pool().query<Record<string, unknown>>(
        `SELECT id, from_party, to_party, amount_minor, currency, note, to_char(paid_on, 'YYYY-MM-DD') AS paid_on
         FROM staff_transfers WHERE tenant_id = $1 AND currency = $2 ORDER BY paid_on DESC, created_at DESC LIMIT 50`,
        [tenantId, currency],
      );
      return {
        balances,
        suggested: settleUp(Object.fromEntries(balances.map((b) => [b.party, b.balanceMinor]))),
        history: past.map((r) => ({
          id: String(r.id),
          from: String(r.from_party),
          to: String(r.to_party),
          amountMinor: Number(r.amount_minor),
          currency: String(r.currency).trim(),
          note: (r.note as string | null) ?? null,
          paidOn: String(r.paid_on),
        })),
      };
    },
  );

  v1.post(
    "/reimbursements",
    {
      schema: {
        tags,
        summary: "Record money handed over between the agency and a member: an advance, a reimbursement, a settle-up",
        body: z.object({
          from: Party,
          to: Party,
          amountMinor: z.number().int().min(1).max(1e13),
          currency: z.string().length(3).default("BDT"),
          note: z
            .string()
            .trim()
            .max(200)
            .nullish()
            .transform((v) => v || null),
          paidOn: typedDate(),
        }),
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (req, reply) => {
      const { tenantId, userId } = member(req);
      if (!REVIEWERS.has(req.rallyContext?.role ?? ""))
        throw new AppError("forbidden", "Only finance or the owner can record reimbursements");
      const b = req.body;
      if (b.from === b.to) throw new AppError("validation", "Choose two different people");
      const id = ulid();
      await pool().query(
        `INSERT INTO staff_transfers (id, tenant_id, from_party, to_party, amount_minor, currency, note, paid_on,
           recorded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [id, tenantId, b.from, b.to, b.amountMinor, b.currency, b.note, b.paidOn, userId],
      );
      return reply.code(201).send({ id });
    },
  );
}
