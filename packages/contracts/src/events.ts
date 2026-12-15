import { z } from "zod";
import { defineEvent } from "./event.js";

// The events named in TDD §2.3, version 1. Fields are what every consumer needs today;
// features add optional fields as they arrive.

const id = z.string().min(1);
const money = z.object({ amountMinor: z.number().int(), currency: z.string().length(3) });

export const tenantCreated = defineEvent({
  type: "tenant.created",
  version: 1,
  source: "tenancy",
  description: "An agency signed up.",
  data: z.object({
    tenantId: id,
    slug: z.string(),
    ownerEmail: z.email(),
    businessType: z.string(),
    plan: z.string(),
    /** Added with agency sign-up (FR-1.1): identity makes this user the agency's owner. */
    ownerUserId: id.optional(),
    name: z.string().optional(),
    trialEndsAt: z.iso.datetime().optional(),
  }),
});

export const tenantPlanChanged = defineEvent({
  type: "tenant.plan-changed",
  version: 1,
  source: "tenancy",
  description: "An agency moved to another plan.",
  data: z.object({ tenantId: id, from: z.string(), to: z.string() }),
});

export const tenantTrialEnding = defineEvent({
  type: "tenant.trial-ending",
  version: 1,
  source: "tenancy",
  description: "An agency's free trial ends soon (FR-1.4): sent 7, 3 and 1 days before; identity emails the owners.",
  data: z.object({ tenantId: id, daysLeft: z.number().int().min(1), trialEndsAt: z.iso.datetime() }),
});

export const tenantStatusChanged = defineEvent({
  type: "tenant.status-changed",
  version: 1,
  source: "tenancy",
  description: "An agency's status changed, e.g. trialing → read_only when the trial ends unpaid (FR-1.4).",
  data: z.object({ tenantId: id, from: z.string(), to: z.string(), reason: z.string() }),
});

export const tenantSuspended = defineEvent({
  type: "tenant.suspended",
  version: 1,
  source: "tenancy",
  description: "The platform suspended an agency.",
  data: z.object({ tenantId: id, reason: z.string() }),
});

export const userInvited = defineEvent({
  type: "user.invited",
  version: 1,
  source: "identity",
  description: "Someone was invited to an agency's team.",
  data: z.object({ inviteId: id, tenantId: id, roleIds: z.array(id), channel: z.enum(["email", "whatsapp"]) }),
});

export const memberRolesChanged = defineEvent({
  type: "member.roles-changed",
  version: 1,
  source: "identity",
  description: "A team member's roles changed.",
  data: z.object({ userId: id, tenantId: id, roleIds: z.array(id) }),
});

export const sessionRevoked = defineEvent({
  type: "session.revoked",
  version: 1,
  source: "identity",
  description: "A sign-in session ended early (sign-out everywhere, reuse detected, member removed).",
  data: z.object({ userId: id, sessionId: id, reason: z.string() }),
});

export const leadCreated = defineEvent({
  type: "lead.created",
  version: 1,
  source: "leads",
  description: "A new enquiry arrived from a form, WhatsApp or Facebook.",
  data: z.object({
    leadId: id,
    channel: z.enum(["form", "whatsapp", "messenger", "lead-ad", "manual"]),
    formId: id.optional(),
    utm: z.record(z.string(), z.string()).optional(),
  }),
});

export const leadAssigned = defineEvent({
  type: "lead.assigned",
  version: 1,
  source: "leads",
  description: "The agency's assignment rule gave a new enquiry to a member (FR-3.15); identity emails them.",
  data: z.object({ leadId: id, assigneeUserId: id, rule: z.enum(["form", "round-robin"]) }),
});

export const leadConverted = defineEvent({
  type: "lead.converted",
  version: 1,
  source: "leads",
  description: "A lead became a client or a guest.",
  data: z.object({ leadId: id, clientId: id.optional(), guestId: id.optional() }),
});

export const quoteDrafted = defineEvent({
  type: "quote.drafted",
  version: 1,
  source: "sales",
  description: "A draft quote was started; from an enquiry, leads links it on the enquiry's timeline (FR-3.16).",
  data: z.object({ quoteId: id, number: z.number().int(), leadId: id.optional() }),
});

export const quoteSent = defineEvent({
  type: "quote.sent",
  version: 1,
  source: "sales",
  description: "A quote went to the client; leads moves its enquiry to Quoted (FR-4.5).",
  data: z.object({
    quoteId: id,
    number: z.number().int(),
    via: z.enum(["email", "whatsapp", "link"]),
    leadId: id.optional(),
  }),
});

export const quoteAccepted = defineEvent({
  type: "quote.accepted",
  version: 1,
  source: "sales",
  description: "A client accepted a quote; events and money set up the event and invoices.",
  data: z.object({ quoteId: id, version: z.number().int(), clientId: id, total: money }),
});

/**
 * v2: what sales knows when the client accepts from the quote link (FR-4.6). v1 asked for a client ID,
 * which comes with the Clients module; nothing published v1.
 */
export const quoteAcceptedV2 = defineEvent({
  type: "quote.accepted",
  version: 2,
  source: "sales",
  description: "A client accepted a quote from its link; leads marks the enquiry won, events and money set up next.",
  data: z.object({
    quoteId: id,
    number: z.number().int(),
    revision: z.number().int().min(1),
    acceptedName: z.string(),
    total: money,
    leadId: id.optional(),
    /** What events and money need to set up the booking (FR-4.7). */
    title: z.string().optional(),
    eventDate: z.iso.date().optional(),
    guests: z.number().int().optional(),
    clientName: z.string().optional(),
    clientPhone: z.string().optional(),
    clientEmail: z.string().optional(),
    /** The quote's internal cost: the event's starting budget. */
    costMinor: z.number().int().optional(),
    /** The VAT inside the total: collected for the government, so never part of the agency's profit. */
    vatMinor: z.number().int().min(0).optional(),
  }),
});

export const quoteChangesRequested = defineEvent({
  type: "quote.changes-requested",
  version: 1,
  source: "sales",
  description: "The client asked for changes; sales opened the next version as a draft for the planner (FR-4.6).",
  data: z.object({
    /** The new draft. */
    quoteId: id,
    previousId: id,
    number: z.number().int(),
    revision: z.number().int().min(2),
    comment: z.string(),
    leadId: id.optional(),
  }),
});

export const bookingCreated = defineEvent({
  type: "booking.created",
  version: 1,
  source: "sales",
  description: "A customer booked an offer from the storefront.",
  data: z.object({
    bookingId: id,
    offerId: id,
    departureId: id.optional(),
    people: z.number().int().min(1),
    total: money,
    payNow: money.optional(),
  }),
});

export const bookingLinkReset = defineEvent({
  type: "booking.link-reset",
  version: 1,
  source: "sales",
  description: "Staff reset a booking's private link; the old link stops working.",
  data: z.object({ bookingId: id }),
});

export const eventCreated = defineEvent({
  type: "event.created",
  version: 1,
  source: "events",
  description: "An event was created (from an accepted quote, a booking or by hand).",
  data: z.object({ eventId: id, startsAt: z.iso.datetime(), quoteId: id.optional(), bookingId: id.optional() }),
});

export const agendaUpdated = defineEvent({
  type: "agenda.updated",
  version: 1,
  source: "events",
  description: "An event's agenda changed.",
  data: z.object({ eventId: id }),
});

export const approvalRequested = defineEvent({
  type: "approval.requested",
  version: 1,
  source: "events",
  description: "The client is asked to approve a change.",
  data: z.object({ approvalId: id, eventId: id, kind: z.enum(["menu", "decor", "budget", "other"]) }),
});

export const ticketIssued = defineEvent({
  type: "ticket.issued",
  version: 1,
  source: "events",
  description: "A ticket was issued to a guest.",
  data: z.object({ ticketId: id, eventId: id, ticketTypeId: id }),
});

export const checkinCreated = defineEvent({
  type: "checkin.created",
  version: 1,
  source: "logistics",
  description: "A guest was checked in at the gate.",
  data: z.object({ checkinId: id, eventId: id, ticketId: id, at: z.iso.datetime() }),
});

export const runUpdated = defineEvent({
  type: "run.updated",
  version: 1,
  source: "logistics",
  description: "A shuttle run changed state.",
  data: z.object({ runId: id, eventId: id, status: z.string() }),
});

export const incidentCreated = defineEvent({
  type: "incident.created",
  version: 1,
  source: "logistics",
  description: "Staff reported an incident.",
  data: z.object({ incidentId: id, eventId: id, severity: z.enum(["low", "medium", "high"]) }),
});

export const invoiceIssued = defineEvent({
  type: "invoice.issued",
  version: 1,
  source: "money",
  description: "An invoice was issued to a client.",
  data: z.object({
    invoiceId: id,
    clientId: id.optional(),
    bookingId: id.optional(),
    total: money,
    dueOn: z.iso.date(),
  }),
});

export const expenseRecorded = defineEvent({
  type: "expense.recorded",
  version: 1,
  source: "money",
  description: "Money was paid out for an event; `spent` is the event's total in that currency, for budget alerts.",
  data: z.object({ expenseId: id, eventId: id, spent: money }),
});

export const billPaid = defineEvent({
  type: "bill.paid",
  version: 1,
  source: "events",
  description: "The agency paid (part of) a vendor bill (FR-7.5); the money service records it as the event's expense.",
  data: z.object({
    billId: id,
    paymentId: id,
    eventId: id,
    vendorName: z.string(),
    description: z.string(),
    amount: money,
    method: z.string(),
    paidOn: z.string(),
    paidBy: id,
  }),
});

export const invoicePaid = defineEvent({
  type: "invoice.paid",
  version: 1,
  source: "money",
  description: "An invoice is paid in full; the deposit of an accepted quote confirms its event (BRL-04).",
  data: z.object({ invoiceId: id, quoteId: id.optional(), deposit: z.boolean(), total: money }),
});

export const paymentSucceeded = defineEvent({
  type: "payment.succeeded",
  version: 1,
  source: "money",
  description: "Money arrived for an invoice or an order.",
  data: z.object({
    paymentId: id,
    invoiceId: id.optional(),
    orderId: id.optional(),
    amount: money,
    provider: z.enum(["stripe", "sslcommerz", "bkash", "nagad", "cash", "bank"]),
  }),
});

export const paymentRefunded = defineEvent({
  type: "payment.refunded",
  version: 1,
  source: "money",
  description: "The agency gave a client back all or part of a payment (FR-10.7).",
  data: z.object({
    refundId: id,
    paymentId: id,
    invoiceId: id,
    amount: money,
    method: z.string(),
    reason: z.string(),
  }),
});

export const paymentSubscriptionPaid = defineEvent({
  type: "payment.subscription-paid",
  version: 1,
  source: "money",
  description: "An agency paid for its Rally plan.",
  data: z.object({ tenantId: id, plan: z.string(), periodEnd: z.iso.date() }),
});

export const messageDelivered = defineEvent({
  type: "message.delivered",
  version: 1,
  source: "comms",
  description: "An email, WhatsApp message or push was delivered.",
  data: z.object({ messageId: id, channel: z.enum(["email", "whatsapp", "push", "sms"]) }),
});

export const EVENTS = [
  tenantCreated,
  tenantTrialEnding,
  tenantStatusChanged,
  tenantPlanChanged,
  tenantSuspended,
  userInvited,
  memberRolesChanged,
  sessionRevoked,
  leadCreated,
  leadAssigned,
  leadConverted,
  quoteDrafted,
  quoteSent,
  quoteAccepted,
  quoteAcceptedV2,
  quoteChangesRequested,
  bookingCreated,
  bookingLinkReset,
  eventCreated,
  agendaUpdated,
  approvalRequested,
  ticketIssued,
  checkinCreated,
  runUpdated,
  incidentCreated,
  invoiceIssued,
  paymentSucceeded,
  paymentRefunded,
  invoicePaid,
  expenseRecorded,
  billPaid,
  paymentSubscriptionPaid,
  messageDelivered,
] as const;
