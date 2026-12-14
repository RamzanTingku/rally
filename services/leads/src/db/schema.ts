import { sql } from "drizzle-orm";
// Drizzle tables for the rally_leads schema (TDD §6). After a change: pnpm --filter @rally/leads db:generate,
// review and commit the SQL in drizzle/; it is applied when the service starts.
import {
  boolean,
  char,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  varchar,
  text,
} from "drizzle-orm/pg-core";

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/** A public form. `fields` follows FormField in src/forms.ts until the form builder's schema arrives (FR-3.1). */
export const forms = pgTable(
  "forms",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    slug: varchar("slug", { length: 60 }).notNull(),
    title: varchar("title", { length: 120 }).notNull(),
    fields: jsonb("fields").notNull(),
    version: integer("version").notNull().default(1),
    /** open or closed */
    status: varchar("status", { length: 20 }).notNull(),
    /** Form settings (FR-3.2): takes entries only between these times, when set. */
    opensAt: at("opens_at"),
    closesAt: at("closes_at"),
    /** Most entries the form takes; null for no limit. */
    capacity: integer("capacity"),
    /** One entry per phone number. */
    onePerPhone: boolean("one_per_phone").notNull().default(false),
    /** The language the form opens in for visitors who haven't picked one: en or bn. */
    language: varchar("language", { length: 5 }).notNull().default("en"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("forms_tenant_slug").on(t.tenantId, t.slug)],
);

/** A person who contacted the agency; one per phone number per agency (TDD §14.2). */
export const contacts = pgTable(
  "contacts",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    /** E.164 */
    phone: varchar("phone", { length: 20 }).notNull(),
    email: varchar("email", { length: 254 }),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("contacts_tenant_phone").on(t.tenantId, t.phone)],
);

/** An enquiry. Stage moves through the pipeline (FR-3.12). */
export const leads = pgTable(
  "leads",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    contactId: char("contact_id", { length: 26 })
      .notNull()
      .references(() => contacts.id),
    formId: char("form_id", { length: 26 }).references(() => forms.id),
    formVersion: integer("form_version"),
    /** form, whatsapp, messenger, lead-ad, manual */
    channel: varchar("channel", { length: 20 }).notNull(),
    stage: varchar("stage", { length: 20 }).notNull(),
    answers: jsonb("answers").notNull(),
    utm: jsonb("utm"),
    /** Why a lost lead was lost (FR-3.12). */
    lostReason: varchar("lost_reason", { length: 200 }),
    /** What the person agreed to, word for word, and when (FR-3.5). */
    consentText: text("consent_text"),
    consentAt: at("consent_at"),
    /** FR-3.14: merged into this lead, which now holds its timeline; hidden from lists */
    mergedInto: char("merged_into", { length: 26 }),
    /** FR-3.17: the team member following it up */
    assigneeUserId: char("assignee_user_id", { length: 26 }),
    /** FR-3.17: free tags, lower case */
    tags: varchar("tags", { length: 40 })
      .array()
      .notNull()
      .default(sql`'{}'::varchar[]`),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("leads_tenant_created").on(t.tenantId, t.createdAt), index("leads_contact").on(t.contactId)],
);

/** A lead's timeline (FR-3.13): submissions, stage changes and, later, messages, notes and quotes. */
export const leadEvents = pgTable(
  "lead_events",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    leadId: char("lead_id", { length: 26 })
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    /** submitted, stage-changed */
    kind: varchar("kind", { length: 30 }).notNull(),
    data: jsonb("data").notNull(),
    /** Who did it; null for the client or the system. */
    actorUserId: char("actor_user_id", { length: 26 }),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("lead_events_lead").on(t.leadId, t.createdAt)],
);

/** Follow-up reminders on a lead (FR-3.13). Shown to their owner when due; done once handled. */
export const reminders = pgTable(
  "reminders",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    leadId: char("lead_id", { length: 26 })
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    userId: char("user_id", { length: 26 }).notNull(),
    dueAt: at("due_at").notNull(),
    text: varchar("text", { length: 300 }).notNull(),
    doneAt: at("done_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("reminders_due").on(t.tenantId, t.userId, t.dueAt)],
);

/** @mentions in lead notes (FR-3.13): the person mentioned sees them until they mark them seen. */
export const mentions = pgTable(
  "mentions",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    leadId: char("lead_id", { length: 26 })
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    /** Who was mentioned, and who wrote the note */
    userId: char("user_id", { length: 26 }).notNull(),
    byUserId: char("by_user_id", { length: 26 }).notNull(),
    text: varchar("text", { length: 300 }).notNull(),
    seenAt: at("seen_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("mentions_for").on(t.tenantId, t.userId, t.seenAt)],
);

/** This service's copy of each agency's plan, for its limits (FR-1.2); filled from tenancy's events. */
export const tenantPlans = pgTable("tenant_plans", {
  tenantId: char("tenant_id", { length: 26 }).primaryKey(),
  plan: varchar("plan", { length: 20 }).notNull(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

/**
 * Who gets new enquiries (FR-3.15). round-robin takes turns through `members`; by-form sends each form's
 * enquiries to its person in `byForm` and takes turns for the rest. `turn` counts assignments so far.
 */
export const assignmentRules = pgTable("assignment_rules", {
  tenantId: char("tenant_id", { length: 26 }).primaryKey(),
  mode: varchar("mode", { length: 12 }).notNull().default("off"),
  members: char("members", { length: 26 })
    .array()
    .notNull()
    .default(sql`'{}'`),
  byForm: jsonb("by_form").$type<Record<string, string>>().notNull().default({}),
  turn: integer("turn").notNull().default(0),
  updatedAt: at("updated_at").notNull().defaultNow(),
});
