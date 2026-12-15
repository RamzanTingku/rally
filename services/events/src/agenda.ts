import { ulid } from "ulid";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, typedDate } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";

/** "HH:MM", 00:00 to 24:00 */
const Clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/, "Use a time like 18:30");
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const toClock = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const place = z
  .string()
  .trim()
  .max(120)
  .nullish()
  .transform((v) => v || null);

const Conflict = z.object({
  /** overlap: same place at the same time; staff: a team member is somewhere else then */
  kind: z.enum(["overlap", "staff"]),
  withId: z.string(),
  withTitle: z.string(),
  /** The other session's event, when it is a different one */
  withEvent: z.string().nullable(),
  withTime: z.string(),
  userId: z.string().nullable(),
});
const Item = z.object({
  id: z.string(),
  title: z.string(),
  day: z.string(),
  start: z.string(),
  end: z.string(),
  place: z.string().nullable(),
  staff: z.array(z.string()),
  conflicts: z.array(Conflict),
});
interface Row {
  id: string;
  event_id: string;
  event_name: string;
  title: string;
  day: string;
  start_min: number;
  end_min: number;
  place: string | null;
  staff: string[];
}

/** FR-6.3: one event's sessions, each with what clashes with it. Sessions with clashes can still be saved. */
export function withConflicts(mine: Row[], all: Row[], eventId: string): z.infer<typeof Item>[] {
  const same = (a: string | null, b: string | null) =>
    Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());
  return mine.map((a) => {
    const conflicts: z.infer<typeof Conflict>[] = [];
    for (const b of all) {
      if (b.id === a.id || b.day !== a.day || !(a.start_min < b.end_min && b.start_min < a.end_min)) continue;
      const other = {
        withId: b.id,
        withTitle: b.title,
        withEvent: b.event_id === eventId ? null : b.event_name,
        withTime: `${toClock(b.start_min)}–${toClock(b.end_min)}`,
      };
      if (b.event_id === eventId && same(a.place, b.place)) conflicts.push({ kind: "overlap", ...other, userId: null });
      for (const u of a.staff.filter((s) => b.staff.includes(s)))
        conflicts.push({ kind: "staff", ...other, userId: u });
    }
    return {
      id: a.id,
      title: a.title,
      day: a.day,
      start: toClock(a.start_min),
      end: toClock(a.end_min),
      place: a.place,
      staff: a.staff,
      conflicts,
    };
  });
}

/** The agenda builder (FR-6.3): sessions by day, time and place, with overlap and double-booking flags. */
export function agendaRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return deps.pool;
  };
  const tags = ["events"];
  const Ids = z.object({ id: z.string().length(26) });
  const SELECT = `SELECT i.id, i.event_id, e.name AS event_name, i.title, to_char(i.day, 'YYYY-MM-DD') AS day,
      i.start_min, i.end_min, i.place, i.staff
    FROM agenda_items i JOIN events e ON e.id = i.event_id`;

  const agenda = async (tenantId: string, eventId: string) => {
    const { rows: mine } = await pool().query<Row>(
      `${SELECT} WHERE i.tenant_id = $1 AND i.event_id = $2 ORDER BY i.day, i.start_min, i.title`,
      [tenantId, eventId],
    );
    const days = [...new Set(mine.map((r) => r.day))];
    // Staff can be double-booked across the agency's events, so look at every session on those days.
    const { rows: all } = days.length
      ? await pool().query<Row>(`${SELECT} WHERE i.tenant_id = $1 AND i.day = ANY($2::date[])`, [tenantId, days])
      : { rows: [] as Row[] };
    return withConflicts(
      mine.map((r) => ({ ...r, staff: r.staff.map((s) => s.trim()) })),
      all.map((r) => ({ ...r, staff: r.staff.map((s) => s.trim()) })),
      eventId,
    );
  };
  const eventOf = async (tenantId: string, agendaId: string) => {
    const { rows } = await pool().query<{ event_id: string }>(
      "SELECT event_id FROM agenda_items WHERE tenant_id = $1 AND id = $2",
      [tenantId, agendaId],
    );
    if (!rows[0]) throw new AppError("not-found", "No such session");
    return rows[0].event_id;
  };
  // Saving with conflicts is allowed but logged (FR-6.3).
  const logConflicts = async (
    log: { info: (o: object, m: string) => void },
    tenantId: string,
    eventId: string,
    id: string,
  ) => {
    const item = (await agenda(tenantId, eventId)).find((i) => i.id === id);
    if (item?.conflicts.length) {
      log.info({ agendaId: id, conflicts: item.conflicts.map((c) => c.kind) }, "agenda saved with conflicts");
    }
  };
  const Body = z.object({
    title: z.string().trim().min(1).max(160),
    day: typedDate(),
    start: Clock,
    end: Clock,
    place,
    staff: z.array(z.string().length(26)).max(30).default([]),
  });

  v1.get(
    "/events/:id/agenda",
    {
      schema: {
        tags,
        summary: "An event's agenda: sessions by day and time, each with its conflicts",
        params: Ids,
        response: { 200: z.object({ items: z.array(Item) }) },
      },
    },
    async (req) => ({ items: await agenda(member(req).tenantId, req.params.id) }),
  );

  v1.post(
    "/events/:id/agenda",
    {
      schema: {
        tags,
        summary: "Add a session to an event's agenda",
        params: Ids,
        body: Body.refine((b) => toMin(b.end) > toMin(b.start), { message: "End after it starts", path: ["end"] }),
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      const b = req.body;
      const { rowCount } = await pool().query("SELECT 1 FROM events WHERE tenant_id = $1 AND id = $2", [
        tenantId,
        req.params.id,
      ]);
      if (!rowCount) throw new AppError("not-found", "No such event");
      const id = ulid();
      await pool().query(
        `INSERT INTO agenda_items (id, tenant_id, event_id, title, day, start_min, end_min, place, staff)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [id, tenantId, req.params.id, b.title, b.day, toMin(b.start), toMin(b.end), b.place, [...new Set(b.staff)]],
      );
      await logConflicts(req.log, tenantId, req.params.id, id);
      return reply.code(201).send({ id });
    },
  );

  v1.put(
    "/agenda/:id",
    {
      schema: {
        tags,
        summary: "Move, resize or change a session",
        params: Ids,
        body: Body.partial(),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      const b = req.body;
      const eventId = await eventOf(tenantId, req.params.id);
      // The end-after-start rule is in the WHERE, so a bad move changes nothing.
      const { rowCount } = await pool().query(
        `UPDATE agenda_items SET title = COALESCE($3, title), day = COALESCE($4::date, day),
           start_min = COALESCE($5, start_min), end_min = COALESCE($6, end_min),
           place = CASE WHEN $7::boolean THEN $8 ELSE place END, staff = COALESCE($9::char(26)[], staff)
         WHERE tenant_id = $1 AND id = $2 AND COALESCE($6, end_min) > COALESCE($5, start_min)`,
        [
          tenantId,
          req.params.id,
          b.title ?? null,
          b.day ?? null,
          b.start ? toMin(b.start) : null,
          b.end ? toMin(b.end) : null,
          b.place !== undefined,
          b.place ?? null,
          b.staff ? [...new Set(b.staff)] : null,
        ],
      );
      if (!rowCount) throw new AppError("validation", "A session must end after it starts");
      await logConflicts(req.log, tenantId, eventId, req.params.id);
      return reply.code(204).send(null);
    },
  );

  v1.delete(
    "/agenda/:id",
    { schema: { tags, summary: "Remove a session", params: Ids, response: { 204: z.null() } } },
    async (req, reply) => {
      const { tenantId } = member(req);
      const r = await pool().query("DELETE FROM agenda_items WHERE tenant_id = $1 AND id = $2", [
        tenantId,
        req.params.id,
      ]);
      if (!r.rowCount) throw new AppError("not-found", "No such session");
      return reply.code(204).send(null);
    },
  );

  // The client's booking page (FR-5.5): the plan of the event made from this quote, without staff names.
  // The quote ID comes from the client's private link, as for its invoices and documents.
  v1.get(
    "/public/agenda",
    {
      schema: {
        tags,
        summary: "The event's plan for the client's booking page",
        querystring: z.object({ quote: z.string().length(26) }),
        response: {
          200: z.object({
            items: z.array(
              z.object({
                title: z.string(),
                day: z.string(),
                startMin: z.number().int(),
                endMin: z.number().int(),
                place: z.string().nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (req) => {
      const { rows } = await pool().query<{
        title: string;
        day: string;
        start_min: number;
        end_min: number;
        place: string | null;
      }>(
        `SELECT i.title, to_char(i.day, 'YYYY-MM-DD') AS day, i.start_min, i.end_min, i.place
         FROM agenda_items i JOIN events e ON e.tenant_id = i.tenant_id AND e.id = i.event_id
         WHERE e.quote_id = $1 ORDER BY i.day, i.start_min, i.id LIMIT 200`,
        [req.query.quote],
      );
      return {
        items: rows.map((r) => ({
          title: r.title,
          day: r.day,
          startMin: r.start_min,
          endMin: r.end_min,
          place: r.place,
        })),
      };
    },
  );
}
