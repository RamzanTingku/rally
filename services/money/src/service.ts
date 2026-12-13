import { defineService } from "@rally/service-kit";
import { invoiceRoutes } from "./invoice-routes.js";
import { scheduleOnAcceptance } from "./schedule.js";

/**
 * Payment providers, invoices, orders, payments, refunds, ledger, expenses and profit (FR-10, FR-11).
 * Owns the Postgres schema `rally_money`, reached as role `rally_money`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "money",
  port: 4107,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // Every route sits under /v1 behind the gateway's context token.
  routes: (v1, { pool }) => {
    invoiceRoutes(v1, { pool });
  },
  // An accepted quote gets its deposit and instalment invoices (FR-4.7).
  handlers: [scheduleOnAcceptance],
});
