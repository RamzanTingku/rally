import { ulid } from "ulid";
import { expenseRecorded, invoicePaid, quoteAcceptedV2, tenantCreated, tenantPlanChanged } from "@rally/contracts";
import { on, rememberPlan } from "@rally/service-kit";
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
    vatMinor: d.vatMinor ?? 0,
    budgetMinor: d.costMinor ?? 0,
  });
});

/** Spending passes these percents of the budget: each warns once per event (FR-11.3). */
export const BUDGET_THRESHOLDS = [80, 100] as const;

/** FR-11.3: an expense took the event to 80% or 100% of its budget; each threshold is recorded once, ever. */
export const alertOnSpend = on(expenseRecorded, async (event, db) => {
  if (!event.tenantId) return;
  const { eventId, spent } = event.data;
  const { rows } = await db.query<{ budget_minor: string; currency: string }>(
    "SELECT budget_minor, currency FROM events WHERE tenant_id = $1 AND id = $2",
    [event.tenantId, eventId],
  );
  const budget = Number(rows[0]?.budget_minor ?? 0);
  if (!rows[0] || budget <= 0 || rows[0].currency.trim() !== spent.currency) return;
  for (const threshold of BUDGET_THRESHOLDS) {
    if (spent.amountMinor * 100 < budget * threshold) continue;
    await db.query(
      `INSERT INTO budget_alerts (id, tenant_id, event_id, threshold, spent_minor, budget_minor)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (tenant_id, event_id, threshold) DO NOTHING`,
      [ulid(), event.tenantId, eventId, threshold, spent.amountMinor, budget],
    );
  }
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

/** The agency's plan, for the active-events limit (FR-1.2). */
export const planOnCreate = on(tenantCreated, async (event, db) =>
  rememberPlan(db, event.data.tenantId, event.data.plan),
);
export const planOnChange = on(tenantPlanChanged, async (event, db) =>
  rememberPlan(db, event.data.tenantId, event.data.to),
);
