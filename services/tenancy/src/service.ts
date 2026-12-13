import { defineService } from "@rally/service-kit";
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
  routes: (v1, { pool }) => {
    tenantRoutes(v1, { pool });
    brandingRoutes(v1, { pool });
  },
});
