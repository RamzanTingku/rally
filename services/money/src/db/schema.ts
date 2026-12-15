// Drizzle tables for the rally_money schema (TDD §6). After a change: pnpm --filter @rally/money db:generate,
// review and commit the SQL in drizzle/; it is applied when the service starts.
import {
  bigint,
  boolean,
  char,
  date,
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

/** Client invoices (FR-10.2). Numbered INV-2027-0042 per agency per year, never reused; voided, never deleted. */
export const invoices = pgTable(
  "invoices",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    year: integer("year").notNull(),
    seq: integer("seq").notNull(),
    /** Where it came from, when it came from a quote's payment schedule (FR-4.7). */
    quoteId: char("quote_id", { length: 26 }),
    eventId: char("event_id", { length: 26 }),
    /** deposit, instalment or manual: the deposit's payment confirms the event (BRL-04). */
    kind: varchar("kind", { length: 12 }).notNull().default("manual"),
    clientName: varchar("client_name", { length: 120 }).notNull(),
    clientEmail: varchar("client_email", { length: 254 }),
    clientPhone: varchar("client_phone", { length: 20 }),
    title: varchar("title", { length: 160 }).notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    issueDate: date("issue_date", { mode: "string" }).notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    /** draft, sent, partially_paid, paid, void. Overdue is worked out from the due date. */
    status: varchar("status", { length: 16 }).notNull(),
    subtotalMinor: minor("subtotal_minor").notNull(),
    vatMinor: minor("vat_minor").notNull(),
    totalMinor: minor("total_minor").notNull(),
    /** Payments minus refunds. */
    paidMinor: minor("paid_minor").notNull().default(0),
    /** Refunded, and the client doesn't owe it again (FR-10.7): taken off what is still to pay. */
    creditedMinor: minor("credited_minor").notNull().default(0),
    notes: text("notes"),
    sentAt: at("sent_at"),
    voidedAt: at("voided_at"),
    voidReason: varchar("void_reason", { length: 200 }),
    version: integer("version").notNull().default(1),
    createdBy: char("created_by", { length: 26 }).notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("invoices_tenant_year_seq").on(t.tenantId, t.year, t.seq),
    index("invoices_tenant_due").on(t.tenantId, t.status, t.dueDate),
    index("invoices_quote").on(t.tenantId, t.quoteId),
  ],
);

/** An invoice's lines, each with its own VAT rate (BRL-10). */
export const invoiceLines = pgTable(
  "invoice_lines",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    invoiceId: char("invoice_id", { length: 26 })
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    description: varchar("description", { length: 300 }).notNull(),
    qtyMilli: integer("qty_milli").notNull(),
    unitPriceMinor: minor("unit_price_minor").notNull(),
    vatBp: integer("vat_bp").notNull(),
  },
  (t) => [index("invoice_lines_invoice").on(t.tenantId, t.invoiceId)],
);

/** Money received against an invoice. Offline methods now; online checkout comes with FR-10.3. */
export const payments = pgTable(
  "payments",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    invoiceId: char("invoice_id", { length: 26 })
      .notNull()
      .references(() => invoices.id),
    amountMinor: minor("amount_minor").notNull(),
    /** cash, bank, bkash, nagad */
    method: varchar("method", { length: 12 }).notNull(),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    reference: varchar("reference", { length: 120 }),
    recordedBy: char("recorded_by", { length: 26 }).notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("payments_invoice").on(t.tenantId, t.invoiceId)],
);

/** Money given back from one payment (FR-10.7). Several part refunds may add up to the payment, never past it. */
export const refunds = pgTable(
  "refunds",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    invoiceId: char("invoice_id", { length: 26 })
      .notNull()
      .references(() => invoices.id),
    paymentId: char("payment_id", { length: 26 })
      .notNull()
      .references(() => payments.id),
    amountMinor: minor("amount_minor").notNull(),
    method: varchar("method", { length: 12 }).notNull(),
    refundedOn: date("refunded_on", { mode: "string" }).notNull(),
    reason: varchar("reason", { length: 200 }).notNull(),
    reference: varchar("reference", { length: 120 }),
    recordedBy: char("recorded_by", { length: 26 }).notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("refunds_invoice").on(t.tenantId, t.invoiceId), index("refunds_payment").on(t.paymentId)],
);

/**
 * A client's "I paid" report (FR-10.4): bKash, Nagad, bank or cash paid outside Rally, with the transaction ID.
 * It changes no balance until the agency verifies it; verifying records a payment.
 */
export const paymentClaims = pgTable(
  "payment_claims",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    invoiceId: char("invoice_id", { length: 26 })
      .notNull()
      .references(() => invoices.id),
    amountMinor: minor("amount_minor").notNull(),
    method: varchar("method", { length: 12 }).notNull(),
    reference: varchar("reference", { length: 120 }).notNull(),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    /** pending, verified or rejected */
    status: varchar("status", { length: 10 }).notNull().default("pending"),
    note: varchar("note", { length: 300 }),
    paymentId: char("payment_id", { length: 26 }),
    decidedBy: char("decided_by", { length: 26 }),
    decidedAt: at("decided_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("payment_claims_status").on(t.tenantId, t.status)],
);

/** Money spent on an event (FR-11.1): vendors paid, transport, materials. Feeds the event's profit (FR-11.5). */
export const expenses = pgTable(
  "expenses",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    eventId: char("event_id", { length: 26 }).notNull(),
    description: varchar("description", { length: 200 }).notNull(),
    paidTo: varchar("paid_to", { length: 160 }),
    amountMinor: minor("amount_minor").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    method: varchar("method", { length: 12 }).notNull(),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    recordedBy: char("recorded_by", { length: 26 }).notNull(),
    /** Set when the expense is a vendor bill payment (FR-7.5); it is then changed on the bill, not here */
    billPaymentId: char("bill_payment_id", { length: 26 }),
    /** FR-11.2: submitted, approved or rejected. Within the recorder's role limit it is approved at once. */
    status: varchar("status", { length: 10 }).notNull().default("approved"),
    reviewedBy: char("reviewed_by", { length: 26 }),
    reviewedAt: at("reviewed_at"),
    /** Why it was rejected */
    reviewComment: varchar("review_comment", { length: 300 }),
    /** The recorder paid with their own money: once approved, the agency owes it to them (FR-11.4) */
    paidPersonally: boolean("paid_personally").notNull().default(false),
    /** FR-11.5: the parts of one expense split across events share this id; the first part keeps any remainder */
    splitGroup: char("split_group", { length: 26 }),
    /** FR-11.5: charged on to the client: it is added to the next invoice made for the event */
    rebillable: boolean("rebillable").notNull().default(false),
    /** The invoice it was added to; cleared if that invoice is voided */
    rebilledInvoiceId: char("rebilled_invoice_id", { length: 26 }),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("expenses_event").on(t.tenantId, t.eventId)],
);

/**
 * Money moved between the agency and its staff (FR-11.4): cash advances, reimbursements and settle-up payments.
 * A party is "agency" or a member's user id.
 */
export const staffTransfers = pgTable(
  "staff_transfers",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    fromParty: varchar("from_party", { length: 26 }).notNull(),
    toParty: varchar("to_party", { length: 26 }).notNull(),
    amountMinor: minor("amount_minor").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    note: varchar("note", { length: 200 }),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    recordedBy: char("recorded_by", { length: 26 }).notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("staff_transfers_tenant").on(t.tenantId, t.currency)],
);

/**
 * Expense approval limits by role (BRL-07), set by the owner. A role with no row uses the default; a null limit
 * means no limit.
 */
export const expenseLimits = pgTable(
  "expense_limits",
  {
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    role: varchar("role", { length: 20 }).notNull(),
    limitMinor: minor("limit_minor"),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.role] })],
);

/**
 * An online payment through SSLCommerz (FR-10.3): one row per checkout session. The transaction ID is the row ID.
 * Pending until SSLCommerz's validation API confirms it; then exactly one payment is recorded.
 */
export const onlinePayments = pgTable(
  "online_payments",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    invoiceId: char("invoice_id", { length: 26 }).notNull(),
    /** The client's private link it was started from, to send them back */
    quoteId: char("quote_id", { length: 26 }).notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    /** pending, paid, failed */
    status: varchar("status", { length: 10 }).notNull().default("pending"),
    valId: varchar("val_id", { length: 80 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("online_payments_invoice").on(t.tenantId, t.invoiceId)],
);
