import { defineService } from "@rally/service-kit";

/**
 * Forms, submissions, the inbox, and the WhatsApp and Facebook channels (FR-3).
 * Owns the Postgres schema `rally_leads`, reached as role `rally_leads`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "leads",
  port: 4103,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // Routes arrive with their feature tickets; every one sits under /v1 behind the gateway's context token.
  routes: () => {},
});
