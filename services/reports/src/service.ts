import { defineService } from "@rally/service-kit";
import { auditHandlers, auditRoutes } from "./audit.js";

/**
 * Dashboards, reports, search and the audit log, from read models built from events (FR-14).
 * Owns the Postgres schema `rally_reports`, reached as role `rally_reports`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "reports",
  port: 4110,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // Every route sits under /v1 behind the gateway's context token.
  routes: (v1, { pool }) => {
    auditRoutes(v1, { pool });
  },
  // The audit log records every event on the bus (FR-14.4).
  handlers: auditHandlers,
});
