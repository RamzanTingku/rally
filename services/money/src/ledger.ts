import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";
import { invoiceNumber, PAY_METHODS } from "./db/invoices.js";

const Entry = z.object({
  id: z.string(),
  /** in: a client paid an invoice; out: the agency paid an expense or a vendor bill */
  direction: z.enum(["in", "out"]),
  /** Money given back to a client: in, with an amount below zero */
  refund: z.boolean(),
  date: z.string(),
  amountMinor: z.number().int(),
  currency: z.string(),
  method: z.string(),
  eventId: z.string().nullable(),
  /** The client for money in; who was paid for money out */
  party: z.string().nullable(),
  /** The invoice number and title, or what the expense was for */
  detail: z.string(),
  reference: z.string().nullable(),
});
const Total = z.object({
  currency: z.string(),
  inMinor: z.number().int(),
  outMinor: z.number().int(),
  netMinor: z.number().int(),
});
type Row = Record<string, unknown>;

/**
 * The payments ledger (FR-10.8): every payment in and every expense out, filtered by date, event, client and
 * method, with totals per currency. Money in always equals the invoice payments minus refunds.
 */
export function ledgerRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return deps.pool;
  };

  v1.get(
    "/ledger",
    {
      schema: {
        tags: ["money"],
        summary: "Money in and out, newest first, with totals per currency",
        querystring: z.object({
          from: z.iso.date().optional(),
          to: z.iso.date().optional(),
          eventId: z.string().length(26).optional(),
          client: z.string().trim().max(120).optional(),
          method: z.enum(PAY_METHODS).optional(),
        }),
        response: { 200: z.object({ entries: z.array(Entry), totals: z.array(Total) }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const q = req.query;
      const client = q.client ? `%${q.client.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
      const params = [tenantId, q.from ?? null, q.to ?? null, q.eventId ?? null, q.method ?? null, client];
      const filtered = `SELECT * FROM (
           SELECT p.id, 'in' AS direction, false AS refund, to_char(p.paid_on, 'YYYY-MM-DD') AS date, p.amount_minor, i.currency,
             p.method, i.event_id, i.client_name AS party, i.year, i.seq, i.title AS detail, p.reference, p.created_at
           FROM payments p JOIN invoices i ON i.id = p.invoice_id AND i.tenant_id = p.tenant_id
           WHERE p.tenant_id = $1 AND ($6::text IS NULL OR i.client_name ILIKE $6)
           UNION ALL
           SELECT b.id, 'in', true, to_char(b.refunded_on, 'YYYY-MM-DD'), -b.amount_minor, i.currency,
             b.method, i.event_id, i.client_name, i.year, i.seq, i.title, b.reference, b.created_at
           FROM refunds b JOIN invoices i ON i.id = b.invoice_id AND i.tenant_id = b.tenant_id
           WHERE b.tenant_id = $1 AND ($6::text IS NULL OR i.client_name ILIKE $6)
           UNION ALL
           SELECT e.id, 'out', false, to_char(e.paid_on, 'YYYY-MM-DD'), e.amount_minor, e.currency, e.method, e.event_id,
             e.paid_to, NULL, NULL, e.description, NULL, e.created_at
           FROM expenses e
           WHERE e.tenant_id = $1 AND $6::text IS NULL AND e.status = 'approved'
         ) m
         WHERE ($2::date IS NULL OR m.date::date >= $2) AND ($3::date IS NULL OR m.date::date <= $3)
           AND ($4::char(26) IS NULL OR m.event_id = $4) AND ($5::text IS NULL OR m.method = $5)`;
      const { rows } = await pool().query<Row>(
        `${filtered} ORDER BY m.date DESC, m.created_at DESC LIMIT 2000`,
        params,
      );
      // Totals cover every matching entry, not just the ones listed.
      const { rows: sums } = await pool().query<{ currency: string; in_minor: string; out_minor: string }>(
        `SELECT m.currency, COALESCE(sum(m.amount_minor) FILTER (WHERE m.direction = 'in'), 0) AS in_minor,
           COALESCE(sum(m.amount_minor) FILTER (WHERE m.direction = 'out'), 0) AS out_minor
         FROM (${filtered}) m GROUP BY m.currency ORDER BY m.currency`,
        params,
      );
      const entries = rows.map((r) => ({
        id: String(r.id),
        direction: r.direction as "in" | "out",
        refund: r.refund as boolean,
        date: String(r.date),
        amountMinor: Number(r.amount_minor),
        currency: String(r.currency).trim(),
        method: String(r.method),
        eventId: r.event_id ? String(r.event_id).trim() : null,
        party: (r.party as string | null) ?? null,
        detail:
          r.direction === "in"
            ? `${invoiceNumber(Number(r.year), Number(r.seq))} · ${String(r.detail)}`
            : String(r.detail),
        reference: (r.reference as string | null) ?? null,
      }));
      const totals = sums.map((t) => ({
        currency: t.currency.trim(),
        inMinor: Number(t.in_minor),
        outMinor: Number(t.out_minor),
        netMinor: Number(t.in_minor) - Number(t.out_minor),
      }));
      return { entries, totals };
    },
  );
}
