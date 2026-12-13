// Drizzle tables for the rally_leads schema (TDD §6). After a change: pnpm --filter @rally/leads db:generate,
// review and commit the SQL in drizzle/; it is applied when the service starts.
import { char, index, integer, jsonb, pgTable, timestamp, uniqueIndex, varchar, text } from "drizzle-orm/pg-core";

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
    /** What the person agreed to, word for word, and when (FR-3.5). */
    consentText: text("consent_text"),
    consentAt: at("consent_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("leads_tenant_created").on(t.tenantId, t.createdAt), index("leads_contact").on(t.contactId)],
);
