import type { Queryable } from "@rally/service-kit/db";

/** Keeps identity's copy of an agency's status, from tenancy's events (FR-1.4). */
export async function rememberStatus(db: Queryable, tenantId: string, status: string): Promise<void> {
  await db.query(
    `INSERT INTO tenant_plans (tenant_id, plan, status) VALUES ($1, 'pro', $2)
     ON CONFLICT (tenant_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now()`,
    [tenantId, status],
  );
}

/** The emails and names of an agency's active owners, for account notices such as the trial reminder. */
export async function ownerContacts(db: Queryable, tenantId: string): Promise<{ email: string; name: string }[]> {
  const { rows } = await db.query<{ email: string; name: string }>(
    `SELECT u.email, u.name FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.tenant_id = $1 AND m.role = 'owner' AND m.suspended_at IS NULL`,
    [tenantId],
  );
  return rows;
}

/** An active (not suspended) member's email and name, for mail about their work; undefined if they left. */
export async function memberContact(
  db: Queryable,
  tenantId: string,
  userId: string,
): Promise<{ email: string; name: string } | undefined> {
  const { rows } = await db.query<{ email: string; name: string }>(
    `SELECT u.email, u.name FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.suspended_at IS NULL`,
    [tenantId, userId],
  );
  return rows[0];
}
