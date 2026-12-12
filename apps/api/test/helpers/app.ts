import { Writable } from "node:stream";
import { pino } from "pino";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.js";
import { loadConfig } from "../../src/config.js";
import type { Check } from "../../src/core/health.js";
import { loggerOptions } from "../../src/core/logger.js";

export const testConfig = loadConfig({
  NODE_ENV: "test",
  LOG_LEVEL: "info",
  DATABASE_URL: "mysql://rally:rally@127.0.0.1:3306/rally",
  REDIS_URL: "redis://127.0.0.1:6379",
  RENDER_GIT_COMMIT: "abc1234",
});

export interface TestApp {
  app: FastifyInstance;
  /** Every log line written so far, parsed. */
  logs: () => Record<string, unknown>[];
  /** The raw log output, for searching for leaked values. */
  rawLogs: () => string;
}

export async function makeApp(
  opts: { healthChecks?: Check[]; readinessChecks?: Check[]; setup?: (app: FastifyInstance) => void } = {},
): Promise<TestApp> {
  let raw = "";
  const sink = new Writable({
    write(chunk, _enc, cb) {
      raw += chunk.toString();
      cb();
    },
  });
  const logger = pino(loggerOptions(testConfig), sink);
  const app = await buildApp({
    config: testConfig,
    logger,
    healthChecks: opts.healthChecks ?? [{ name: "mysql", run: async () => {} }],
    readinessChecks: opts.readinessChecks ?? [],
  });
  opts.setup?.(app);
  await app.ready();
  return {
    app,
    rawLogs: () => raw,
    logs: () =>
      raw
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>),
  };
}
