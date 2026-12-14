// Drizzle tables for the rally_tenancy schema (TDD §6). After a change: pnpm --filter @rally/tenancy db:generate,
// review and commit the SQL in drizzle/; it is applied when the service starts.
import { char, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/** An agency (FR-1.1). */
export const tenants = pgTable("tenants", {
  id: char("id", { length: 26 }).primaryKey(),
  /** Lowercase, 3–40 characters, unique: the agency's address (alpha-events.rally.app). */
  slug: varchar("slug", { length: 40 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  /** ISO 3166-1 alpha-2 */
  country: char("country", { length: 2 }).notNull(),
  /** ISO 4217 */
  currency: char("currency", { length: 3 }).notNull(),
  contactEmail: varchar("contact_email", { length: 254 }).notNull(),
  businessType: varchar("business_type", { length: 40 }).notNull(),
  plan: varchar("plan", { length: 20 }).notNull(),
  /** trialing, active, read_only (trial ended unpaid, FR-1.4), past-due, suspended, closed */
  status: varchar("status", { length: 20 }).notNull(),
  trialEndsAt: at("trial_ends_at"),
  ownerUserId: char("owner_user_id", { length: 26 }).notNull(),
  createdAt: at("created_at").notNull().defaultNow(),
});

/** Branding (FR-1.6): what clients see on the booking page, forms, emails, tickets and PDFs. */
export const branding = pgTable("branding", {
  tenantId: char("tenant_id", { length: 26 }).primaryKey(),
  /** #rrggbb */
  color: char("color", { length: 7 }),
  logoUrl: varchar("logo_url", { length: 500 }),
  /** The name emails come from */
  senderName: varchar("sender_name", { length: 80 }),
  footer: varchar("footer", { length: 300 }),
  /** The number clients message on WhatsApp or call (FR-5.6), in +international form */
  contactPhone: varchar("contact_phone", { length: 20 }),
  updatedAt: at("updated_at").notNull().defaultNow(),
});
