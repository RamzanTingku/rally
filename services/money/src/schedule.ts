import { quoteAcceptedV2 } from "@rally/contracts";
import { on, publish } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { paymentSchedule } from "@rally/shared";
import { invoiceIssued } from "@rally/contracts";
import { dhakaToday, invoiceStore } from "./db/invoices.js";
import { planOverdue } from "./overdue.js";

/** The default schedule (BRL-04): 30% on acceptance, 50% two weeks before the event, 20% after it. */
const SCHEDULE = [
  { pct: 30, label: "Deposit (30%)", kind: "deposit" as const },
  { pct: 50, label: "Second payment (50%)", kind: "instalment" as const },
  { pct: 20, label: "Final payment (20%)", kind: "instalment" as const },
];
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * FR-4.7: an accepted quote gets its invoices. The deposit is issued at once (due in 3 days); the other two wait
 * as drafts with their due dates. Amounts are the quote's total, VAT included, split by largest remainder.
 * Runs once per quote.
 */
export const scheduleOnAcceptance = on(quoteAcceptedV2, async (event, db) => {
  const tenantId = event.tenantId;
  if (!tenantId) return;
  const d = event.data;
  const seen = await db.query("SELECT 1 FROM invoices WHERE tenant_id = $1 AND quote_id = $2 LIMIT 1", [
    tenantId,
    d.quoteId,
  ]);
  if (seen.rowCount) return;
  const today = dhakaToday();
  const eventDay = d.eventDate && d.eventDate > today ? d.eventDate : null;
  const due = [
    addDays(today, 3),
    eventDay ? (addDays(eventDay, -14) > today ? addDays(eventDay, -14) : addDays(today, 7)) : addDays(today, 30),
    eventDay ? addDays(eventDay, 7) : addDays(today, 60),
  ];
  const amounts = paymentSchedule(
    d.total.amountMinor,
    SCHEDULE.map((s) => s.pct),
  );
  const store = invoiceStore(db as unknown as DbPool);
  const ref = `Q-${String(d.number).padStart(4, "0")}${d.revision > 1 ? ` v${d.revision}` : ""}`;
  for (const [i, s] of SCHEDULE.entries()) {
    const id = await store.create(
      tenantId,
      d.quoteId, // made by the system on the quote's behalf
      {
        clientName: d.clientName ?? d.acceptedName,
        clientEmail: d.clientEmail ?? null,
        clientPhone: d.clientPhone ?? null,
        title: `${s.label}: ${d.title ?? ref}`,
        dueDate: due[i]!,
        notes: `For quote ${ref}. VAT is included in the quoted total.`,
        currency: d.total.currency,
        quoteId: d.quoteId,
        kind: s.kind,
        lines: [{ description: `${s.label} of ${ref}`, qtyMilli: 1000, unitPriceMinor: amounts[i]!, vatBp: 0 }],
      },
      db,
    );
    if (s.kind === "deposit") {
      await db.query("UPDATE invoices SET status = 'sent', sent_at = now() WHERE id = $1", [id]);
      await planOverdue(db, tenantId, id, due[i]!);
      await publish(
        db,
        invoiceIssued,
        { invoiceId: id, total: { amountMinor: amounts[i]!, currency: d.total.currency }, dueOn: due[i]! },
        { tenantId },
      );
    }
  }
});
