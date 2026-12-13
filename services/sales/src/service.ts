import { defineService } from "@rally/service-kit";
import { catalogRoutes } from "./catalog-routes.js";
import { quoteRoutes } from "./quote-routes.js";
import { mailerFromEnv, type Mailer } from "./mail.js";

/**
 * Clients, catalogue, quotes, storefront offers and bookings, and the booking page (FR-4, FR-5, FR-15).
 * Owns the Postgres schema `rally_sales`, reached as role `rally_sales`; no other service reads it (ADR-017).
 */
export const salesService = (opts: { mailer?: Mailer } = {}) =>
  defineService({
    name: "sales",
    port: 4104,
    database: true,
    migrations: new URL("../drizzle", import.meta.url),
    // Every route sits under /v1 behind the gateway's context token.
    routes: (v1, { pool, env, logger }) => {
      catalogRoutes(v1, { pool });
      quoteRoutes(v1, {
        pool,
        mailer: opts.mailer ?? mailerFromEnv(env, logger),
        portalUrl: (env.PORTAL_URL ?? "http://localhost:3001").replace(/\/+$/, ""),
      });
    },
  });

export const service = salesService();
