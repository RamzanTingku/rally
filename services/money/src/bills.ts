import { ulid } from "ulid";
import { billPaid } from "@rally/contracts";
import { on } from "@rally/service-kit";
import { insertExpense } from "./db/expenses.js";

/** FR-7.5: a vendor bill payment is the event's expense too, so the profit and loss match the bills. */
export const expenseOnBillPaid = on(billPaid, async (event, db) => {
  if (!event.tenantId) return;
  const d = event.data;
  await insertExpense(db, {
    id: ulid(),
    tenantId: event.tenantId,
    eventId: d.eventId,
    description: d.description,
    paidTo: d.vendorName.slice(0, 160),
    amountMinor: d.amount.amountMinor,
    currency: d.amount.currency,
    method: d.method,
    paidOn: d.paidOn,
    recordedBy: d.paidBy,
    billPaymentId: d.paymentId,
  });
});
