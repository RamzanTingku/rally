import { ulid } from "ulid";
import { tenantCreated, tenantPlanChanged } from "@rally/contracts";
import { ConfigError, defineService, generateContextKeys, on, privateKeyFrom, rememberPlan } from "@rally/service-kit";
import { sessionStore } from "./db/sessions.js";
import { tokenService } from "./auth/tokens.js";
import { authRoutes } from "./routes.js";
import { accounts } from "./auth/accounts.js";
import { hibpCheck, noBreachCheck } from "./auth/passwords.js";
import { mailerFromEnv } from "./mail.js";
import { teamRoutes } from "./team.js";

/**
 * Users, sign-in, two-step email codes, sessions, team, roles and permissions (FR-2).
 * Owns the Postgres schema `rally_identity`, reached as role `rally_identity`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "identity",
  port: 4101,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // tenant.created: the user who signed the agency up becomes its owner (FR-1.1).
  handlers: [
    on(tenantCreated, async (event, db) => {
      const { tenantId, ownerUserId } = event.data;
      await rememberPlan(db, tenantId, event.data.plan);
      if (!ownerUserId) return;
      await db.query(
        `INSERT INTO memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, 'owner')
         ON CONFLICT (tenant_id, user_id) DO NOTHING`,
        [ulid(), tenantId, ownerUserId],
      );
    }),
    // The plan decides how many people the agency can have (FR-1.2).
    on(tenantPlanChanged, async (event, db) => rememberPlan(db, event.data.tenantId, event.data.to)),
  ],
  routes: (v1, { env, config, logger, pool }) => {
    if (!pool) return; // a test built without a database registers no routes
    const key = env.ACCESS_TOKEN_SIGNING_KEY;
    if (!key) {
      if (config.env === "production")
        throw new ConfigError("Invalid environment:\n  ACCESS_TOKEN_SIGNING_KEY: required in production");
      logger.warn("ACCESS_TOKEN_SIGNING_KEY is not set; access tokens use a throwaway key the gateway won't accept");
    }
    const signingKey = key ? privateKeyFrom(key) : generateContextKeys().privateKey;
    const store = sessionStore(pool);
    const tokens = tokenService(store, signingKey);
    // BREACHED_PASSWORD_CHECK=off skips Have I Been Pwned (tests, offline work); on by default.
    const breached =
      env.BREACHED_PASSWORD_CHECK === "off"
        ? noBreachCheck
        : hibpCheck({ onError: (e) => logger.warn({ err: e }, "breached-password check unavailable; skipped") });
    const mail = mailerFromEnv(env, logger);
    const appUrl = (env.WEB_ADMIN_URL ?? "http://localhost:5173").replace(/\/+$/, "");
    const acc = accounts({ store, tokens, breached, mail, appUrl });
    authRoutes(v1, { tokens, store, accounts: acc });
    teamRoutes(v1, { pool, mail, appUrl, breached });
  },
});
