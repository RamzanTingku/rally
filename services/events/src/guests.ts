import { randomBytes } from "node:crypto";
import { ulid } from "ulid";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";

export const RSVP = ["pending", "yes", "no", "maybe"] as const;

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

const GuestInput = z.object({
  name: z.string().trim().min(1).max(120),
  phone: text(20),
  group: text(60),
  plusOnes: z.number().int().min(0).max(20).default(0),
  notes: text(500),
});
const Guest = z.object({
  id: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  group: z.string().nullable(),
  plusOnes: z.number().int(),
  rsvp: z.enum(RSVP),
  notes: z.string().nullable(),
  /** The guest's own RSVP link token (portal /r/{token}) */
  token: z.string(),
  respondedAt: z.iso.datetime().nullable(),
});
type Row = Record<string, unknown>;
const toGuest = (r: Row) => ({
  id: String(r.id),
  name: String(r.name),
  phone: (r.phone as string | null) ?? null,
  group: (r.guest_group as string | null) ?? null,
  plusOnes: Number(r.plus_ones),
  rsvp: String(r.rsvp) as (typeof RSVP)[number],
  notes: (r.notes as string | null) ?? null,
  token: String(r.token),
  respondedAt: r.responded_at ? (r.responded_at as Date).toISOString() : null,
});
const Counts = z.object({
  pending: z.number().int(),
  yes: z.number().int(),
  no: z.number().int(),
  maybe: z.number().int(),
  /** People coming: guests who said yes and their plus-ones */
  attending: z.number().int(),
});
const countsOf = (guests: ReturnType<typeof toGuest>[]) => ({
  pending: guests.filter((g) => g.rsvp === "pending").length,
  yes: guests.filter((g) => g.rsvp === "yes").length,
  no: guests.filter((g) => g.rsvp === "no").length,
  maybe: guests.filter((g) => g.rsvp === "maybe").length,
  attending: guests.filter((g) => g.rsvp === "yes").reduce((a, g) => a + 1 + g.plusOnes, 0),
});

/** A line of a pasted guest list: "Name, phone, group"; phone and group are optional. */
export function parseGuestLine(line: string): { name: string; phone: string | null; group: string | null } | null {
  const [name = "", phone = "", ...rest] = line.split(/[,\t;]/).map((p) => p.trim());
  if (!name) return null;
  const isPhone = /^\+?[\d\s-]{6,20}$/.test(phone);
  const group = (isPhone ? rest.join(", ") : [phone, ...rest].join(", ")).trim();
  return { name: name.slice(0, 120), phone: isPhone ? phone.replace(/[\s-]/g, "") : null, group: group || null };
}

const newToken = () => randomBytes(24).toString("base64url");

/** Guests and RSVPs (FR-6.6): the agency's list per event, and each guest's own RSVP link. */
export function guestRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return deps.pool;
  };
  const tags = ["events"];
  const Ids = z.object({ id: z.string().length(26) });
  const eventOf = async (tenantId: string, id: string) => {
    const { rowCount } = await pool().query("SELECT 1 FROM events WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
    if (!rowCount) throw new AppError("not-found", "No such event");
  };
  const insert = (tenantId: string, eventId: string, g: z.infer<typeof GuestInput>) =>
    pool().query(
      `INSERT INTO guests (id, tenant_id, event_id, name, phone, guest_group, plus_ones, notes, token)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [ulid(), tenantId, eventId, g.name, g.phone, g.group, g.plusOnes, g.notes, newToken()],
    );

  v1.get(
    "/events/:id/guests",
    {
      schema: {
        tags,
        summary: "An event's guests by group, with counts by RSVP answer",
        params: Ids,
        response: { 200: z.object({ guests: z.array(Guest), counts: Counts }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const { rows } = await pool().query<Row>(
        `SELECT * FROM guests WHERE tenant_id = $1 AND event_id = $2
         ORDER BY guest_group NULLS LAST, lower(name)`,
        [tenantId, req.params.id],
      );
      const guests = rows.map(toGuest);
      return { guests, counts: countsOf(guests) };
    },
  );

  v1.post(
    "/events/:id/guests",
    {
      schema: {
        tags,
        summary: "Add one guest",
        params: Ids,
        body: GuestInput,
        response: { 201: z.object({ ok: z.literal(true) }) },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      await eventOf(tenantId, req.params.id);
      await insert(tenantId, req.params.id, req.body);
      return reply.code(201).send({ ok: true as const });
    },
  );

  v1.post(
    "/events/:id/guests/import",
    {
      schema: {
        tags,
        summary: "Add guests from a pasted list, one per line: name, phone, group",
        params: Ids,
        body: z.object({ text: z.string().max(100_000), group: text(60) }),
        response: { 201: z.object({ added: z.number().int(), skipped: z.number().int() }) },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      await eventOf(tenantId, req.params.id);
      const lines = req.body.text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length > 2000) throw new AppError("validation", "Paste at most 2,000 guests at a time");
      let added = 0;
      for (const line of lines) {
        const g = parseGuestLine(line);
        if (!g) continue;
        await insert(tenantId, req.params.id, {
          ...g,
          group: g.group ?? req.body.group,
          plusOnes: 0,
          notes: null,
        });
        added += 1;
      }
      return reply.code(201).send({ added, skipped: lines.length - added });
    },
  );

  v1.put(
    "/guests/:id",
    {
      schema: {
        tags,
        summary: "Change a guest, or record their RSVP for them",
        params: Ids,
        // No defaults here: a field left out stays as it is.
        body: GuestInput.extend({ plusOnes: z.number().int().min(0).max(20) })
          .partial()
          .extend({ rsvp: z.enum(RSVP).optional() }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      const b = req.body;
      const r = await pool().query(
        `UPDATE guests SET name = COALESCE($3, name), phone = CASE WHEN $4::boolean THEN $5 ELSE phone END,
           guest_group = CASE WHEN $6::boolean THEN $7 ELSE guest_group END, plus_ones = COALESCE($8, plus_ones),
           notes = CASE WHEN $9::boolean THEN $10 ELSE notes END, rsvp = COALESCE($11, rsvp),
           responded_at = CASE WHEN $11 IS NOT NULL AND $11 <> rsvp THEN now() ELSE responded_at END
         WHERE tenant_id = $1 AND id = $2`,
        [
          tenantId,
          req.params.id,
          b.name ?? null,
          b.phone !== undefined,
          b.phone ?? null,
          b.group !== undefined,
          b.group ?? null,
          b.plusOnes ?? null,
          b.notes !== undefined,
          b.notes ?? null,
          b.rsvp ?? null,
        ],
      );
      if (!r.rowCount) throw new AppError("not-found", "No such guest");
      return reply.code(204).send(null);
    },
  );

  v1.delete(
    "/guests/:id",
    { schema: { tags, summary: "Remove a guest", params: Ids, response: { 204: z.null() } } },
    async (req, reply) => {
      const { tenantId } = member(req);
      const r = await pool().query("DELETE FROM guests WHERE tenant_id = $1 AND id = $2", [tenantId, req.params.id]);
      if (!r.rowCount) throw new AppError("not-found", "No such guest");
      return reply.code(204).send(null);
    },
  );

  // The guest's own link: no sign-in, the token is the key (portal /r/{token}).
  const Token = z.object({ token: z.string().min(20).max(64) });
  const Invitation = z.object({
    /** The agency, so the page can show its branding (FR-1.6) */
    tenantId: z.string(),
    guestName: z.string(),
    eventName: z.string(),
    startDate: z.string().nullable(),
    venue: z.string().nullable(),
    rsvp: z.enum(RSVP),
    plusOnes: z.number().int(),
    notes: z.string().nullable(),
  });
  const invitation = async (token: string) => {
    const { rows } = await pool().query<Row>(
      `SELECT g.tenant_id, g.name AS guest_name, e.name AS event_name, to_char(e.start_date, 'YYYY-MM-DD') AS start_date,
              e.venue, g.rsvp, g.plus_ones, g.notes
       FROM guests g JOIN events e ON e.id = g.event_id AND e.tenant_id = g.tenant_id
       WHERE g.token = $1 AND e.status NOT IN ('cancelled', 'closed')`,
      [token],
    );
    const r = rows[0];
    if (!r) throw new AppError("not-found", "This invitation link isn't valid any more");
    return {
      tenantId: String(r.tenant_id).trim(),
      guestName: String(r.guest_name),
      eventName: String(r.event_name),
      startDate: (r.start_date as string | null) ?? null,
      venue: (r.venue as string | null) ?? null,
      rsvp: String(r.rsvp) as (typeof RSVP)[number],
      plusOnes: Number(r.plus_ones),
      notes: (r.notes as string | null) ?? null,
    };
  };

  v1.get(
    "/public/rsvp/:token",
    {
      schema: {
        tags,
        summary: "A guest's invitation, from their RSVP link",
        params: Token,
        response: { 200: Invitation },
      },
    },
    async (req) => invitation(req.params.token),
  );

  v1.post(
    "/public/rsvp/:token",
    {
      schema: {
        tags,
        summary: "A guest answers their invitation: coming or not, plus-ones, dietary and access notes",
        params: Token,
        body: z.object({
          rsvp: z.enum(["yes", "no", "maybe"]),
          plusOnes: z.number().int().min(0).max(20).default(0),
          notes: text(500),
        }),
        response: { 200: Invitation },
      },
    },
    async (req) => {
      await invitation(req.params.token);
      const b = req.body;
      await pool().query(
        "UPDATE guests SET rsvp = $2, plus_ones = $3, notes = $4, responded_at = now() WHERE token = $1",
        [req.params.token, b.rsvp, b.rsvp === "no" ? 0 : b.plusOnes, b.notes],
      );
      return invitation(req.params.token);
    },
  );
}
