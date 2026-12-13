import { ulid } from "ulid";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";
import { approveExpense, recordExpense, resubmitExpense } from "./db/expenses.js";
import { PAY_METHODS } from "./db/invoices.js";

const day = (v: unknown) =>
  v instanceof Date
    ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`
    : String(v);
const Expense = z.object({
  id: z.string(),
  eventId: z.string(),
  description: z.string(),
  paidTo: z.string().nullable(),
  amountMinor: z.number().int(),
  currency: z.string(),
  method: z.string(),
  paidOn: z.string(),
  /** Paid against a vendor bill (FR-7.5): change it on the bill, not here */
  fromBill: z.boolean(),
  /** FR-11.2: only approved expenses count against the budget and profit */
  status: z.enum(["submitted", "approved", "rejected"]),
  reviewComment: z.string().nullable(),
  /** Recorded by the person asking: they can fix and resend it when it's rejected */
  mine: z.boolean(),
  /** The person asking may approve or reject it */
  canReview: z.boolean(),
  /** The recorder paid with their own money: the agency owes it back (FR-11.4) */
  paidPersonally: z.boolean(),
});

/** BRL-07 defaults, in BDT minor units: within the limit an expense is approved at once. null: no limit. */
export const DEFAULT_LIMITS: Record<string, number | null> = { owner: null, finance: null, planner: 2_000_000 };
export const LIMIT_ROLES = ["planner", "finance"] as const;
export const REVIEWERS = new Set(["owner", "finance"]);
type Limits = Record<string, number | null>;

async function limits(pool: DbPool, tenantId: string): Promise<Limits> {
  const { rows } = await pool.query<{ role: string; limit_minor: string | null }>(
    "SELECT role, limit_minor FROM expense_limits WHERE tenant_id = $1",
    [tenantId],
  );
  const out: Limits = { ...DEFAULT_LIMITS };
  for (const r of rows) out[r.role] = r.limit_minor == null ? null : Number(r.limit_minor);
  return out;
}
/** Whether this role may spend this much without anyone approving it. A role we don't know gets no limit at all. */
export function withinLimit(all: Limits, role: string | undefined, amountMinor: number, currency: string): boolean {
  const limit = role && role in all ? all[role] : 0;
  return limit === null || (currency === "BDT" && amountMinor <= (limit ?? 0));
}
type Row = Record<string, unknown>;
const toExpense = (r: Row, me?: { userId: string; role?: string | undefined; limits: Limits }) => ({
  id: String(r.id),
  eventId: String(r.event_id),
  description: String(r.description),
  paidTo: (r.paid_to as string | null) ?? null,
  amountMinor: Number(r.amount_minor),
  currency: String(r.currency).trim(),
  method: String(r.method),
  paidOn: day(r.paid_on),
  fromBill: r.bill_payment_id != null,
  status: String(r.status) as "submitted" | "approved" | "rejected",
  reviewComment: (r.review_comment as string | null) ?? null,
  paidPersonally: r.paid_personally === true,
  mine: String(r.recorded_by) === me?.userId,
  // Nobody approves their own expense above their own limit (BRL-07).
  canReview:
    r.status === "submitted" &&
    REVIEWERS.has(me?.role ?? "") &&
    (String(r.recorded_by) !== me?.userId ||
      withinLimit(me.limits, me.role, Number(r.amount_minor), String(r.currency).trim())),
});

/** Event expenses (FR-11.1): what the agency paid out for an event, and the total for its profit. */
export function expenseRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return deps.pool;
  };
  const tags = ["money"];

  v1.get(
    "/expenses",
    {
      schema: {
        tags,
        summary: "An event's expenses, newest first, with the total approved and the total waiting for approval",
        querystring: z.object({ eventId: z.string().length(26) }),
        response: {
          200: z.object({ expenses: z.array(Expense), totalMinor: z.number().int(), waitingMinor: z.number().int() }),
        },
      },
    },
    async (req) => {
      const { tenantId, userId } = member(req);
      const { rows } = await pool().query<Row>(
        "SELECT * FROM expenses WHERE tenant_id = $1 AND event_id = $2 ORDER BY paid_on DESC, created_at DESC",
        [tenantId, req.query.eventId],
      );
      const me = { userId, role: req.rallyContext?.role, limits: await limits(pool(), tenantId) };
      const expenses = rows.map((r) => toExpense(r, me));
      const sum = (status: string) =>
        expenses.filter((e) => e.status === status).reduce((a, e) => a + e.amountMinor, 0);
      return { expenses, totalMinor: sum("approved"), waitingMinor: sum("submitted") };
    },
  );

  v1.post(
    "/expenses",
    {
      schema: {
        tags,
        summary: "Record money paid out for an event; over the recorder's role limit it waits for approval",
        body: z.object({
          eventId: z.string().length(26),
          description: z.string().trim().min(1).max(200),
          paidTo: z
            .string()
            .trim()
            .max(160)
            .nullish()
            .transform((v) => v || null),
          amountMinor: z.number().int().min(1).max(1e13),
          currency: z.string().length(3).default("BDT"),
          method: z.enum(PAY_METHODS),
          paidOn: z.iso.date(),
          paidPersonally: z.boolean().default(false),
        }),
        response: { 201: Expense },
      },
    },
    async (req, reply) => {
      const { tenantId, userId } = member(req);
      const b = req.body;
      const id = ulid();
      const ok = withinLimit(await limits(pool(), tenantId), req.rallyContext?.role, b.amountMinor, b.currency);
      const status: "approved" | "submitted" = ok ? "approved" : "submitted";
      await recordExpense(pool(), { id, tenantId, ...b, recordedBy: userId, status });
      return reply
        .code(201)
        .send({ id, ...b, fromBill: false, status, reviewComment: null, mine: true, canReview: false });
    },
  );

  v1.delete(
    "/expenses/:id",
    {
      schema: {
        tags,
        summary: "Delete an expense recorded by mistake",
        params: z.object({ id: z.string().length(26) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      const r = await pool().query<{ bill_payment_id: string | null }>(
        "DELETE FROM expenses WHERE tenant_id = $1 AND id = $2 AND bill_payment_id IS NULL RETURNING id",
        [tenantId, req.params.id],
      );
      if (!r.rowCount) {
        const bill = await pool().query("SELECT 1 FROM expenses WHERE tenant_id = $1 AND id = $2", [
          tenantId,
          req.params.id,
        ]);
        if (bill.rowCount)
          throw new AppError("conflict", "This was paid against a vendor bill, so it can't be deleted here");
        throw new AppError("not-found", "No such expense");
      }
      return reply.code(204).send(null);
    },
  );

  const Ids = z.object({ id: z.string().length(26) });
  /** Finance or the owner reviews; nobody approves their own expense above their own limit (BRL-07). */
  const review = async (req: { rallyContext?: { role?: string } }, tenantId: string, userId: string, id: string) => {
    const role = req.rallyContext?.role;
    if (!REVIEWERS.has(role ?? "")) throw new AppError("forbidden", "Only finance or the owner can approve expenses");
    const { rows } = await pool().query<Row>("SELECT * FROM expenses WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
    const x = rows[0];
    if (!x) throw new AppError("not-found", "No such expense");
    if (x.status !== "submitted") throw new AppError("conflict", "This expense isn't waiting for approval");
    if (
      String(x.recorded_by) === userId &&
      !withinLimit(await limits(pool(), tenantId), role, Number(x.amount_minor), String(x.currency).trim())
    )
      throw new AppError("forbidden", "You can't approve your own expense above your limit: ask someone else");
  };

  v1.post(
    "/expenses/:id/approve",
    {
      schema: {
        tags,
        summary: "Approve an expense that is over its recorder's limit (finance or owner)",
        params: Ids,
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { tenantId, userId } = member(req);
      await review(req, tenantId, userId, req.params.id);
      if (!(await approveExpense(pool(), tenantId, req.params.id, userId)))
        throw new AppError("conflict", "This expense isn't waiting for approval");
      return reply.code(204).send(null);
    },
  );

  v1.post(
    "/expenses/:id/reject",
    {
      schema: {
        tags,
        summary: "Reject an expense with a comment; the recorder can fix it and send it again",
        params: Ids,
        body: z.object({ comment: z.string().trim().min(1).max(300) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { tenantId, userId } = member(req);
      await review(req, tenantId, userId, req.params.id);
      await pool().query(
        `UPDATE expenses SET status = 'rejected', reviewed_by = $3, reviewed_at = now(), review_comment = $4
         WHERE tenant_id = $1 AND id = $2 AND status = 'submitted'`,
        [tenantId, req.params.id, userId, req.body.comment],
      );
      return reply.code(204).send(null);
    },
  );

  v1.put(
    "/expenses/:id",
    {
      schema: {
        tags,
        summary: "Fix your own rejected or waiting expense and send it again",
        params: Ids,
        body: z.object({
          description: z.string().trim().min(1).max(200),
          paidTo: z
            .string()
            .trim()
            .max(160)
            .nullish()
            .transform((v) => v || null),
          amountMinor: z.number().int().min(1).max(1e13),
          method: z.enum(PAY_METHODS),
          paidOn: z.iso.date(),
          paidPersonally: z.boolean().default(false),
        }),
        response: { 200: z.object({ status: z.enum(["submitted", "approved"]) }) },
      },
    },
    async (req) => {
      const { tenantId, userId } = member(req);
      const { rows } = await pool().query<{ event_id: string; currency: string }>(
        "SELECT event_id, currency FROM expenses WHERE tenant_id = $1 AND id = $2",
        [tenantId, req.params.id],
      );
      if (!rows[0]) throw new AppError("not-found", "No such expense");
      const currency = rows[0].currency.trim();
      const b = req.body;
      const ok = withinLimit(await limits(pool(), tenantId), req.rallyContext?.role, b.amountMinor, currency);
      const status: "approved" | "submitted" = ok ? "approved" : "submitted";
      const done = await resubmitExpense(pool(), {
        id: req.params.id,
        tenantId,
        eventId: rows[0].event_id,
        currency,
        recordedBy: userId,
        ...b,
        status,
      });
      if (!done) throw new AppError("conflict", "Only your own expense that is rejected or waiting can be changed");
      return { status };
    },
  );

  v1.get(
    "/expense-limits",
    {
      schema: {
        tags,
        summary: "Up to how much each role's expenses are approved at once (BDT; null: no limit)",
        response: { 200: z.object({ limits: z.record(z.string(), z.number().int().nullable()) }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      return { limits: await limits(pool(), tenantId) };
    },
  );

  v1.put(
    "/expense-limits/:role",
    {
      schema: {
        tags,
        summary: "Change a role's approval limit (owner only)",
        params: z.object({ role: z.enum(LIMIT_ROLES) }),
        body: z.object({ limitMinor: z.number().int().min(0).max(1e13).nullable() }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      if (req.rallyContext?.role !== "owner") throw new AppError("forbidden", "Only the owner can change limits");
      await pool().query(
        `INSERT INTO expense_limits (tenant_id, role, limit_minor) VALUES ($1, $2, $3)
         ON CONFLICT (tenant_id, role) DO UPDATE SET limit_minor = EXCLUDED.limit_minor`,
        [tenantId, req.params.role, req.body.limitMinor],
      );
      return reply.code(204).send(null);
    },
  );
}
