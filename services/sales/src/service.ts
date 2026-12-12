import { defineService } from "@rally/service-kit";

/**
 * Clients, catalogue, quotes, storefront offers and bookings, and the booking page (FR-4, FR-5, FR-15).
 * Owns the Postgres schema `rally_sales`, reached as role `rally_sales`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "sales",
  port: 4104,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // Routes arrive with their feature tickets; every one sits under /v1 behind the gateway's context token.
  routes: () => {},
});
