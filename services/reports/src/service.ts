import { aiFromEnv, defineService, type Ai } from "@rally/service-kit";
import { askRoutes } from "./ask.js";
import { auditHandlers, auditRoutes } from "./audit.js";

/**
 * Dashboards, reports, search and the audit log, from read models built from events (FR-14).
 * Owns the Postgres schema `rally_reports`, reached as role `rally_reports`; no other service reads it (ADR-017).
 */
export const reportsService = (opts: { ai?: Ai | null } = {}) =>
  defineService({
    name: "reports",
    port: 4110,
    database: true,
    migrations: new URL("../drizzle", import.meta.url),
    // Every route sits under /v1 behind the gateway's context token.
    routes: (v1, { pool, env, logger }) => {
      auditRoutes(v1, { pool });
      askRoutes(v1, { ai: opts.ai !== undefined ? opts.ai : aiFromEnv(env, logger) });
    },
    // The audit log records every event on the bus (FR-14.4).
    handlers: auditHandlers,
  });

export const service = reportsService();
