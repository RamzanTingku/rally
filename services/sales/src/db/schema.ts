// Drizzle tables for the rally_sales schema (TDD §6). After a change: pnpm --filter @rally/sales db:generate,
// review and commit the SQL in drizzle/; it is applied when the service starts.
import {
  bigint,
  char,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const minor = (name: string) => bigint(name, { mode: "number" });

/**
 * The catalogue (FR-4.2): things an agency sells. An item has its own price and cost; a package is a named
 * bundle of items whose price and cost are worked out from them. Quotes copy what they use, so later price
 * changes never alter a quote that was already sent.
 */
export const catalogItems = pgTable(
  "catalog_items",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    /** item or package */
    kind: varchar("kind", { length: 10 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description"),
    category: varchar("category", { length: 60 }),
    /** each, per_guest, per_day, per_hour (LINE_UNITS in @rally/shared) */
    unit: varchar("unit", { length: 12 }).notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    /** Items only; a package's come from its parts. */
    priceMinor: minor("price_minor"),
    costMinor: minor("cost_minor"),
    /** Until the vendors module arrives (FR-7.1), the usual supplier by name. */
    vendorName: varchar("vendor_name", { length: 120 }),
    archivedAt: at("archived_at"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("catalog_items_tenant").on(t.tenantId, t.kind, t.name)],
);

/** What a package contains. */
export const catalogPackageItems = pgTable(
  "catalog_package_items",
  {
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    packageId: char("package_id", { length: 26 })
      .notNull()
      .references(() => catalogItems.id, { onDelete: "cascade" }),
    itemId: char("item_id", { length: 26 })
      .notNull()
      .references(() => catalogItems.id),
    /** Quantity in thousandths; per_guest items ignore it and follow the guest count. */
    qtyMilli: integer("qty_milli").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [primaryKey({ columns: [t.packageId, t.itemId] })],
);

/**
 * A quote (FR-4.3). Lines are copies, not links: a later catalogue price change never alters a quote.
 * `version` guards against two people saving over each other (TDD §7.1, If-Match).
 */
export const quotes = pgTable(
  "quotes",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    /** Q-0001, Q-0002 … per agency. */
    number: integer("number").notNull(),
    /** The enquiry it came from, if any (FR-3.16). */
    leadId: char("lead_id", { length: 26 }),
    clientName: varchar("client_name", { length: 120 }).notNull(),
    clientPhone: varchar("client_phone", { length: 20 }),
    clientEmail: varchar("client_email", { length: 254 }),
    title: varchar("title", { length: 160 }).notNull(),
    eventDate: varchar("event_date", { length: 10 }),
    guests: integer("guests").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    discountBp: integer("discount_bp").notNull().default(0),
    vatBp: integer("vat_bp").notNull(),
    notes: text("notes"),
    terms: text("terms"),
    validUntil: varchar("valid_until", { length: 10 }).notNull(),
    /** draft, sent, accepted, declined, expired, revised (the client asked for changes; see the next revision) */
    status: varchar("status", { length: 12 }).notNull(),
    /** Kept in step on every save, for lists and reports. */
    totalMinor: minor("total_minor").notNull(),
    marginMinor: minor("margin_minor").notNull(),
    version: integer("version").notNull().default(1),
    /** 1 for the first quote; each change the client asks for makes the next one (FR-4.6). */
    revision: integer("revision").notNull().default(1),
    /** The version this one replaces. */
    previousId: char("previous_id", { length: 26 }),
    /** What the client asked to change, on the version made for it. */
    changeNote: text("change_note"),
    changesRequestedAt: at("changes_requested_at"),
    /** Acceptance record (FR-4.6): typed name, time and IP. */
    acceptedAt: at("accepted_at"),
    acceptedName: varchar("accepted_name", { length: 120 }),
    /** FR-4.4: a planner asked the owner to approve this quote's low margin */
    marginRequestedAt: at("margin_requested_at"),
    marginRequestedBy: char("margin_requested_by", { length: 26 }),
    /** The owner's decision on the low margin: approved or rejected, for the version they saw */
    marginDecision: varchar("margin_decision", { length: 10 }),
    marginDecidedBy: char("margin_decided_by", { length: 26 }),
    marginDecidedAt: at("margin_decided_at"),
    marginDecidedVersion: integer("margin_decided_version"),
    marginDecisionNote: varchar("margin_decision_note", { length: 300 }),
    acceptedIp: varchar("accepted_ip", { length: 45 }),
    /** The secret part of the client's link (FR-4.5); set when first sent, works like a password. */
    shareToken: varchar("share_token", { length: 64 }),
    sentAt: at("sent_at"),
    /** email, whatsapp or link */
    sentVia: varchar("sent_via", { length: 10 }),
    /** Open tracking: the client opened the link. */
    firstOpenedAt: at("first_opened_at"),
    lastOpenedAt: at("last_opened_at"),
    openCount: integer("open_count").notNull().default(0),
    /** When the "expires in 2 days" reminder went to the client (FR-4.8). */
    remindedAt: at("reminded_at"),
    createdBy: char("created_by", { length: 26 }).notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("quotes_tenant_number_revision").on(t.tenantId, t.number, t.revision),
    index("quotes_tenant_updated").on(t.tenantId, t.updatedAt),
    uniqueIndex("quotes_share_token").on(t.shareToken),
  ],
);

export const quoteLines = pgTable(
  "quote_lines",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    quoteId: char("quote_id", { length: 26 })
      .notNull()
      .references(() => quotes.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    /** A heading the line sits under, such as "Catering" or "Day 2". */
    section: varchar("section", { length: 80 }),
    /** Where it was copied from, for reports; null for a custom line. */
    catalogItemId: char("catalog_item_id", { length: 26 }),
    name: varchar("name", { length: 160 }).notNull(),
    description: text("description"),
    unit: varchar("unit", { length: 12 }).notNull(),
    qtyMilli: integer("qty_milli").notNull(),
    unitPriceMinor: minor("unit_price_minor").notNull(),
    unitCostMinor: minor("unit_cost_minor").notNull(),
    discountBp: integer("discount_bp").notNull().default(0),
  },
  (t) => [index("quote_lines_quote").on(t.quoteId, t.position)],
);

/** Quote rules per agency (FR-4.4): below this margin, in basis points, a quote needs the owner's approval. */
export const quoteSettings = pgTable("quote_settings", {
  tenantId: char("tenant_id", { length: 26 }).primaryKey(),
  minMarginBp: integer("min_margin_bp").notNull().default(1500),
});
