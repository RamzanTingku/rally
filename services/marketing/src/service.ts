import { defineService } from "@rally/service-kit";

/**
 * Meta Pixel, Conversions API, ad insights, Lead Ads and Page posts (FR-12).
 * Owns the Postgres schema `rally_marketing`, reached as role `rally_marketing`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "marketing",
  port: 4109,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // Routes arrive with their feature tickets; every one sits under /v1 behind the gateway's context token.
  routes: () => {},
});
