// Drizzle tables for the rally_reports schema (TDD §6). After a change: pnpm --filter @rally/reports db:generate,
// review and commit the SQL in drizzle/; it is applied when the service starts.
import { char, index, jsonb, pgTable, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/**
 * The audit log (FR-14.4): one row per event on the bus, who did it and when. Append-only: a trigger in the
 * migration refuses UPDATE and DELETE, so entries can't be edited. Kept for a year.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    /** The bus event's id, so each event is recorded once */
    eventId: varchar("event_id", { length: 40 }).notNull(),
    actorId: char("actor_id", { length: 26 }),
    /** The event type, e.g. invoice.paid */
    action: varchar("action", { length: 60 }).notNull(),
    /** What it is about, e.g. invoice, and its id */
    entity: varchar("entity", { length: 40 }).notNull(),
    entityId: varchar("entity_id", { length: 40 }),
    /** The event's data: what changed */
    summary: jsonb("summary").notNull(),
    at: at("at").notNull(),
  },
  (t) => [uniqueIndex("audit_log_event").on(t.eventId), index("audit_log_tenant_at").on(t.tenantId, t.at)],
);
