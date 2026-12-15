import { Redis } from "ioredis";
import { createPool, type DbPool } from "./db/pg.js";
import { ConfigError, type Config } from "./config.js";
import type { Check } from "./health.js";

/** Connections shared by the whole process. The Drizzle ticket builds the db layer on this pool. */
export interface Infra {
  db: DbPool;
  redis: Redis;
  checks: Check[];
  close: () => Promise<void>;
}

/** A Redis client that fails fast instead of queueing, and never crashes the process on a lost connection. */
export function createRedis(url: string): Redis {
  const redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on("error", () => {
    /* reported through /health; avoid an unhandled 'error' event crashing the process */
  });
  void redis.connect().catch(() => undefined);
  return redis;
}

/** For BullMQ: queues and workers share it, and each worker adds only its own blocking connection. */
export function createJobsRedis(url: string): Redis {
  const redis = new Redis(url, { maxRetriesPerRequest: null });
  redis.on("error", () => {
    /* reported through /health */
  });
  return redis;
}

export const redisCheck = (redis: Redis): Check => ({
  name: "redis",
  run: async () => {
    if ((await redis.ping()) !== "PONG") throw new Error("unexpected PING reply");
  },
});

/** `sharedRedis`: use this client instead of opening one; its owner closes it. */
export function createInfra(config: Config, sharedRedis?: Redis): Infra {
  if (!config.databaseUrl) throw new ConfigError("Invalid environment:\n  DATABASE_URL: required for this service");
  // verify: TLS with a checked certificate; local: TLS without checking it; off: plain (the local container).
  const ssl =
    config.databaseTls === "off"
      ? false
      : { rejectUnauthorized: config.databaseTls === "verify", minVersion: "TLSv1.2" as const };
  const db = createPool(config.databaseUrl, { ssl });
  const redis = sharedRedis ?? createRedis(config.redisUrl);

  return {
    db,
    redis,
    checks: [
      {
        name: "postgres",
        run: async () => {
          await db.query("SELECT 1");
        },
      },
      redisCheck(redis),
    ],
    close: async () => {
      await Promise.allSettled([db.end(), ...(sharedRedis ? [] : [redis.quit()])]);
    },
  };
}
