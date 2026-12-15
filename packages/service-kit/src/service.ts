import type { Redis } from "ioredis";
import type { KeyObject } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Logger } from "pino";
import { ConfigError, loadConfig, type Config } from "./config.js";
import { generateContextKeys, publicKeyFrom } from "./context.js";
import type { Check } from "./health.js";
import { createInfra, createJobsRedis, createRedis, redisCheck } from "./infra.js";

/** Blocking stream reads need their own connection. */
const createRedisFor = (config: Config) => createRedis(config.redisUrl);
import { createLogger } from "./logger.js";
import { buildServer } from "./server.js";
import { migrateWithLock } from "./db/migrate.js";
import { fileStorageFromEnv } from "./files.js";
import { Jobs, type QueueDefinition } from "./jobs/index.js";
import type { DbPool } from "./db/pg.js";
import { memoryIdempotencyStore, redisIdempotencyStore, type IdempotencyStore } from "./idempotency.js";
import { Consumer, ensureBusTables, startRelay, type Handler } from "./bus/index.js";

/** What makes one service (TDD §2.4). Bundle mode will start several of these in one process. */
export interface ServiceDefinition {
  /** `sales`, `money`, … Its schema is `rally_<name>` and its OTel name `rally-<name>`. */
  name: string;
  /** Port when neither PORT_<NAME> nor PORT is set, so every service can run side by side locally. */
  port: number;
  /** False for services that keep no data of their own (realtime). */
  database: boolean;
  /** The service's /v1 routes. `ctx` gives them the environment, config and (for services with data) the pool. */
  routes?: (v1: FastifyInstance, ctx: RouteContext) => Promise<void> | void;
  /** The drizzle-kit migrations folder, applied at start-up under a lock (TDD §6.8). */
  migrations?: string | URL;
  /**
   * Runs once the server exists and before it listens, for what lives beside the HTTP routes (the
   * realtime service's Socket.IO). Returns how to stop it.
   */
  attach?: (
    app: FastifyInstance,
    opts: { env: NodeJS.ProcessEnv; config: Config; logger: Logger },
  ) => Promise<() => Promise<void>> | (() => Promise<void>);
  /** Background job queues (TDD §9). Needs a database for scheduled_job. */
  queues?: QueueDefinition<never>[];
  /** Events this service listens to (TDD §2.3). Needs a database for processed_event. */
  handlers?: Handler[];
}

/** What a service's routes are given when they are registered. */
export interface RouteContext {
  env: NodeJS.ProcessEnv;
  config: Config;
  logger: Logger;
  /** The service's own Postgres pool; undefined for services without data, and in tests that pass none. */
  pool?: DbPool;
  /** Shared Redis, for the few cross-service marks such as access changes (FR-2.10); absent in most tests. */
  redis?: Redis;
}

export const defineService = (def: ServiceDefinition): ServiceDefinition => def;

/**
 * Picks this service's variables out of a shared environment: PORT_SALES, DATABASE_URL_SALES and so on
 * win over the plain names, so one local .env can describe every service. In a container only the
 * plain names are set.
 */
export function serviceEnv(def: ServiceDefinition, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const N = def.name.toUpperCase();
  return {
    ...env,
    PORT: env[`PORT_${N}`] ?? env.PORT ?? String(def.port),
    DATABASE_URL: env[`DATABASE_URL_${N}`] ?? env.DATABASE_URL,
    OTEL_SERVICE_NAME: env.OTEL_SERVICE_NAME ?? `rally-${def.name}`,
  };
}

/**
 * The gateway's public key. A missing key is fatal in production; elsewhere a throwaway key is used,
 * which means every /v1 call is refused (fail closed) until CONTEXT_PUBLIC_KEY is set.
 */
function contextKey(config: Config, env: NodeJS.ProcessEnv, logger: Logger): KeyObject {
  const value = env.CONTEXT_PUBLIC_KEY;
  if (value) return publicKeyFrom(value);
  if (config.env === "production")
    throw new ConfigError("Invalid environment:\n  CONTEXT_PUBLIC_KEY: required in production");
  logger.warn("CONTEXT_PUBLIC_KEY is not set; every /v1 call will be refused");
  return generateContextKeys().publicKey;
}

export interface BuildServiceDeps {
  config: Config;
  logger: Logger;
  publicKey: KeyObject;
  healthChecks: Check[];
  readinessChecks?: Check[];
  /** Where Idempotency-Key claims and stored responses live; memory when left out. */
  idempotencyStore?: IdempotencyStore;
  /** Handed to the routes; defaults to process.env. */
  env?: NodeJS.ProcessEnv;
  pool?: DbPool;
  redis?: Redis;
}

/** Builds a service's server without listening, for tests and bundle mode. */
export function buildService(def: ServiceDefinition, deps: BuildServiceDeps): Promise<FastifyInstance> {
  return buildServer({
    config: deps.config,
    logger: deps.logger,
    healthChecks: deps.healthChecks,
    readinessChecks: deps.readinessChecks ?? [],
    context: { publicKey: deps.publicKey, service: def.name },
    idempotency: { store: deps.idempotencyStore ?? memoryIdempotencyStore(), service: def.name },
    ...(def.routes
      ? {
          routes: (v1: FastifyInstance) =>
            def.routes!(v1, {
              env: deps.env ?? process.env,
              config: deps.config,
              logger: deps.logger,
              ...(deps.pool ? { pool: deps.pool } : {}),
              ...(deps.redis ? { redis: deps.redis } : {}),
            }),
        }
      : {}),
  });
}

export interface PreparedService {
  config: Config;
  logger: Logger;
  app: FastifyInstance;
  /** This service's own checks, so bundle mode can report every service on one /health. */
  checks: Check[];
  /**
   * With `deferAttach`, runs the service's `attach` on another server, once: bundle mode gives the
   * realtime service the gateway, the only server that listens. Otherwise attach already ran.
   */
  attachTo: (target: FastifyInstance) => Promise<void>;
  close: () => Promise<void>;
}

/**
 * Redis clients that services in one process share, so bundle mode stays well inside a free plan's 50
 * connections even while a deploy runs the old and new versions together. The caller closes them.
 */
export interface SharedRedis {
  /** Ordinary commands. */
  commands: Redis;
  /** BullMQ (from createJobsRedis). */
  jobs: Redis;
}

/**
 * Reads this service's settings, connects, and builds its server with the outbox relay and event
 * consumer running, without listening. Throws ConfigError on bad settings.
 */
export async function prepareService(
  def: ServiceDefinition,
  rawEnv: NodeJS.ProcessEnv = process.env,
  parentLogger?: Logger,
  opts: { deferAttach?: boolean; shared?: SharedRedis } = {},
): Promise<PreparedService> {
  const env = serviceEnv(def, rawEnv);
  const config = loadConfig(env, { service: `rally-${def.name}` });
  if (def.database && !config.databaseUrl) {
    throw new ConfigError(`Invalid environment:\n  DATABASE_URL_${def.name.toUpperCase()}: required for ${def.name}`);
  }
  const logger = parentLogger ? parentLogger.child({ service: config.service }) : createLogger(config);
  const publicKey = contextKey(config, env, logger);
  const prefix = env.BUS_STREAM_PREFIX ?? "rally:";

  let checks: Check[];
  let idempotencyStore: IdempotencyStore;
  let jobs: Jobs | undefined;
  let closeInfra: () => Promise<void>;
  let pool: DbPool | undefined;
  let sharedRedis: Redis | undefined;
  if (def.database) {
    const infra = createInfra(config, opts.shared?.commands);
    pool = infra.db;
    sharedRedis = infra.redis;
    checks = infra.checks;
    idempotencyStore = redisIdempotencyStore(infra.redis, prefix);
    // Migrations first: a failure here stops the service rather than running it on an old schema.
    if (def.migrations) await migrateWithLock(infra.db, { folder: def.migrations, service: def.name, logger });
    // The outbox relay and the event consumer (ADR-016). They retry on their own if MySQL or Redis
    // is briefly away; /ready reports the outage meanwhile.
    await ensureBusTables(infra.db).catch((e: unknown) => logger.error({ err: e }, "could not create bus tables"));
    const relay = startRelay(infra.db, infra.redis, {
      prefix,
      onError: (e) => logger.warn({ err: e }, "outbox relay failed; retrying"),
    });
    const consumer = def.handlers?.length
      ? new Consumer({
          service: def.name,
          handlers: def.handlers,
          pool: infra.db,
          redis: createRedisFor(config),
          prefix,
          log: logger,
        })
      : undefined;
    consumer?.start();
    const jobsRedis = def.queues?.length ? (opts.shared?.jobs ?? createJobsRedis(config.redisUrl)) : undefined;
    if (def.queues?.length && jobsRedis) {
      jobs = new Jobs({
        service: def.name,
        queues: def.queues,
        pool: infra.db,
        connection: jobsRedis,
        logger,
      });
      // Delayed jobs Redis lost (no persistence on the free tier) come back from scheduled_job.
      await jobs
        .init()
        .then(() => jobs!.requeueScheduled())
        .then((n) => n && logger.info({ requeued: n }, "scheduled jobs re-queued"))
        .catch((e: unknown) => logger.error({ err: e }, "could not re-queue scheduled jobs"));
      // JOBS_WORKERS=off leaves the work to another process running the same service.
      jobs.observeQueues();
      if (env.JOBS_WORKERS !== "off") jobs.startWorkers();
    }
    closeInfra = async () => {
      await relay.stop();
      await consumer?.stop();
      await jobs?.close();
      if (!opts.shared) await jobsRedis?.quit().catch(() => undefined);
      await infra.close();
    };
  } else {
    const redis = opts.shared?.commands ?? createRedis(config.redisUrl);
    sharedRedis = redis;
    idempotencyStore = redisIdempotencyStore(redis, prefix);
    checks = [redisCheck(redis)];
    closeInfra = async () => {
      if (!opts.shared) await redis.quit().catch(() => undefined);
    };
  }

  const app = await buildService(def, {
    config,
    logger,
    publicKey,
    healthChecks: checks,
    idempotencyStore,
    env,
    ...(pool ? { pool } : {}),
    ...(sharedRedis ? { redis: sharedRedis } : {}),
  });
  if (jobs) app.decorate("jobs", jobs);
  const files = fileStorageFromEnv(env);
  if (files) app.decorate("files", files);
  let detach: (() => Promise<void>) | undefined;
  const attachTo = async (target: FastifyInstance) => {
    if (!def.attach || detach) return;
    detach = await def.attach(target, { env, config, logger });
  };
  if (!opts.deferAttach) await attachTo(app);
  return {
    config,
    logger,
    app,
    checks,
    attachTo,
    close: async () => {
      await detach?.();
      await app.close();
      await closeInfra();
    },
  };
}

/** Reads the environment, connects, listens and shuts down cleanly. Each service's main.ts calls this. */
export async function startService(def: ServiceDefinition, rawEnv: NodeJS.ProcessEnv = process.env): Promise<void> {
  let svc: PreparedService;
  try {
    svc = await prepareService(def, rawEnv);
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
  const shutdown = async (signal: string) => {
    svc.logger.info({ signal }, "shutting down");
    await svc.close();
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
  await svc.app.listen({ host: svc.config.host, port: svc.config.port });
}
