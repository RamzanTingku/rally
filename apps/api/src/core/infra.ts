import { Redis } from "ioredis";
import { createPool, type Pool } from "mysql2/promise";
import type { Config } from "../config.js";
import type { Check } from "./health.js";

/** Connections shared by the whole process. The Drizzle ticket builds the db layer on this pool. */
export interface Infra {
  mysql: Pool;
  redis: Redis;
  checks: Check[];
  close: () => Promise<void>;
}

export function createInfra(config: Config): Infra {
  const mysql = createPool({ uri: config.databaseUrl, connectionLimit: 10, connectTimeout: 5000 });
  const redis = new Redis(config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on("error", () => {
    /* reported through /health; avoid an unhandled 'error' event crashing the process */
  });
  void redis.connect().catch(() => undefined);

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
      {
        name: "redis",
        run: async () => {
          if ((await redis.ping()) !== "PONG") throw new Error("unexpected PING reply");
        },
      },
    ],
    close: async () => {
      await Promise.allSettled([mysql.end(), redis.quit()]);
    },
  };
}
