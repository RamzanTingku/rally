import { ulid } from "ulid";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, typedDate } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";
import { CLAIM_METHODS, invoiceStore, type PAY_METHODS } from "./db/invoices.js";

const day = (v: unknown) =>
  v instanceof Date
    ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`
    : String(v);

const Claim = z.object({
  id: z.string(),
  invoiceId: z.string(),
  invoiceNumber: z.string(),
  clientName: z.string(),
  amountMinor: z.number().int(),
  currency: z.string(),
  method: z.string(),
  reference: z.string(),
  paidOn: z.string(),
  status: z.string(),
  note: z.string().nullable(),
  createdAt: z.string(),
});

/**
 * Payments made outside Rally (FR-10.4): the client reports a bKash, Nagad, bank or cash payment with its
 * transaction ID on their page; the agency checks it against their account and verifies or rejects it.
 */
export function claimRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return deps.pool;
  };
  const tags = ["money"];

  v1.post(
    "/public/invoices/claims",
    {
      schema: {
        tags,
        summary: "The client reports a payment made by bKash, Nagad, bank or cash, with its transaction ID",
        description:
          "The quote ID comes from the client's private link; the invoice must belong to that quote and be unpaid.",
        body: z.object({
          quote: z.string().length(26),
          number: z.string().min(1).max(20),
          method: z.enum(CLAIM_METHODS),
          reference: z.string().trim().min(3).max(120),
          amountMinor: z.number().int().min(1).max(1e13),
          paidOn: typedDate(),
        }),
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (req, reply) => {
      const b = req.body;
      const inv = (await invoiceStore(pool()).byQuote(b.quote)).find((i) => i.number === b.number);
      if (!inv || (inv.status !== "sent" && inv.status !== "partially_paid"))
        throw new AppError("not-found", "No unpaid invoice with that number");
      if (b.amountMinor > inv.balanceMinor)
        throw new AppError("validation", "That's more than the amount still to pay");
      const { rows } = await pool().query<{ tenant_id: string }>("SELECT tenant_id FROM invoices WHERE id = $1", [
        inv.id,
      ]);
      const id = ulid();
      await pool().query(
        `INSERT INTO payment_claims (id, tenant_id, invoice_id, amount_minor, method, reference, paid_on)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, rows[0]!.tenant_id.trim(), inv.id, b.amountMinor, b.method, b.reference, b.paidOn],
      );
      return reply.code(201).send({ id });
    },
  );

  v1.get(
    "/invoices/claims",
    {
      schema: {
        tags,
        summary: "Payments clients reported, newest first; pending ones wait for a check",
        querystring: z.object({ status: z.enum(["pending", "verified", "rejected"]).optional() }),
        response: { 200: z.object({ claims: z.array(Claim) }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const { rows } = await pool().query<Record<string, unknown>>(
        `SELECT c.*, i.year, i.seq, i.client_name, i.currency FROM payment_claims c JOIN invoices i ON i.id = c.invoice_id
         WHERE c.tenant_id = $1 AND ($2::text IS NULL OR c.status = $2) ORDER BY c.created_at DESC LIMIT 200`,
        [tenantId, req.query.status ?? null],
      );
      return {
        claims: rows.map((r) => ({
          id: String(r.id),
          invoiceId: String(r.invoice_id),
          invoiceNumber: `INV-${String(r.year)}-${String(r.seq).padStart(4, "0")}`,
          clientName: String(r.client_name),
          amountMinor: Number(r.amount_minor),
          currency: String(r.currency).trim(),
          method: String(r.method),
          reference: String(r.reference),
          paidOn: day(r.paid_on),
          status: String(r.status),
          note: (r.note as string | null) ?? null,
          createdAt: (r.created_at as Date).toISOString(),
        })),
      };
    },
  );

  v1.post(
    "/invoices/claims/:id/verify",
    {
      schema: {
        tags,
        summary: "The money arrived: record it as a payment on the invoice",
        params: z.object({ id: z.string().length(26) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { tenantId, userId } = member(req);
      const { rows } = await pool().query<Record<string, unknown>>(
        "SELECT * FROM payment_claims WHERE tenant_id = $1 AND id = $2",
        [tenantId, req.params.id],
      );
      const c = rows[0];
      if (!c) throw new AppError("not-found", "No such payment report");
      if (c.status !== "pending") throw new AppError("conflict", "This report was already handled");
      const r = await invoiceStore(pool()).pay(tenantId, userId, String(c.invoice_id), {
        amountMinor: Number(c.amount_minor),
        method: c.method as (typeof PAY_METHODS)[number],
        paidOn: day(c.paid_on),
        reference: String(c.reference),
      });
      if (r === "locked") throw new AppError("conflict", "The invoice can't take payments now");
      if (r === "too-much") throw new AppError("conflict", "That's more than the invoice's balance now");
      await pool().query(
        "UPDATE payment_claims SET status = 'verified', decided_by = $3, decided_at = now() WHERE tenant_id = $1 AND id = $2",
        [tenantId, req.params.id, userId],
      );
      return reply.code(204).send(null);
    },
  );

  v1.post(
    "/invoices/claims/:id/reject",
    {
      schema: {
        tags,
        summary: "The money didn't arrive: reject the report with a reason",
        params: z.object({ id: z.string().length(26) }),
        body: z.object({ note: z.string().trim().min(1).max(300) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { tenantId, userId } = member(req);
      const r = await pool().query(
        `UPDATE payment_claims SET status = 'rejected', note = $3, decided_by = $4, decided_at = now()
         WHERE tenant_id = $1 AND id = $2 AND status = 'pending'`,
        [tenantId, req.params.id, req.body.note, userId],
      );
      if (!r.rowCount) throw new AppError("not-found", "No pending payment report with that ID");
      return reply.code(204).send(null);
    },
  );
}
