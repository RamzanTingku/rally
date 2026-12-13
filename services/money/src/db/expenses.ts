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
  /** FR-11.2: approved unless it is over the recorder's limit */
  status?: "approved" | "submitted";
  /** Paid with the recorder's own money (FR-11.4) */
  paidPersonally?: boolean;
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
         recorded_by, bill_payment_id, status, paid_personally)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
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
      e.status ?? "approved",
      e.paidPersonally ?? false,
    ],
  );
  if ((e.status ?? "approved") === "approved")
    await publishSpent(tx, e.tenantId, e.eventId, e.currency, e.id, e.recordedBy);
}

/** Tells the events service the event's approved spending in a currency, for its budget warnings (FR-11.3). */
async function publishSpent(
  tx: Queryable,
  tenantId: string,
  eventId: string,
  currency: string,
  expenseId: string,
  actorId: string,
) {
  const { rows } = await tx.query<{ total: string }>(
    `SELECT COALESCE(sum(amount_minor), 0) AS total FROM expenses
     WHERE tenant_id = $1 AND event_id = $2 AND currency = $3 AND status = 'approved'`,
    [tenantId, eventId, currency],
  );
  await publish(
    tx,
    expenseRecorded,
    { expenseId, eventId, spent: { amountMinor: Number(rows[0]!.total), currency } },
    { tenantId, actorId },
  );
}

/** Approves a submitted expense (FR-11.2); its amount then counts against the budget. False if it isn't waiting. */
export async function approveExpense(pool: DbPool, tenantId: string, id: string, reviewer: string): Promise<boolean> {
  return withTransaction(pool, async (tx) => {
    const { rows } = await tx.query<{ event_id: string; currency: string }>(
      `UPDATE expenses SET status = 'approved', reviewed_by = $3, reviewed_at = now(), review_comment = NULL
       WHERE tenant_id = $1 AND id = $2 AND status = 'submitted' RETURNING event_id, currency`,
      [tenantId, id, reviewer],
    );
    if (!rows[0]) return false;
    await publishSpent(tx, tenantId, rows[0].event_id, rows[0].currency.trim(), id, reviewer);
    return true;
  });
}

/** The recorder fixes a rejected or waiting expense and sends it again (FR-11.2). False if it can't be changed. */
export async function resubmitExpense(
  pool: DbPool,
  e: Omit<NewExpense, "billPaymentId"> & { status: "approved" | "submitted" },
): Promise<boolean> {
  return withTransaction(pool, async (tx) => {
    const r = await tx.query(
      `UPDATE expenses SET description = $4, paid_to = $5, amount_minor = $6, method = $7, paid_on = $8, status = $9,
         paid_personally = $10, reviewed_by = NULL, reviewed_at = NULL, review_comment = NULL
       WHERE tenant_id = $1 AND id = $2 AND recorded_by = $3 AND status IN ('submitted', 'rejected')
         AND bill_payment_id IS NULL`,
      [
        e.tenantId,
        e.id,
        e.recordedBy,
        e.description,
        e.paidTo,
        e.amountMinor,
        e.method,
        e.paidOn,
        e.status,
        e.paidPersonally ?? false,
      ],
    );
    if (!r.rowCount) return false;
    if (e.status === "approved") await publishSpent(tx, e.tenantId, e.eventId, e.currency, e.id, e.recordedBy);
    return true;
  });
}
