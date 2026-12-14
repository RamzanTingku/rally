import { defineService, type QueueDefinition } from "@rally/service-kit";
import { trialQueue, trialRuntime } from "./trial.js";
import { brandingRoutes } from "./branding.js";
import { tenantRoutes } from "./routes.js";

/**
 * Agencies, plans, subscriptions, branding, domains, flags and the platform console API (FR-1).
 * Owns the Postgres schema `rally_tenancy`, reached as role `rally_tenancy`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "tenancy",
  port: 4102,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // Every route sits under /v1 behind the gateway's context token.
  // Trial reminders and the end of the trial (FR-1.4).
  queues: [trialQueue as QueueDefinition<never>],
  routes: (v1, { pool }) => {
    Object.assign(trialRuntime, { pool, server: v1 });
    tenantRoutes(v1, { pool });
    brandingRoutes(v1, { pool });
  },
});
