/**
 * Rally's plans and their limits (BRD §5.4, FR-1.2). null means no limit. A new agency is on a Pro trial.
 * The same numbers drive the API's 402 `plan-limit` answers and the admin's upgrade prompts.
 */
export const PLANS = {
  starter: { users: 3, activeEvents: 5, leadsPerMonth: 300 },
  pro: { users: 10, activeEvents: 25, leadsPerMonth: 2_000 },
  business: { users: 30, activeEvents: null, leadsPerMonth: 10_000 },
} as const satisfies Record<string, Record<string, number | null>>;

export type PlanName = keyof typeof PLANS;
export type PlanLimit = keyof (typeof PLANS)["pro"];

/** The limit for a plan; an unknown plan name is treated as Pro (the trial plan), never as unlimited. */
export function planLimit(plan: string, limit: PlanLimit): number | null {
  const p = (PLANS as Record<string, (typeof PLANS)[PlanName]>)[plan] ?? PLANS.pro;
  return p[limit];
}
