import nodemailer from "nodemailer";
import { undeliverable } from "@rally/service-kit";
type Logger = { info: (obj: object, msg: string) => void; warn: (msg: string) => void };

export interface Email {
  to: string;
  subject: string;
  text: string;
}
export type Mailer = (email: Email) => Promise<void>;

/**
 * Sends identity's own emails (verify address, reset password). SMTP_URL points at Mailpit locally
 * (smtp://127.0.0.1:1025) and at Brevo's SMTP relay in production. Without it, emails are not sent
 * and only the fact is logged (never the link, which works like a password).
 */
export function mailerFromEnv(env: NodeJS.ProcessEnv, logger: Logger): Mailer {
  const from = env.MAIL_FROM ?? "Rally <no-reply@rally.local>";
  if (!env.SMTP_URL) {
    logger.warn("SMTP_URL is not set; sign-in emails are not sent");
    return async (e) => {
      logger.info({ subject: e.subject }, "email not sent (no SMTP_URL)");
    };
  }
  const transport = nodemailer.createTransport(env.SMTP_URL);
  return async (e) => {
    if (undeliverable(e.to)) return;
    await transport.sendMail({ from, to: e.to, subject: e.subject, text: e.text });
  };
}

/** Collects emails instead of sending them, for tests. */
export function memoryMailer(): Mailer & { sent: Email[] } {
  const sent: Email[] = [];
  const m = (async (e: Email) => {
    sent.push(e);
  }) as Mailer & { sent: Email[] };
  m.sent = sent;
  return m;
}
