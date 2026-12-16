import { aiFromEnv, defineService, type Ai, type QueueDefinition } from "@rally/service-kit";
import { catalogRoutes } from "./catalog-routes.js";
import { quoteRoutes } from "./quote-routes.js";
import { aiDraftRoutes } from "./ai-draft.js";
import { marginRoutes } from "./margin.js";
import { mailerFromEnv, type Mailer } from "./mail.js";
import { validityQueue, validityRuntime } from "./validity.js";

/**
 * Clients, catalogue, quotes, storefront offers and bookings, and the booking page (FR-4, FR-5, FR-15).
 * Owns the Postgres schema `rally_sales`, reached as role `rally_sales`; no other service reads it (ADR-017).
 */
export const salesService = (opts: { mailer?: Mailer; ai?: Ai | null } = {}) =>
  defineService({
    name: "sales",
    port: 4104,
    database: true,
    migrations: new URL("../drizzle", import.meta.url),
    // Reminders before a quote's last day, and expiry after it (FR-4.8).
    queues: [validityQueue as QueueDefinition<never>],
    // Every route sits under /v1 behind the gateway's context token.
    routes: (v1, { pool, env, logger }) => {
      const mailer = opts.mailer ?? mailerFromEnv(env, logger);
      const portalUrl = (env.PORTAL_URL ?? "http://localhost:3001").replace(/\/+$/, "");
      Object.assign(validityRuntime, { pool, mailer, portalUrl });
      catalogRoutes(v1, { pool });
      quoteRoutes(v1, { pool, mailer, portalUrl });
      marginRoutes(v1, { pool });
      aiDraftRoutes(v1, { pool, ai: opts.ai !== undefined ? opts.ai : aiFromEnv(env, logger) });
    },
  });

export const service = salesService();
