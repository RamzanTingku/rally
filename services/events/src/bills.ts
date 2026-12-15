import { ulid } from "ulid";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, typedDate } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";
import { payBill } from "./db/bills.js";

export const BILL_METHODS = ["cash", "bank", "bkash", "nagad"] as const;
const today = "(now() AT TIME ZONE 'Asia/Dhaka')::date";

const Bill = z.object({
  id: z.string(),
  bookingId: z.string(),
  eventId: z.string(),
  eventName: z.string(),
  vendorName: z.string(),
  /** What the vendor is doing for the event, from the booking */
  what: z.string(),
  reference: z.string().nullable(),
  amountMinor: z.number().int(),
  paidMinor: z.number().int(),
  balanceMinor: z.number().int(),
  currency: z.string(),
  dueDate: z.string(),
  status: z.enum(["due", "overdue", "paid"]),
  /** Days past the due date while something is owed; 0 otherwise */
  daysLate: z.number().int(),
  payments: z.array(z.object({ amountMinor: z.number().int(), method: z.string(), paidOn: z.string() })),
});
/** What is still owed, by how late it is (FR-7.5 aging) */
const Aging = z.object({
  currency: z.string(),
  notYetDue: z.number().int(),
  late1to30: z.number().int(),
  late31to60: z.number().int(),
  late61to90: z.number().int(),
  lateOver90: z.number().int(),
  totalMinor: z.number().int(),
});
type Row = Record<string, unknown>;

/** Vendor bills, i.e. payables (FR-7.5): amount, due date, part payments and an aging view. */
export function billRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return deps.pool;
  };
  const tags = ["vendors"];
  const Ids = z.object({ id: z.string().length(26) });

  v1.post(
    "/bills",
    {
      schema: {
        tags,
        summary: "Record a vendor's bill for a booking",
        body: z.object({
          bookingId: z.string().length(26),
          reference: z
            .string()
            .trim()
            .max(60)
            .nullish()
            .transform((v) => v || null),
          amountMinor: z.number().int().positive(),
          dueDate: typedDate(),
        }),
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      const b = req.body;
      const { rows } = await pool().query<{ currency: string; status: string }>(
        `SELECT e.currency, k.status FROM vendor_bookings k JOIN events e ON e.id = k.event_id
         WHERE k.tenant_id = $1 AND k.id = $2`,
        [tenantId, b.bookingId],
      );
      if (!rows[0]) throw new AppError("not-found", "No such booking");
      if (rows[0].status === "cancelled") throw new AppError("conflict", "This booking is cancelled");
      const id = ulid();
      await pool().query(
        `INSERT INTO vendor_bills (id, tenant_id, booking_id, reference, amount_minor, currency, due_date)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, tenantId, b.bookingId, b.reference, b.amountMinor, rows[0].currency.trim(), b.dueDate],
      );
      return reply.code(201).send({ id });
    },
  );

  v1.get(
    "/bills",
    {
      schema: {
        tags,
        summary: "Vendor bills, latest due first, with what is still owed by age",
        querystring: z.object({
          eventId: z.string().length(26).optional(),
          /** Only bills with something still owed */
          open: z.enum(["1", "0"]).optional(),
        }),
        response: { 200: z.object({ bills: z.array(Bill), aging: z.array(Aging) }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const { eventId, open } = req.query;
      const { rows } = await pool().query<Row>(
        `SELECT b.id, b.booking_id, k.event_id, e.name AS event_name, v.name AS vendor_name, k.service AS what,
           b.reference, b.amount_minor, b.paid_minor, b.currency, to_char(b.due_date, 'YYYY-MM-DD') AS due_date,
           GREATEST(${today} - b.due_date, 0) AS days_late,
           COALESCE((SELECT json_agg(json_build_object('amountMinor', p.amount_minor, 'method', p.method,
                       'paidOn', to_char(p.paid_on, 'YYYY-MM-DD')) ORDER BY p.paid_on, p.created_at)
                     FROM bill_payments p WHERE p.bill_id = b.id), '[]') AS payments
         FROM vendor_bills b
         JOIN vendor_bookings k ON k.id = b.booking_id
         JOIN vendors v ON v.id = k.vendor_id
         JOIN events e ON e.id = k.event_id
         WHERE b.tenant_id = $1 AND ($2::char(26) IS NULL OR k.event_id = $2)
           AND ($3::boolean IS NOT TRUE OR b.paid_minor < b.amount_minor)
         ORDER BY b.due_date, b.created_at`,
        [tenantId, eventId ?? null, open === "1"],
      );
      const bills = rows.map((r) => {
        const balance = Number(r.amount_minor) - Number(r.paid_minor);
        const late = balance > 0 ? Number(r.days_late) : 0;
        return {
          id: String(r.id),
          bookingId: String(r.booking_id),
          eventId: String(r.event_id),
          eventName: String(r.event_name),
          vendorName: String(r.vendor_name),
          what: String(r.what),
          reference: (r.reference as string | null) ?? null,
          amountMinor: Number(r.amount_minor),
          paidMinor: Number(r.paid_minor),
          balanceMinor: balance,
          currency: String(r.currency).trim(),
          dueDate: String(r.due_date),
          status: balance <= 0 ? ("paid" as const) : late > 0 ? ("overdue" as const) : ("due" as const),
          daysLate: late,
          payments: (r.payments as { amountMinor: number; method: string; paidOn: string }[]).map((p) => ({
            ...p,
            amountMinor: Number(p.amountMinor),
          })),
        };
      });
      const aging = new Map<string, z.infer<typeof Aging>>();
      for (const b of bills) {
        if (b.balanceMinor <= 0) continue;
        const a = aging.get(b.currency) ?? {
          currency: b.currency,
          notYetDue: 0,
          late1to30: 0,
          late31to60: 0,
          late61to90: 0,
          lateOver90: 0,
          totalMinor: 0,
        };
        const bucket =
          b.daysLate === 0
            ? "notYetDue"
            : b.daysLate <= 30
              ? "late1to30"
              : b.daysLate <= 60
                ? "late31to60"
                : b.daysLate <= 90
                  ? "late61to90"
                  : "lateOver90";
        a[bucket] += b.balanceMinor;
        a.totalMinor += b.balanceMinor;
        aging.set(b.currency, a);
      }
      return { bills, aging: [...aging.values()] };
    },
  );

  v1.post(
    "/bills/:id/payments",
    {
      schema: {
        tags,
        summary: "Pay all or part of a vendor bill; it is also recorded as the event's expense",
        params: Ids,
        body: z.object({
          amountMinor: z.number().int().positive(),
          method: z.enum(BILL_METHODS),
          paidOn: typedDate(),
        }),
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (req, reply) => {
      const { tenantId, userId } = member(req);
      const id = await payBill(pool(), { tenantId, billId: req.params.id, paidBy: userId, ...req.body });
      return reply.code(201).send({ id });
    },
  );
}
