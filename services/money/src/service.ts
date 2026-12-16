import { expenseOnBillPaid } from "./bills.js";
import { ledgerRoutes } from "./ledger.js";
import { reimbursementRoutes } from "./reimbursements.js";
import { aiFromEnv, defineService, type Ai, type QueueDefinition } from "@rally/service-kit";
import { receiptRoutes } from "./receipt.js";
import { claimRoutes } from "./claims.js";
import { expenseRoutes } from "./expenses.js";
import { mailerFromEnv, type Mailer } from "./mail.js";
import { overdueQueue, overdueRuntime } from "./overdue.js";
import { invoiceRoutes } from "./invoice-routes.js";
import { onlineRoutes } from "./online.js";
import { sslcommerz, sslcommerzFromEnv, type SslcommerzClient } from "./sslcommerz.js";
import { scheduleOnAcceptance } from "./schedule.js";

/**
 * Payment providers, invoices, orders, payments, refunds, ledger, expenses and profit (FR-10, FR-11).
 * Owns the Postgres schema `rally_money`, reached as role `rally_money`; no other service reads it (ADR-017).
 */
export const moneyService = (opts: { mailer?: Mailer; ai?: Ai | null; gateway?: SslcommerzClient | null } = {}) =>
  defineService({
    name: "money",
    port: 4107,
    database: true,
    migrations: new URL("../drizzle", import.meta.url),
    // Every route sits under /v1 behind the gateway's context token.
    // Overdue invoice reminders (FR-10.10).
    queues: [overdueQueue as QueueDefinition<never>],
    routes: (v1, { pool, env, logger }) => {
      Object.assign(overdueRuntime, { pool, mailer: opts.mailer ?? mailerFromEnv(env, logger), server: v1 });
      invoiceRoutes(v1, { pool });
      claimRoutes(v1, { pool });
      expenseRoutes(v1, { pool });
      receiptRoutes(v1, { ai: opts.ai !== undefined ? opts.ai : aiFromEnv(env, logger) });
      ledgerRoutes(v1, { pool });
      reimbursementRoutes(v1, { pool });
      const cfg = sslcommerzFromEnv(env);
      onlineRoutes(v1, {
        pool,
        gateway: opts.gateway !== undefined ? opts.gateway : cfg ? sslcommerz(cfg) : null,
        apiUrl: (env.API_PUBLIC_URL ?? "http://localhost:4000").replace(/\/+$/, ""),
        portalUrl: (env.PORTAL_URL ?? "http://localhost:3001").replace(/\/+$/, ""),
      });
    },
    // An accepted quote gets its deposit and instalment invoices (FR-4.7).
    handlers: [scheduleOnAcceptance, expenseOnBillPaid],
  });

export const service = moneyService();
