import { ulid } from "ulid";
import { withTransaction, type DbPool } from "@rally/service-kit/db";

export interface TemplateRows {
  sessions: { day: number; title: string; startMin: number; endMin: number; place: string | null }[];
  /** offsetDays counts from the event's start date */
  tasks: { title: string; offsetDays: number }[];
  days: number;
}

/**
 * Fills an event's agenda and checklist from a template (FR-6.2), in one transaction. Sessions land on the
 * event's days; tasks are counted from its start date, so moving the event moves them. The end date stretches to
 * cover the template's days. Refused once the event has sessions, so a template is never added twice.
 */
export async function applyTemplate(
  pool: DbPool,
  tenantId: string,
  eventId: string,
  t: TemplateRows,
): Promise<"no-event" | "no-date" | "closed" | "has-sessions" | { endDate: string }> {
  return withTransaction(pool, async (tx) => {
    const { rows } = await tx.query<{ start: string | null; status: string }>(
      "SELECT to_char(start_date, 'YYYY-MM-DD') AS start, status FROM events WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
      [tenantId, eventId],
    );
    const ev = rows[0];
    if (!ev) return "no-event";
    if (ev.status === "closed" || ev.status === "cancelled") return "closed";
    if (!ev.start) return "no-date";
    const { rowCount } = await tx.query("SELECT 1 FROM agenda_items WHERE tenant_id = $1 AND event_id = $2 LIMIT 1", [
      tenantId,
      eventId,
    ]);
    if (rowCount) return "has-sessions";
    for (const s of t.sessions)
      await tx.query(
        `INSERT INTO agenda_items (id, tenant_id, event_id, title, day, start_min, end_min, place)
         VALUES ($1, $2, $3, $4, $5::date + $6::int, $7, $8, $9)`,
        [ulid(), tenantId, eventId, s.title, ev.start, s.day, s.startMin, s.endMin, s.place],
      );
    const { rows: pos } = await tx.query<{ next: number }>(
      "SELECT COALESCE(max(position), -1) + 1 AS next FROM event_tasks WHERE tenant_id = $1 AND event_id = $2",
      [tenantId, eventId],
    );
    let position = Number(pos[0]!.next);
    for (const task of t.tasks)
      await tx.query(
        `INSERT INTO event_tasks (id, tenant_id, event_id, title, offset_days, position) VALUES ($1, $2, $3, $4, $5, $6)`,
        [ulid(), tenantId, eventId, task.title, task.offsetDays, position++],
      );
    const { rows: end } = await tx.query<{ end: string }>(
      `UPDATE events SET end_date = GREATEST(COALESCE(end_date, start_date), start_date + $3::int),
         version = version + 1, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 RETURNING to_char(end_date, 'YYYY-MM-DD') AS end`,
      [tenantId, eventId, t.days - 1],
    );
    return { endDate: end[0]!.end };
  });
}
