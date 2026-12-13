import { ulid } from "ulid";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";

const STATE = ["on-sale", "not-yet", "ended", "sold-out"] as const;
const TicketType = z.object({
  id: z.string(),
  name: z.string(),
  priceMinor: z.number().int(),
  currency: z.string(),
  quantity: z.number().int(),
  sold: z.number().int(),
  held: z.number().int(),
  /** What can still be bought */
  available: z.number().int(),
  salesStart: z.iso.datetime().nullable(),
  salesEnd: z.iso.datetime().nullable(),
  perOrderLimit: z.number().int(),
  state: z.enum(STATE),
});
const Input = z.object({
  name: z.string().trim().min(1).max(80),
  priceMinor: z.number().int().min(0).max(1e12),
  quantity: z.number().int().min(1).max(1_000_000),
  salesStart: z.iso.datetime({ offset: true }).nullish(),
  salesEnd: z.iso.datetime({ offset: true }).nullish(),
  perOrderLimit: z.number().int().min(1).max(100).default(10),
});
type Row = Record<string, unknown>;
const iso = (v: unknown) => (v ? (v as Date).toISOString() : null);
const COLUMNS = `id, name, price_minor, currency, quantity, sold, held, sales_start, sales_end, per_order_limit,
  CASE WHEN sold + held >= quantity THEN 'sold-out'
       WHEN sales_end IS NOT NULL AND now() >= sales_end THEN 'ended'
       WHEN sales_start IS NOT NULL AND now() < sales_start THEN 'not-yet'
       ELSE 'on-sale' END AS state`;
const toType = (r: Row) => ({
  id: String(r.id),
  name: String(r.name),
  priceMinor: Number(r.price_minor),
  currency: String(r.currency).trim(),
  quantity: Number(r.quantity),
  sold: Number(r.sold),
  held: Number(r.held),
  available: Math.max(0, Number(r.quantity) - Number(r.sold) - Number(r.held)),
  salesStart: iso(r.sales_start),
  salesEnd: iso(r.sales_end),
  perOrderLimit: Number(r.per_order_limit),
  state: r.state as (typeof STATE)[number],
});

/** Ticket types (FR-6.7): sales stop at the quantity or when the window ends; sold-out types say so. */
export function ticketRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return deps.pool;
  };
  const tags = ["events"];
  const Ids = z.object({ id: z.string().length(26) });
  const windowOk = (b: { salesStart?: string | null; salesEnd?: string | null }) =>
    !b.salesStart || !b.salesEnd || new Date(b.salesEnd) > new Date(b.salesStart);

  v1.get(
    "/events/:id/ticket-types",
    {
      schema: {
        tags,
        summary: "An event's ticket types, with what is left and whether they are on sale",
        params: Ids,
        response: { 200: z.object({ ticketTypes: z.array(TicketType) }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const { rows } = await pool().query<Row>(
        `SELECT ${COLUMNS} FROM ticket_types WHERE tenant_id = $1 AND event_id = $2 ORDER BY price_minor, created_at`,
        [tenantId, req.params.id],
      );
      return { ticketTypes: rows.map(toType) };
    },
  );

  v1.post(
    "/events/:id/ticket-types",
    {
      schema: {
        tags,
        summary: "Add a ticket type (price 0 for free)",
        params: Ids,
        body: Input.refine(windowOk, { message: "Sales must end after they start", path: ["salesEnd"] }),
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      const b = req.body;
      const { rows } = await pool().query<{ currency: string }>(
        "SELECT currency FROM events WHERE tenant_id = $1 AND id = $2",
        [tenantId, req.params.id],
      );
      if (!rows[0]) throw new AppError("not-found", "No such event");
      const id = ulid();
      await pool().query(
        `INSERT INTO ticket_types (id, tenant_id, event_id, name, price_minor, currency, quantity, sales_start, sales_end,
           per_order_limit) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          tenantId,
          req.params.id,
          b.name,
          b.priceMinor,
          rows[0].currency.trim(),
          b.quantity,
          b.salesStart ?? null,
          b.salesEnd ?? null,
          b.perOrderLimit,
        ],
      );
      return reply.code(201).send({ id });
    },
  );

  v1.put(
    "/ticket-types/:id",
    {
      schema: {
        tags,
        summary: "Change a ticket type; the quantity can't go below what is sold and held",
        params: Ids,
        body: Input.refine(windowOk, { message: "Sales must end after they start", path: ["salesEnd"] }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      const b = req.body;
      const r = await pool().query(
        `UPDATE ticket_types SET name = $3, price_minor = $4, quantity = $5, sales_start = $6, sales_end = $7,
           per_order_limit = $8
         WHERE tenant_id = $1 AND id = $2 AND $5 >= sold + held`,
        [
          tenantId,
          req.params.id,
          b.name,
          b.priceMinor,
          b.quantity,
          b.salesStart ?? null,
          b.salesEnd ?? null,
          b.perOrderLimit,
        ],
      );
      if (!r.rowCount) {
        const found = await pool().query<{ taken: number }>(
          "SELECT sold + held AS taken FROM ticket_types WHERE tenant_id = $1 AND id = $2",
          [tenantId, req.params.id],
        );
        if (!found.rows[0]) throw new AppError("not-found", "No such ticket type");
        throw new AppError(
          "conflict",
          `${found.rows[0].taken} are already sold or held, so the quantity can't be lower`,
        );
      }
      return reply.code(204).send(null);
    },
  );

  v1.delete(
    "/ticket-types/:id",
    { schema: { tags, summary: "Remove a ticket type nobody has bought", params: Ids, response: { 204: z.null() } } },
    async (req, reply) => {
      const { tenantId } = member(req);
      const r = await pool().query(
        "DELETE FROM ticket_types WHERE tenant_id = $1 AND id = $2 AND sold = 0 AND held = 0",
        [tenantId, req.params.id],
      );
      if (!r.rowCount) throw new AppError("conflict", "Tickets of this type are sold or held, so it can't be removed");
      return reply.code(204).send(null);
    },
  );

  v1.post(
    "/ticket-types/:id/holds",
    {
      schema: {
        tags,
        summary: "Hold tickets for a checkout; refused when sold out, outside the sales window or over the limit",
        params: Ids,
        body: z.object({ quantity: z.number().int().min(1).max(100) }),
        response: { 201: z.object({ held: z.number().int(), available: z.number().int() }) },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      const n = req.body.quantity;
      // One statement, so two checkouts can't take the last tickets twice.
      const { rows } = await pool().query<Row>(
        `UPDATE ticket_types SET held = held + $3
         WHERE tenant_id = $1 AND id = $2 AND $3 <= per_order_limit AND sold + held + $3 <= quantity
           AND (sales_start IS NULL OR now() >= sales_start) AND (sales_end IS NULL OR now() < sales_end)
         RETURNING quantity - sold - held AS available`,
        [tenantId, req.params.id, n],
      );
      if (rows[0]) return reply.code(201).send({ held: n, available: Number(rows[0].available) });
      const { rows: t } = await pool().query<Row>(
        `SELECT ${COLUMNS} FROM ticket_types WHERE tenant_id = $1 AND id = $2`,
        [tenantId, req.params.id],
      );
      const type = t[0] ? toType(t[0]) : null;
      if (!type) throw new AppError("not-found", "No such ticket type");
      if (type.state === "sold-out") throw new AppError("conflict", "Sold out");
      if (type.state === "ended") throw new AppError("conflict", "Ticket sales have ended");
      if (type.state === "not-yet") throw new AppError("conflict", "Ticket sales haven't started yet");
      if (n > type.perOrderLimit) throw new AppError("conflict", `At most ${type.perOrderLimit} per order`);
      throw new AppError("conflict", `Only ${type.available} left`);
    },
  );
}
