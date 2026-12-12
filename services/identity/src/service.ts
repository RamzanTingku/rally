import { defineService } from "@rally/service-kit";

/**
 * Users, sign-in, two-step email codes, sessions, team, roles and permissions (FR-2).
 * Owns the Postgres schema `rally_identity`, reached as role `rally_identity`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "identity",
  port: 4101,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // Routes arrive with their feature tickets; every one sits under /v1 behind the gateway's context token.
  routes: () => {},
});
