import { ulid } from "ulid";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";

export const VENDOR_CATEGORIES = [
  "venue",
  "catering",
  "decor",
  "photo",
  "music",
  "transport",
  "printing",
  "other",
] as const;
const BOOKING_STATUSES = ["requested", "confirmed", "cancelled"] as const;
type Row = Record<string, unknown>;
const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

const VendorInput = z.object({
  name: z.string().trim().min(1).max(160),
  category: z.enum(VENDOR_CATEGORIES),
  phone: opt(20),
  email: opt(254),
  notes: opt(2000),
});
const Vendor = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  notes: z.string().nullable(),
  bookings: z.number().int(),
  /** The average of its ratings out of 5 (FR-7.6), null before the first. */
  rating: z.number().nullable(),
  ratings: z.number().int(),
});
const toVendor = (r: Row) => ({
  id: String(r.id),
  name: String(r.name),
  category: String(r.category),
  phone: (r.phone as string | null) ?? null,
  email: (r.email as string | null) ?? null,
  notes: (r.notes as string | null) ?? null,
  bookings: Number(r.bookings ?? 0),
  rating: r.rating == null ? null : Math.round(Number(r.rating) * 10) / 10,
  ratings: Number(r.ratings ?? 0),
});
const Booking = z.object({
  id: z.string(),
  vendorId: z.string(),
  vendorName: z.string(),
  category: z.string(),
  phone: z.string().nullable(),
  service: z.string(),
  amountMinor: z.number().int(),
  status: z.string(),
  quality: z.number().int().nullable(),
  onTime: z.number().int().nullable(),
  /** The purchase order number (FR-7.3), unique in the agency: "PO-0007". */
  po: z.string(),
});
const toBooking = (r: Row) => ({
  id: String(r.id),
  vendorId: String(r.vendor_id),
  vendorName: String(r.vendor_name),
  category: String(r.category),
  phone: (r.phone as string | null) ?? null,
  service: String(r.service),
  amountMinor: Number(r.amount_minor),
  status: String(r.status),
  quality: r.rating_quality == null ? null : Number(r.rating_quality),
  onTime: r.rating_on_time == null ? null : Number(r.rating_on_time),
  po: `PO-${String(r.po_number).padStart(4, "0")}`,
});

/** Vendors and who is booked for each event (FR-7.1, FR-7.2). */
export function vendorRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return deps.pool;
  };
  const tags = ["events"];
  const Ids = z.object({ id: z.string().length(26) });

  v1.get(
    "/vendors",
    {
      schema: {
        tags,
        summary: "The vendor directory, by name; with how many bookings each has",
        querystring: z.object({ category: z.enum(VENDOR_CATEGORIES).optional() }),
        response: { 200: z.object({ vendors: z.array(Vendor) }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const { rows } = await pool().query<Row>(
        `SELECT v.*, (SELECT count(*) FROM vendor_bookings b WHERE b.vendor_id = v.id AND b.status <> 'cancelled') AS bookings,
                r.rating, r.ratings
         FROM vendors v
         CROSS JOIN LATERAL (
           SELECT avg((b.rating_quality + b.rating_on_time) / 2.0) AS rating, count(*) AS ratings
           FROM vendor_bookings b WHERE b.vendor_id = v.id AND b.rating_quality IS NOT NULL
         ) r WHERE v.tenant_id = $1 AND v.archived_at IS NULL AND ($2::text IS NULL OR v.category = $2)
         ORDER BY lower(v.name)`,
        [tenantId, req.query.category ?? null],
      );
      return { vendors: rows.map(toVendor) };
    },
  );

  v1.post(
    "/vendors",
    { schema: { tags, summary: "Add a vendor", body: VendorInput, response: { 201: Vendor } } },
    async (req, reply) => {
      const { tenantId } = member(req);
      const b = req.body;
      const id = ulid();
      await pool().query(
        "INSERT INTO vendors (id, tenant_id, name, category, phone, email, notes) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [id, tenantId, b.name, b.category, b.phone, b.email, b.notes],
      );
      return reply.code(201).send({ id, ...b, bookings: 0, rating: null, ratings: 0 });
    },
  );

  v1.put(
    "/vendors/:id",
    {
      schema: {
        tags,
        summary: "Change a vendor's details",
        params: Ids,
        body: VendorInput,
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      const b = req.body;
      const r = await pool().query(
        "UPDATE vendors SET name = $3, category = $4, phone = $5, email = $6, notes = $7 WHERE tenant_id = $1 AND id = $2",
        [tenantId, req.params.id, b.name, b.category, b.phone, b.email, b.notes],
      );
      if (!r.rowCount) throw new AppError("not-found", "No such vendor");
      return reply.code(204).send(null);
    },
  );

  v1.delete(
    "/vendors/:id",
    {
      schema: {
        tags,
        summary: "Remove a vendor from the directory; past bookings keep their name",
        params: Ids,
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      await pool().query("UPDATE vendors SET archived_at = now() WHERE tenant_id = $1 AND id = $2", [
        tenantId,
        req.params.id,
      ]);
      return reply.code(204).send(null);
    },
  );

  const BOOKINGS = `SELECT b.*, v.name AS vendor_name, v.category, v.phone
    FROM vendor_bookings b JOIN vendors v ON v.id = b.vendor_id`;

  v1.get(
    "/events/:id/bookings",
    {
      schema: {
        tags,
        summary: "Vendors booked for an event, with the agreed prices",
        params: Ids,
        response: { 200: z.object({ bookings: z.array(Booking), totalMinor: z.number().int() }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const { rows } = await pool().query<Row>(
        `${BOOKINGS} WHERE b.tenant_id = $1 AND b.event_id = $2 ORDER BY b.created_at`,
        [tenantId, req.params.id],
      );
      const bookings = rows.map(toBooking);
      return {
        bookings,
        totalMinor: bookings.filter((b) => b.status !== "cancelled").reduce((a, b) => a + b.amountMinor, 0),
      };
    },
  );

  v1.post(
    "/events/:id/bookings",
    {
      schema: {
        tags,
        summary: "Book a vendor for an event",
        params: Ids,
        body: z.object({
          vendorId: z.string().length(26),
          service: z.string().trim().min(1).max(200),
          amountMinor: z.number().int().min(0).max(1e13),
        }),
        response: { 201: Booking },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      const ok = await pool().query(
        `SELECT (SELECT 1 FROM events WHERE tenant_id = $1 AND id = $2) AS ev,
                (SELECT 1 FROM vendors WHERE tenant_id = $1 AND id = $3 AND archived_at IS NULL) AS vendor`,
        [tenantId, req.params.id, req.body.vendorId],
      );
      if (!ok.rows[0]?.ev) throw new AppError("not-found", "No such event");
      if (!ok.rows[0]?.vendor) throw new AppError("not-found", "No such vendor");
      const id = ulid();
      // The next PO number in the agency; two bookings made at the same moment collide on the unique index,
      // and the later one simply takes the number after.
      for (let attempt = 1; ; attempt++) {
        try {
          await pool().query(
            `INSERT INTO vendor_bookings (id, tenant_id, event_id, vendor_id, service, amount_minor, po_number)
             VALUES ($1, $2, $3, $4, $5, $6,
                     (SELECT COALESCE(max(po_number), 0) + 1 FROM vendor_bookings WHERE tenant_id = $2))`,
            [id, tenantId, req.params.id, req.body.vendorId, req.body.service, req.body.amountMinor],
          );
          break;
        } catch (e) {
          if ((e as { code?: string }).code !== "23505" || attempt >= 5) throw e;
        }
      }
      const { rows } = await pool().query<Row>(`${BOOKINGS} WHERE b.id = $1`, [id]);
      return reply.code(201).send(toBooking(rows[0]!));
    },
  );

  v1.put(
    "/bookings/:id",
    {
      schema: {
        tags,
        summary: "Confirm or cancel a vendor booking, change its price, or rate the vendor after the event",
        params: Ids,
        body: z
          .object({
            status: z.enum(BOOKING_STATUSES).optional(),
            amountMinor: z.number().int().min(0).max(1e13).optional(),
            /** 1 to 5 stars for the work and for being on time (FR-7.6); give both. */
            quality: z.number().int().min(1).max(5).optional(),
            onTime: z.number().int().min(1).max(5).optional(),
          })
          .refine((b) => (b.quality === undefined) === (b.onTime === undefined), {
            message: "Rate both the work and being on time",
            path: ["onTime"],
          }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      const r = await pool().query(
        `UPDATE vendor_bookings SET status = COALESCE($3, status), amount_minor = COALESCE($4, amount_minor),
           rating_quality = COALESCE($5, rating_quality), rating_on_time = COALESCE($6, rating_on_time)
         WHERE tenant_id = $1 AND id = $2`,
        [
          tenantId,
          req.params.id,
          req.body.status ?? null,
          req.body.amountMinor ?? null,
          req.body.quality ?? null,
          req.body.onTime ?? null,
        ],
      );
      if (!r.rowCount) throw new AppError("not-found", "No such booking");
      return reply.code(204).send(null);
    },
  );
}
