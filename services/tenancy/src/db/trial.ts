import { tenantStatusChanged, tenantTrialEnding } from "@rally/contracts";
import { publish } from "@rally/service-kit";
import { withTransaction, type DbPool } from "@rally/service-kit/db";

/** The agency's status and trial end, for the trial job (FR-1.4). */
export async function trialState(pool: DbPool, tenantId: string) {
  const { rows } = await pool.query<{ status: string; trial_ends_at: Date | null }>(
    "SELECT status, trial_ends_at FROM tenants WHERE id = $1",
    [tenantId],
  );
  return rows[0];
}

/** Publishes tenant.trial-ending; identity emails the owners. */
export async function announceTrialEnding(pool: DbPool, tenantId: string, daysLeft: number, trialEndsAt: Date) {
  await withTransaction(pool, (tx) =>
    publish(tx, tenantTrialEnding, { tenantId, daysLeft, trialEndsAt: trialEndsAt.toISOString() }, { tenantId }),
  );
}

/** A trial that ended unpaid makes the agency read-only, with its event, in one transaction. */
export async function endTrial(pool: DbPool, tenantId: string): Promise<boolean> {
  return withTransaction(pool, async (tx) => {
    const r = await tx.query("UPDATE tenants SET status = 'read_only' WHERE id = $1 AND status = 'trialing'", [
      tenantId,
    ]);
    if (!r.rowCount) return false;
    await publish(
      tx,
      tenantStatusChanged,
      { tenantId, from: "trialing", to: "read_only", reason: "trial-ended" },
      { tenantId },
    );
    return true;
  });
}
