import { ConfigError, defineService, generateContextKeys, privateKeyFrom } from "@rally/service-kit";
import { sessionStore } from "./db/sessions.js";
import { tokenService } from "./auth/tokens.js";
import { authRoutes } from "./routes.js";

/**
 * Users, sign-in, two-step email codes, sessions, team, roles and permissions (FR-2).
 * Owns the Postgres schema `rally_identity`, reached as role `rally_identity`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "identity",
  port: 4101,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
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
    authRoutes(v1, { tokens: tokenService(store, signingKey), store });
  },
});
