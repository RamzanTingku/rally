import { expenseRecorded } from "@rally/contracts";
import { publish } from "@rally/service-kit";
import { withTransaction, type DbPool, type Queryable } from "@rally/service-kit/db";

export interface NewExpense {
  id: string;
  tenantId: string;
  eventId: string;
  description: string;
  paidTo: string | null;
  amountMinor: number;
  currency: string;
  method: string;
  paidOn: string;
  recordedBy: string;
  billPaymentId?: string;
}

/**
 * Saves an expense (FR-11.1) and, in the same transaction, tells the events service the event's new total
 * in that currency, so it can warn at 80% and 100% of the budget (FR-11.3).
 */
export async function recordExpense(pool: DbPool, e: NewExpense): Promise<void> {
  await withTransaction(pool, (tx) => insertExpense(tx, e));
}

/** The same, inside a transaction the caller already holds (an event handler's). */
export async function insertExpense(tx: Queryable, e: NewExpense): Promise<void> {
  await tx.query(
    `INSERT INTO expenses (id, tenant_id, event_id, description, paid_to, amount_minor, currency, method, paid_on,
         recorded_by, bill_payment_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      e.id,
      e.tenantId,
      e.eventId,
      e.description,
      e.paidTo,
      e.amountMinor,
      e.currency,
      e.method,
      e.paidOn,
      e.recordedBy,
      e.billPaymentId ?? null,
    ],
  );
  const { rows } = await tx.query<{ total: string }>(
    "SELECT COALESCE(sum(amount_minor), 0) AS total FROM expenses WHERE tenant_id = $1 AND event_id = $2 AND currency = $3",
    [e.tenantId, e.eventId, e.currency],
  );
  await publish(
    tx,
    expenseRecorded,
    { expenseId: e.id, eventId: e.eventId, spent: { amountMinor: Number(rows[0]!.total), currency: e.currency } },
    { tenantId: e.tenantId },
  );
}
