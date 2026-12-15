import { ulid } from "ulid";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, typedDate } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";
import type { EVENT_TYPES } from "./db/events.js";

type Q = Pick<DbPool, "query">;

/** The checklist a new event starts with, by type: [title, days before (−) or after the event]. */
export const CHECKLISTS: Record<(typeof EVENT_TYPES)[number], [string, number][]> = {
  wedding: [
    ["Confirm the venue booking", -60],
    ["Book decor, catering and photography", -45],
    ["Agree the menu and the guest count", -21],
    ["Share the day's schedule with vendors", -7],
    ["Final walk-through at the venue", -2],
    ["Collect the final payment", 3],
  ],
  corporate: [
    ["Confirm the venue booking", -30],
    ["Book AV, catering and branding", -21],
    ["Confirm the guest list and seating", -7],
    ["Share the run sheet with the team", -3],
    ["Send the event report", 3],
  ],
  conference: [
    ["Confirm the venue and halls", -60],
    ["Confirm speakers and the agenda", -30],
    ["Print badges and signage", -7],
    ["Brief volunteers and check-in", -1],
    ["Send the event report", 5],
  ],
  tour: [
    ["Book transport and hotels", -30],
    ["Collect traveller details", -14],
    ["Share the itinerary with travellers", -3],
    ["Collect the final payment", 2],
  ],
  other: [
    ["Confirm the venue booking", -30],
    ["Book vendors", -21],
    ["Share the day's schedule", -3],
  ],
};

/** Adds the type's checklist to a new event. */
export async function seedChecklist(db: Q, tenantId: string, eventId: string, type: keyof typeof CHECKLISTS) {
  const list = CHECKLISTS[type] ?? CHECKLISTS.other;
  for (const [i, [title, offset]] of list.entries()) {
    await db.query(
      "INSERT INTO event_tasks (id, tenant_id, event_id, title, offset_days, position) VALUES ($1, $2, $3, $4, $5, $6)",
      [ulid(), tenantId, eventId, title, offset, i],
    );
  }
}

const day = (v: unknown) =>
  v instanceof Date
    ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`
    : v == null
      ? null
      : String(v);

const Task = z.object({
  id: z.string(),
  eventId: z.string(),
  eventName: z.string(),
  title: z.string(),
  dueDate: z.string().nullable(),
  done: z.boolean(),
});
type Row = Record<string, unknown>;
const toTask = (r: Row) => ({
  id: String(r.id),
  eventId: String(r.event_id),
  eventName: String(r.event_name),
  title: String(r.title),
  dueDate: day(r.due),
  done: r.done_at != null,
});
/** A task's due date: fixed, or counted from the event's start date. */
const SELECT = `SELECT t.*, e.name AS event_name,
  COALESCE(t.due_date, e.start_date + t.offset_days) AS due
  FROM event_tasks t JOIN events e ON e.id = t.event_id`;

/** Event checklists (FR-6.4): list, add, tick off, change and delete tasks; tasks due across all events. */
export function taskRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return deps.pool;
  };
  const tags = ["events"];
  const Ids = z.object({ id: z.string().length(26) });
  const TaskIds = Ids.extend({ taskId: z.string().length(26) });

  v1.get(
    "/events/:id/tasks",
    {
      schema: {
        tags,
        summary: "An event's checklist, in order",
        params: Ids,
        response: { 200: z.object({ tasks: z.array(Task) }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const { rows } = await pool().query<Row>(
        `${SELECT} WHERE t.tenant_id = $1 AND t.event_id = $2 ORDER BY t.position, t.created_at`,
        [tenantId, req.params.id],
      );
      return { tasks: rows.map(toTask) };
    },
  );

  v1.get(
    "/events/tasks/due",
    {
      schema: {
        tags,
        summary: "Open tasks due within a week or overdue, across events that aren't finished (dashboard)",
        response: { 200: z.object({ tasks: z.array(Task) }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const { rows } = await pool().query<Row>(
        `${SELECT} WHERE t.tenant_id = $1 AND t.done_at IS NULL AND e.status NOT IN ('completed', 'cancelled')
           AND COALESCE(t.due_date, e.start_date + t.offset_days) <= (now() AT TIME ZONE 'Asia/Dhaka')::date + 7
         ORDER BY due LIMIT 50`,
        [tenantId],
      );
      return { tasks: rows.map(toTask) };
    },
  );

  v1.post(
    "/events/:id/tasks",
    {
      schema: {
        tags,
        summary: "Add a task to the checklist",
        params: Ids,
        body: z.object({ title: z.string().trim().min(1).max(200), dueDate: typedDate().nullish() }),
        response: { 201: Task },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      const ev = await pool().query("SELECT 1 FROM events WHERE tenant_id = $1 AND id = $2", [tenantId, req.params.id]);
      if (!ev.rows[0]) throw new AppError("not-found", "No such event");
      const id = ulid();
      await pool().query(
        `INSERT INTO event_tasks (id, tenant_id, event_id, title, due_date, position)
         VALUES ($1, $2, $3, $4, $5, (SELECT COALESCE(max(position), -1) + 1 FROM event_tasks WHERE event_id = $3))`,
        [id, tenantId, req.params.id, req.body.title, req.body.dueDate ?? null],
      );
      const { rows } = await pool().query<Row>(`${SELECT} WHERE t.tenant_id = $1 AND t.id = $2`, [tenantId, id]);
      return reply.code(201).send(toTask(rows[0]!));
    },
  );

  v1.put(
    "/events/:id/tasks/:taskId",
    {
      schema: {
        tags,
        summary: "Tick off, rename or re-date a task",
        params: TaskIds,
        body: z.object({
          done: z.boolean().optional(),
          title: z.string().trim().min(1).max(200).optional(),
          dueDate: typedDate().nullable().optional(),
        }),
        response: { 200: Task },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const b = req.body;
      const r = await pool().query(
        `UPDATE event_tasks SET
           done_at = CASE WHEN $4::boolean IS NULL THEN done_at WHEN $4 THEN COALESCE(done_at, now()) ELSE NULL END,
           title = COALESCE($5, title),
           due_date = CASE WHEN $6::boolean THEN $7::date ELSE due_date END,
           offset_days = CASE WHEN $6::boolean THEN NULL ELSE offset_days END
         WHERE tenant_id = $1 AND event_id = $2 AND id = $3`,
        [
          tenantId,
          req.params.id,
          req.params.taskId,
          b.done ?? null,
          b.title ?? null,
          b.dueDate !== undefined,
          b.dueDate ?? null,
        ],
      );
      if (!r.rowCount) throw new AppError("not-found", "No such task");
      const { rows } = await pool().query<Row>(`${SELECT} WHERE t.tenant_id = $1 AND t.id = $2`, [
        tenantId,
        req.params.taskId,
      ]);
      return toTask(rows[0]!);
    },
  );

  v1.delete(
    "/events/:id/tasks/:taskId",
    { schema: { tags, summary: "Delete a task", params: TaskIds, response: { 204: z.null() } } },
    async (req, reply) => {
      const { tenantId } = member(req);
      await pool().query("DELETE FROM event_tasks WHERE tenant_id = $1 AND event_id = $2 AND id = $3", [
        tenantId,
        req.params.id,
        req.params.taskId,
      ]);
      return reply.code(204).send(null);
    },
  );
}
