import { ulid } from "ulid";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";
import { recordExpense } from "./db/expenses.js";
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
});
type Row = Record<string, unknown>;
const toExpense = (r: Row) => ({
  id: String(r.id),
  eventId: String(r.event_id),
  description: String(r.description),
  paidTo: (r.paid_to as string | null) ?? null,
  amountMinor: Number(r.amount_minor),
  currency: String(r.currency).trim(),
  method: String(r.method),
  paidOn: day(r.paid_on),
  fromBill: r.bill_payment_id != null,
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
        summary: "An event's expenses, newest first, with their total",
        querystring: z.object({ eventId: z.string().length(26) }),
        response: { 200: z.object({ expenses: z.array(Expense), totalMinor: z.number().int() }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const { rows } = await pool().query<Row>(
        "SELECT * FROM expenses WHERE tenant_id = $1 AND event_id = $2 ORDER BY paid_on DESC, created_at DESC",
        [tenantId, req.query.eventId],
      );
      const expenses = rows.map(toExpense);
      return { expenses, totalMinor: expenses.reduce((a, e) => a + e.amountMinor, 0) };
    },
  );

  v1.post(
    "/expenses",
    {
      schema: {
        tags,
        summary: "Record money paid out for an event",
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
        }),
        response: { 201: Expense },
      },
    },
    async (req, reply) => {
      const { tenantId, userId } = member(req);
      const b = req.body;
      const id = ulid();
      await recordExpense(pool(), { id, tenantId, ...b, recordedBy: userId });
      return reply.code(201).send({ id, ...b, fromBill: false });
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
}
