import type { QueueDefinition } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { formatMoney } from "@rally/shared";
import type { Mailer } from "./mail.js";

/**
 * Quote validity (FR-4.8, BRL-03): two days before a sent quote's last valid day the client gets a
 * reminder; the day after it, the quote expires and can't be accepted. The enquiry's stage stays.
 * Times are in Dhaka (UTC+6, no daylight saving): the reminder at 10:00, expiry at midnight.
 */
export type ValidityJob = { kind: "remind" | "expire"; quoteId: string; tenantId: string };

const DHAKA_OFFSET_H = 6;
const at = (day: string, hourLocal: number, addDays = 0) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + (addDays * 24 + hourLocal - DHAKA_OFFSET_H) * 3_600_000);

/** When to remind (skipped if already past) and when to expire, for a quote valid until `validUntil`. */
export function validityRuns(validUntil: string, now: Date): { remindAt: Date | null; expireAt: Date } {
  const remindAt = at(validUntil, 10, -2);
  return { remindAt: remindAt > now ? remindAt : null, expireAt: at(validUntil, 0, 1) };
}

/** The pool, mailer and link base the queue uses; set when the routes are registered. */
export const validityRuntime: { pool?: DbPool; mailer?: Mailer; portalUrl?: string } = {};

/** Runs one job. Safe to run twice: it only acts on a quote that is still out and due. */
export async function runValidity(
  deps: { pool: DbPool; mailer: Mailer; portalUrl: string },
  job: ValidityJob,
  now = new Date(),
): Promise<"reminded" | "expired" | "skipped"> {
  const today = new Date(now.getTime() + DHAKA_OFFSET_H * 3_600_000).toISOString().slice(0, 10);
  if (job.kind === "expire") {
    const { rowCount } = await deps.pool.query(
      `UPDATE quotes SET status = 'expired', updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND status = 'sent' AND valid_until < $3`,
      [job.tenantId, job.quoteId, today],
    );
    return rowCount === 1 ? "expired" : "skipped";
  }
  const { rows } = await deps.pool.query<{
    number: number;
    title: string;
    client_email: string | null;
    valid_until: string;
    total_minor: string;
    currency: string;
    share_token: string | null;
  }>(
    `UPDATE quotes SET reminded_at = now()
     WHERE tenant_id = $1 AND id = $2 AND status = 'sent' AND reminded_at IS NULL AND valid_until >= $3
       AND client_email IS NOT NULL
     RETURNING number, title, client_email, valid_until, total_minor, currency, share_token`,
    [job.tenantId, job.quoteId, today],
  );
  const q = rows[0];
  if (!q || !q.client_email || !q.share_token) return "skipped";
  const number = `Q-${String(q.number).padStart(4, "0")}`;
  await deps.mailer({
    to: q.client_email,
    subject: `Reminder: quote ${number} is valid until ${q.valid_until}`,
    text:
      `Your quote ${number} for ${q.title} (${formatMoney(Number(q.total_minor), q.currency.trim())}) ` +
      `is valid until ${q.valid_until}. After that the price may change.\n` +
      `Open it here: ${deps.portalUrl}/q/${q.share_token}`,
  });
  return "reminded";
}

export const validityQueue: QueueDefinition<ValidityJob> = {
  name: "quote-validity",
  attempts: 5,
  handle: async (data) => {
    const { pool, mailer, portalUrl } = validityRuntime;
    if (!pool || !mailer || !portalUrl) throw new Error("sales validity jobs started before the routes");
    await runValidity({ pool, mailer, portalUrl }, data);
  },
};
