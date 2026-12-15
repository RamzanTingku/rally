// Drizzle tables for the rally_events schema (TDD §6). After a change: pnpm --filter @rally/events db:generate,
// review and commit the SQL in drizzle/; it is applied when the service starts.
import {
  bigint,
  boolean,
  char,
  date,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const minor = (name: string) => bigint(name, { mode: "number" });

/** An agency's events (FR-6.1): made from an accepted quote (FR-4.7) or by hand. */
export const events = pgTable(
  "events",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    quoteId: char("quote_id", { length: 26 }),
    leadId: char("lead_id", { length: 26 }),
    name: varchar("name", { length: 160 }).notNull(),
    /** wedding, corporate, conference, tour, other */
    type: varchar("type", { length: 16 }).notNull(),
    startDate: date("start_date", { mode: "string" }),
    endDate: date("end_date", { mode: "string" }),
    venue: varchar("venue", { length: 200 }),
    clientName: varchar("client_name", { length: 120 }).notNull(),
    clientPhone: varchar("client_phone", { length: 20 }),
    clientEmail: varchar("client_email", { length: 254 }),
    guests: integer("guests").notNull().default(0),
    /** planning, confirmed, live, completed, closed, cancelled */
    status: varchar("status", { length: 12 }).notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    /** What the client pays (the accepted quote's total) and what it should cost (its internal cost). */
    revenueMinor: minor("revenue_minor").notNull().default(0),
    /** The VAT inside revenue_minor; it goes to the government, so profit leaves it out. */
    vatMinor: minor("vat_minor").notNull().default(0),
    budgetMinor: minor("budget_minor").notNull().default(0),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("events_tenant_quote").on(t.tenantId, t.quoteId),
    index("events_tenant_start").on(t.tenantId, t.startDate),
  ],
);

/** Guests and RSVPs (FR-6.6): each guest has their own RSVP link (portal /r/{token}). */
export const guests = pgTable(
  "guests",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    eventId: char("event_id", { length: 26 })
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    phone: varchar("phone", { length: 20 }),
    /** e.g. Bride's side, Office */
    guestGroup: varchar("guest_group", { length: 60 }),
    plusOnes: integer("plus_ones").notNull().default(0),
    /** pending, yes, no or maybe */
    rsvp: varchar("rsvp", { length: 8 }).notNull().default("pending"),
    /** Dietary and access notes */
    notes: varchar("notes", { length: 500 }),
    token: varchar("token", { length: 64 }).notNull(),
    respondedAt: at("responded_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("guests_token").on(t.token), index("guests_event").on(t.tenantId, t.eventId)],
);

/** Ticket types (FR-6.7): free or paid, a quantity, a sales window and a limit per order. */
export const ticketTypes = pgTable(
  "ticket_types",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    eventId: char("event_id", { length: 26 })
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 80 }).notNull(),
    /** 0 for a free ticket */
    priceMinor: minor("price_minor").notNull().default(0),
    currency: char("currency", { length: 3 }).notNull(),
    quantity: integer("quantity").notNull(),
    sold: integer("sold").notNull().default(0),
    /** Reserved by checkouts in progress */
    held: integer("held").notNull().default(0),
    salesStart: at("sales_start"),
    salesEnd: at("sales_end"),
    perOrderLimit: smallint("per_order_limit").notNull().default(10),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("ticket_types_event").on(t.tenantId, t.eventId)],
);

/** Agenda sessions (FR-6.3): placed by day, time and place on the event's timeline. */
export const agendaItems = pgTable(
  "agenda_items",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    eventId: char("event_id", { length: 26 })
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 160 }).notNull(),
    day: date("day", { mode: "string" }).notNull(),
    /** Minutes after midnight, Dhaka time */
    startMin: smallint("start_min").notNull(),
    endMin: smallint("end_min").notNull(),
    /** Where it happens, e.g. Main hall or Lawn */
    place: varchar("place", { length: 120 }),
    /** Team members working this session (user ids) */
    staff: char("staff", { length: 26 }).array().notNull().default([]),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("agenda_items_day").on(t.tenantId, t.day)],
);

/** Vendor bills, i.e. payables (FR-7.5): what a booked vendor charges, paid in one or more parts. */
export const vendorBills = pgTable(
  "vendor_bills",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    bookingId: char("booking_id", { length: 26 })
      .notNull()
      .references(() => vendorBookings.id),
    /** The vendor's own invoice number */
    reference: varchar("reference", { length: 60 }),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    paidMinor: bigint("paid_minor", { mode: "number" }).notNull().default(0),
    currency: char("currency", { length: 3 }).notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("vendor_bills_due").on(t.tenantId, t.dueDate)],
);

export const billPayments = pgTable(
  "bill_payments",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    billId: char("bill_id", { length: 26 })
      .notNull()
      .references(() => vendorBills.id, { onDelete: "cascade" }),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    /** cash, bank, bkash or nagad */
    method: varchar("method", { length: 12 }).notNull(),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    paidBy: char("paid_by", { length: 26 }).notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("bill_payments_bill").on(t.tenantId, t.billId)],
);

/** Budget warnings (FR-11.3): one row per event and threshold, written the first time spending reaches it. */
export const budgetAlerts = pgTable(
  "budget_alerts",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    eventId: char("event_id", { length: 26 }).notNull(),
    /** 80 or 100: the percent of the budget that was reached */
    threshold: integer("threshold").notNull(),
    spentMinor: minor("spent_minor").notNull(),
    budgetMinor: minor("budget_minor").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("budget_alerts_once").on(t.tenantId, t.eventId, t.threshold),
    index("budget_alerts_recent").on(t.tenantId, t.createdAt),
  ],
);

/**
 * An event's checklist (FR-6.4). A task's due date is either fixed or counted from the event's start date
 * (offset_days, e.g. -30), so moving the event moves those tasks with it.
 */
export const eventTasks = pgTable(
  "event_tasks",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    eventId: char("event_id", { length: 26 })
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    dueDate: date("due_date", { mode: "string" }),
    offsetDays: integer("offset_days"),
    position: integer("position").notNull(),
    doneAt: at("done_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("event_tasks_event").on(t.tenantId, t.eventId)],
);

/** The agency's vendors (FR-7.1): caterers, decorators, photographers, transport and the rest. */
export const vendors = pgTable(
  "vendors",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    category: varchar("category", { length: 30 }).notNull(),
    phone: varchar("phone", { length: 20 }),
    email: varchar("email", { length: 254 }),
    notes: text("notes"),
    archivedAt: at("archived_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("vendors_tenant").on(t.tenantId)],
);

/** A vendor booked for an event (FR-7.2): what for, the agreed price, and whether they confirmed. */
export const vendorBookings = pgTable(
  "vendor_bookings",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    eventId: char("event_id", { length: 26 })
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    vendorId: char("vendor_id", { length: 26 })
      .notNull()
      .references(() => vendors.id),
    service: varchar("service", { length: 200 }).notNull(),
    amountMinor: minor("amount_minor").notNull(),
    /** requested, confirmed or cancelled */
    status: varchar("status", { length: 10 }).notNull().default("requested"),
    /** The agency's rating after the event (FR-7.6): 1 to 5 for the work and for being on time. */
    ratingQuality: smallint("rating_quality"),
    ratingOnTime: smallint("rating_on_time"),
    /** Purchase order number (FR-7.3), counting up per agency: PO-0001, PO-0002… */
    poNumber: integer("po_number").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("vendor_bookings_event").on(t.tenantId, t.eventId),
    uniqueIndex("vendor_bookings_po").on(t.tenantId, t.poNumber),
  ],
);

/**
 * A file kept with an event (FR-6.5): a contract, design or menu in the private bucket. Shared with the
 * client and with chosen vendor bookings by flag; nothing is shared until the agency says so.
 */
export const eventDocuments = pgTable(
  "event_documents",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    eventId: char("event_id", { length: 26 })
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 160 }).notNull(),
    fileKey: varchar("file_key", { length: 200 }).notNull(),
    contentType: varchar("content_type", { length: 60 }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sharedWithClient: boolean("shared_with_client").notNull().default(false),
    /** Vendor bookings that may see it */
    sharedBookingIds: char("shared_booking_ids", { length: 26 }).array().notNull().default([]),
    uploadedBy: char("uploaded_by", { length: 26 }).notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("event_documents_event").on(t.tenantId, t.eventId), uniqueIndex("event_documents_key").on(t.fileKey)],
);

/** This service's copy of each agency's plan, for its limits (FR-1.2); filled from tenancy's events. */
export const tenantPlans = pgTable("tenant_plans", {
  tenantId: char("tenant_id", { length: 26 }).primaryKey(),
  plan: varchar("plan", { length: 20 }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
