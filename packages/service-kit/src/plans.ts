import { AppError } from "./errors.js";
import { planLimit, type PlanLimit } from "@rally/shared";
import type { Queryable } from "./db/index.js";

/**
 * Each service keeps its own copy of every agency's plan in a `tenant_plans` table in its schema (FR-1.2),
 * filled from tenant.created and tenant.plan-changed, so it can check its own limits without calling tenancy.
 */
export async function rememberPlan(db: Queryable, tenantId: string, plan: string): Promise<void> {
  await db.query(
    `INSERT INTO tenant_plans (tenant_id, plan) VALUES ($1, $2)
     ON CONFLICT (tenant_id) DO UPDATE SET plan = EXCLUDED.plan, updated_at = now()`,
    [tenantId, plan],
  );
}

/** The agency's plan as this service knows it; agencies from before plans were tracked count as Pro. */
export async function planOf(db: Queryable, tenantId: string): Promise<string> {
  const { rows } = await db.query<{ plan: string }>("SELECT plan FROM tenant_plans WHERE tenant_id = $1", [tenantId]);
  return rows[0]?.plan ?? "pro";
}

/**
 * Refuses with 402 `plan-limit` when adding one more would pass the plan's limit. `used` is the count now.
 * Existing data is never touched; only the new item is refused.
 */
export async function checkPlanLimit(
  db: Queryable,
  tenantId: string,
  limit: PlanLimit,
  used: number,
  message: (max: number, plan: string) => string,
): Promise<void> {
  const plan = await planOf(db, tenantId);
  const max = planLimit(plan, limit);
  if (max !== null && used >= max) throw new AppError("plan-limit", message(max, plan));
}
