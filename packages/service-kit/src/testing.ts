import { pino } from "pino";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "./config.js";
import { CONTEXT_HEADER, generateContextKeys, signContext, type RallyContext } from "./context.js";
import type { Check } from "./health.js";
import type { IdempotencyStore } from "./idempotency.js";
import { buildService, serviceEnv, type ServiceDefinition } from "./service.js";
import type { DbPool } from "./db/pg.js";

/** A service built for tests: no network, checks that pass, and a key pair to sign context tokens with. */
export async function testService(
  def: ServiceDefinition,
  opts: { healthChecks?: Check[]; idempotencyStore?: IdempotencyStore; env?: NodeJS.ProcessEnv; pool?: DbPool } = {},
): Promise<{ app: FastifyInstance; contextHeaders: (ctx?: Partial<RallyContext>) => Record<string, string> }> {
  const keys = generateContextKeys();
  const config = loadConfig(
    serviceEnv(def, {
      NODE_ENV: "test",
      REDIS_URL: "redis://127.0.0.1:6379",
      ...(def.database ? { DATABASE_URL: `postgres://rally_${def.name}:x@127.0.0.1:5432/rally` } : {}),
    }),
    { service: `rally-${def.name}` },
  );
  const app = await buildService(def, {
    config,
    logger: pino({ level: "silent" }),
    publicKey: keys.publicKey,
    healthChecks: opts.healthChecks ?? [{ name: def.database ? "postgres" : "redis", run: async () => {} }],
    ...(opts.idempotencyStore ? { idempotencyStore: opts.idempotencyStore } : {}),
    ...(opts.env ? { env: opts.env } : {}),
    ...(opts.pool ? { pool: opts.pool } : {}),
  });
  await app.ready();
  return {
    app,
    contextHeaders: (ctx = {}) => ({
      [CONTEXT_HEADER]: signContext({ requestId: "req_test", permissions: [], ...ctx }, keys.privateKey, def.name),
    }),
  };
}
