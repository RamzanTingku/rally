import { defineService } from "@rally/service-kit";

/**
 * Email, WhatsApp sends, push, templates, announcements, reminders and PDFs (FR-13).
 * Owns the Postgres schema `rally_comms`, reached as role `rally_comms`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "comms",
  port: 4108,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // Routes arrive with their feature tickets; every one sits under /v1 behind the gateway's context token.
  routes: () => {},
});
