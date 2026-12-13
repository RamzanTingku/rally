import type { FastifyInstance } from "fastify";
import type { QueueDefinition } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { formatMoney } from "@rally/shared";
import { invoiceNumber } from "./db/invoices.js";
import type { Mailer } from "./mail.js";

/** FR-10.10: reminders 1, 3 and 7 days after the due date, at 10:00 Dhaka. They stop once paid or voided. */
export const OVERDUE_DAYS = [1, 3, 7];
export type OverdueJob = { invoiceId: string; tenantId: string; step: number };

export const overdueAt = (dueDate: string, step: number) =>
  new Date(Date.parse(`${dueDate}T00:00:00Z`) + (OVERDUE_DAYS[step]! * 24 + 10 - 6) * 3_600_000);

/** What the queue needs; set when the routes are registered (queue handlers get no route context). */
export const overdueRuntime: { pool?: DbPool; mailer?: Mailer; server?: FastifyInstance } = {};

/** Plans the first reminder for an invoice that was just issued. Without a job queue (tests, no Redis) it does nothing. */
export async function planOverdue(db: Pick<DbPool, "query">, tenantId: string, invoiceId: string, dueDate: string) {
  const jobs = overdueRuntime.server?.jobs;
  if (!jobs) return;
  await jobs.schedule(
    db as DbPool,
    "invoice-overdue",
    `invoice-overdue-${invoiceId}`,
    { invoiceId, tenantId, step: 0 },
    overdueAt(dueDate, 0),
    { tenantId },
  );
}

/** Sends one reminder if the invoice is still unpaid, and plans the next. Returns what it did. */
export async function runOverdue(deps: { pool: DbPool; mailer: Mailer }, job: OverdueJob) {
  const { rows } = await deps.pool.query<Record<string, unknown>>(
    "SELECT * FROM invoices WHERE tenant_id = $1 AND id = $2",
    [job.tenantId, job.invoiceId],
  );
  const r = rows[0];
  if (!r || (r.status !== "sent" && r.status !== "partially_paid")) return "stopped" as const;
  const due = r.due_date instanceof Date ? r.due_date : new Date(`${r.due_date as string}T00:00:00`);
  const dueDay = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
  const balance = Number(r.total_minor) - Number(r.paid_minor);
  if (r.client_email) {
    const number = invoiceNumber(r.year as number, r.seq as number);
    await deps.mailer({
      to: r.client_email as string,
      subject: `Reminder: invoice ${number} was due on ${dueDay}`,
      text:
        `${r.title as string}\nStill to pay: ${formatMoney(balance, (r.currency as string).trim())}, due ${dueDay}.\n` +
        "If you have already paid, please send the transaction ID to your planner. Thank you!",
    });
  }
  const next = job.step + 1;
  const jobs = overdueRuntime.server?.jobs;
  if (next < OVERDUE_DAYS.length && jobs) {
    await jobs.schedule(
      deps.pool,
      "invoice-overdue",
      `invoice-overdue-${job.invoiceId}`,
      { ...job, step: next },
      overdueAt(dueDay, next),
      {
        tenantId: job.tenantId,
      },
    );
  }
  return r.client_email ? ("reminded" as const) : ("no-email" as const);
}

export const overdueQueue: QueueDefinition<OverdueJob> = {
  name: "invoice-overdue",
  attempts: 5,
  handle: async (data) => {
    const { pool, mailer } = overdueRuntime;
    if (!pool || !mailer) throw new Error("money overdue jobs started before the routes");
    await runOverdue({ pool, mailer }, data);
  },
};
