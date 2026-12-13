import { invoicePaid, quoteAcceptedV2 } from "@rally/contracts";
import { on } from "@rally/service-kit";
import { eventStore, typeFrom } from "./db/events.js";

/** FR-4.7: the accepted quote becomes an event in Planning, with the quote's total and its cost as the budget. */
export const createFromQuote = on(quoteAcceptedV2, async (event, db) => {
  if (!event.tenantId) return;
  const d = event.data;
  const name = d.title ?? `Q-${String(d.number).padStart(4, "0")}`;
  await eventStore(db).create(event.tenantId, {
    name,
    type: typeFrom(name),
    startDate: d.eventDate ?? null,
    endDate: d.eventDate ?? null,
    venue: null,
    clientName: d.clientName ?? d.acceptedName,
    clientPhone: d.clientPhone ?? null,
    clientEmail: d.clientEmail ?? null,
    guests: d.guests ?? 0,
    notes: null,
    quoteId: d.quoteId,
    ...(d.leadId ? { leadId: d.leadId } : {}),
    currency: d.total.currency,
    revenueMinor: d.total.amountMinor,
    budgetMinor: d.costMinor ?? 0,
  });
});

/** BRL-04: the deposit is paid, so the event is Confirmed. */
export const confirmOnDeposit = on(invoicePaid, async (event, db) => {
  if (!event.tenantId || !event.data.deposit || !event.data.quoteId) return;
  await db.query(
    `UPDATE events SET status = 'confirmed', version = version + 1, updated_at = now()
     WHERE tenant_id = $1 AND quote_id = $2 AND status = 'planning'`,
    [event.tenantId, event.data.quoteId],
  );
});
