import type { FastifyInstance } from "fastify";
import type { QueueDefinition } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { announceTrialEnding, endTrial, trialState } from "./db/trial.js";

/**
 * FR-1.4: reminders 7, 3 and 1 days before the free trial ends (10:00 Dhaka), then read-only at the end
 * if the agency is still trialing. Identity emails the owners from tenant.trial-ending and makes their
 * next access token read-only from tenant.status-changed; the gateway then refuses changes.
 */
export const TRIAL_STEPS = [7, 3, 1, 0];
export type TrialJob = { tenantId: string; step: number };

const DAY = 86_400_000;
/** When a step runs: the reminders at 10:00 Dhaka (04:00 UTC) that many days before; the last at the trial's end. */
export function trialStepAt(trialEndsAt: Date, step: number): Date {
  const days = TRIAL_STEPS[step]!;
  if (days === 0) return trialEndsAt;
  const day = new Date(trialEndsAt.getTime() - days * DAY);
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 4));
}

/** What the queue needs; set when the routes are registered (queue handlers get no route context). */
export const trialRuntime: { pool?: DbPool; server?: FastifyInstance } = {};

/** Plans the next step from `step` that is still ahead; without a job queue (tests, no Redis) it does nothing. */
export async function planTrial(db: DbPool, tenantId: string, trialEndsAt: Date, step = 0, now = Date.now()) {
  const jobs = trialRuntime.server?.jobs;
  if (!jobs) return;
  let s = step;
  // An agency that signs up with less than 7 days left (a shortened trial) skips reminders already past.
  while (s < TRIAL_STEPS.length - 1 && trialStepAt(trialEndsAt, s).getTime() < now) s++;
  await jobs.schedule(db, "trial", `trial-${tenantId}`, { tenantId, step: s }, trialStepAt(trialEndsAt, s), {
    tenantId,
  });
}

/** Runs one step: a reminder, or the end of the trial. Stops once the agency has paid or left the trial. */
export async function runTrial(pool: DbPool, job: TrialJob) {
  const t = await trialState(pool, job.tenantId);
  if (!t || t.status !== "trialing" || !t.trial_ends_at) return "stopped" as const;
  const days = TRIAL_STEPS[job.step]!;
  if (days > 0) {
    await announceTrialEnding(pool, job.tenantId, days, t.trial_ends_at);
    await planTrial(pool, job.tenantId, t.trial_ends_at, job.step + 1);
    return "reminded" as const;
  }
  await endTrial(pool, job.tenantId);
  return "read-only" as const;
}

export const trialQueue: QueueDefinition<TrialJob> = {
  name: "trial",
  attempts: 5,
  handle: async (data) => {
    if (!trialRuntime.pool) throw new Error("tenancy trial jobs started before the routes");
    await runTrial(trialRuntime.pool, data);
  },
};
