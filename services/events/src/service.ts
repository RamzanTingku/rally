import { documentRoutes } from "./documents.js";
import { defineService, fileStorageFromEnv } from "@rally/service-kit";
import { eventRoutes } from "./event-routes.js";
import { taskRoutes } from "./tasks.js";
import { vendorRoutes } from "./vendors.js";
import { guestRoutes } from "./guests.js";
import { billRoutes } from "./bills.js";
import { agendaRoutes } from "./agenda.js";
import { ticketRoutes } from "./tickets.js";
import { templateRoutes } from "./templates.js";
import { alertOnSpend, confirmOnDeposit, createFromQuote, planOnChange, planOnCreate } from "./handlers.js";

/**
 * Events, agenda, tasks, documents, approvals, guests, tickets and vendors (FR-6, FR-7).
 * Owns the Postgres schema `rally_events`, reached as role `rally_events`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "events",
  port: 4105,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // Every route sits under /v1 behind the gateway's context token.
  routes: (v1, { pool, env }) => {
    eventRoutes(v1, { pool });
    taskRoutes(v1, { pool });
    vendorRoutes(v1, { pool });
    guestRoutes(v1, { pool });
    billRoutes(v1, { pool });
    agendaRoutes(v1, { pool });
    ticketRoutes(v1, { pool });
    templateRoutes(v1, { pool });
    documentRoutes(v1, { pool, files: fileStorageFromEnv(env) });
  },
  handlers: [createFromQuote, confirmOnDeposit, alertOnSpend, planOnCreate, planOnChange],
});
