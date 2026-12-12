import { defineService } from "@rally/service-kit";

/**
 * Venues, maps, routes, shuttles, live operations, check-in and incidents (FR-8, FR-9).
 * Owns the Postgres schema `rally_logistics`, reached as role `rally_logistics`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "logistics",
  port: 4106,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // Routes arrive with their feature tickets; every one sits under /v1 behind the gateway's context token.
  routes: () => {},
});
