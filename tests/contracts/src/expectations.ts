import {
  agendaUpdated,
  approvalRequested,
  bookingCreated,
  eventCreated,
  invoiceIssued,
  leadCreated,
  paymentSubscriptionPaid,
  paymentSucceeded,
  quoteAccepted,
  tenantCreated,
  ticketIssued,
  type EventDefinition,
} from "@rally/contracts";
import type { Expectation } from "./check.js";

const reads = (consumer: string, event: EventDefinition, fields: string[]): Expectation => ({
  consumer,
  provider: event.source,
  message: `${event.type}.v${event.version}`,
  schema: event.data,
  reads: fields,
});

/**
 * Who listens to what (TDD §2.3) and the fields each listener reads. A consumer adds or edits its
 * line when its handler starts reading a field; the provider can then never drop it unnoticed.
 */
export const EXPECTATIONS: Expectation[] = [
  reads("identity", tenantCreated, ["tenantId", "ownerEmail"]),
  reads("tenancy", paymentSubscriptionPaid, ["tenantId", "plan", "periodEnd"]),
  reads("leads", bookingCreated, ["bookingId", "offerId"]),
  reads("sales", invoiceIssued, ["invoiceId", "bookingId?", "total.amountMinor", "total.currency", "dueOn"]),
  reads("sales", paymentSucceeded, ["paymentId", "invoiceId?", "amount.amountMinor", "amount.currency", "provider"]),
  reads("sales", approvalRequested, ["approvalId", "eventId", "kind"]),
  reads("sales", agendaUpdated, ["eventId"]),
  reads("events", quoteAccepted, ["quoteId", "clientId"]),
  reads("events", bookingCreated, ["bookingId", "offerId", "departureId?", "people"]),
  reads("events", paymentSucceeded, ["paymentId", "invoiceId?", "orderId?"]),
  reads("logistics", eventCreated, ["eventId", "startsAt"]),
  reads("logistics", ticketIssued, ["ticketId", "eventId", "ticketTypeId"]),
  reads("money", quoteAccepted, ["quoteId", "clientId", "total.amountMinor", "total.currency"]),
  reads("money", bookingCreated, ["bookingId", "total.amountMinor", "total.currency", "payNow.amountMinor?"]),
  reads("money", eventCreated, ["eventId", "quoteId?", "bookingId?"]),
  reads("marketing", leadCreated, ["leadId", "channel", "utm?"]),
  reads("marketing", bookingCreated, ["bookingId", "total.amountMinor", "total.currency"]),
  reads("marketing", paymentSucceeded, ["paymentId", "amount.amountMinor", "amount.currency"]),
];
