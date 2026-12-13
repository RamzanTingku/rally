import { expenseRecorded } from "@rally/contracts";
import { publish } from "@rally/service-kit";
import { withTransaction, type DbPool } from "@rally/service-kit/db";

/**
 * Saves an expense (FR-11.1) and, in the same transaction, tells the events service the event's new total
 * in that currency, so it can warn at 80% and 100% of the budget (FR-11.3).
 */
export async function recordExpense(
  pool: DbPool,
  e: {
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
  },
): Promise<void> {
  await withTransaction(pool, async (tx) => {
    await tx.query(
      `INSERT INTO expenses (id, tenant_id, event_id, description, paid_to, amount_minor, currency, method, paid_on, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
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
  });
}
