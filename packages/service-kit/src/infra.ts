import { Redis } from "ioredis";
import { createPool, type Pool } from "mysql2/promise";
import { ConfigError, type Config } from "./config.js";
import type { Check } from "./health.js";

/** Connections shared by the whole process. The Drizzle ticket builds the db layer on this pool. */
export interface Infra {
  mysql: Pool;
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

export const redisCheck = (redis: Redis): Check => ({
  name: "redis",
  run: async () => {
    if ((await redis.ping()) !== "PONG") throw new Error("unexpected PING reply");
  },
});

export function createInfra(config: Config): Infra {
  if (!config.databaseUrl) throw new ConfigError("Invalid environment:\n  DATABASE_URL: required for this service");
  const ssl =
    config.databaseTls === "off"
      ? undefined
      : { rejectUnauthorized: config.databaseTls === "verify", minVersion: "TLSv1.2" as const };
  const mysql = createPool({
    uri: config.databaseUrl,
    connectionLimit: 10,
    connectTimeout: 5000,
    ...(ssl ? { ssl } : {}),
  });
  const redis = createRedis(config.redisUrl);

  return {
    mysql,
    redis,
    checks: [
      {
        name: "mysql",
        run: async () => {
          await mysql.query("SELECT 1");
        },
      },
      redisCheck(redis),
    ],
    close: async () => {
      await Promise.allSettled([mysql.end(), redis.quit()]);
    },
  };
}
