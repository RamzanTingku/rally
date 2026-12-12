import { defineService } from "@rally/service-kit";

/**
 * Events, agenda, tasks, documents, approvals, guests, tickets and vendors (FR-6, FR-7).
 * Owns the Postgres schema `rally_events`, reached as role `rally_events`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "events",
  port: 4105,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // Routes arrive with their feature tickets; every one sits under /v1 behind the gateway's context token.
  routes: () => {},
});
