import { tenantCreated } from "@rally/contracts";
import { defineService, on } from "@rally/service-kit";
import { createDefaultForm } from "./db/store.js";
import { leadRoutes } from "./routes.js";

/**
 * Forms, submissions, the inbox, and the WhatsApp and Facebook channels (FR-3).
 * Owns the Postgres schema `rally_leads`, reached as role `rally_leads`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "leads",
  port: 4103,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // A new agency gets its enquiry form straight away, so it has something to share on day one.
  handlers: [on(tenantCreated, async (event, db) => createDefaultForm(db, event.data.tenantId))],
  // Every route sits under /v1 behind the gateway's context token.
  routes: (v1, { pool }) => leadRoutes(v1, { pool }),
});
