import { Writable } from "node:stream";
import { pino } from "pino";
import type { FastifyInstance } from "fastify";
import { generateContextKeys, loadConfig, loggerOptions, type Check } from "@rally/service-kit";
import { buildGateway, type GatewayDeps } from "../../src/app.js";
import type { GatewaySettings } from "../../src/config.js";

export const testConfig = loadConfig({
  NODE_ENV: "test",
  LOG_LEVEL: "info",
  REDIS_URL: "redis://127.0.0.1:6379",
  RENDER_GIT_COMMIT: "abc1234",
});

export const testKeys = generateContextKeys();

export const testSettings = (over: Partial<GatewaySettings> = {}): GatewaySettings => ({
  services: {},
  signingKey: testKeys.privateKey,
  ephemeralKey: false,
  limits: {
    public: { max: 60, windowMs: 60_000 },
    user: { max: 300, windowMs: 60_000 },
    tenant: { max: 1200, windowMs: 60_000 },
  },
  upstreamTimeoutMs: 2000,
  proxyHops: 0,
  ...over,
});

export interface TestApp {
  app: FastifyInstance;
  /** Every log line written so far, parsed. */
  logs: () => Record<string, unknown>[];
  /** The raw log output, for searching for leaked values. */
  rawLogs: () => string;
}

export async function makeApp(
  opts: {
    healthChecks?: Check[];
    readinessChecks?: Check[];
    setup?: (app: FastifyInstance) => void;
    settings?: Partial<GatewaySettings>;
    gateway?: Partial<Omit<GatewayDeps, "config" | "logger" | "settings">>;
  } = {},
): Promise<TestApp> {
  let raw = "";
  const sink = new Writable({
    write(chunk, _enc, cb) {
      raw += chunk.toString();
      cb();
    },
  });
  const logger = pino(loggerOptions(testConfig), sink);
  const app = await buildGateway({
    ...opts.gateway,
    settings: testSettings(opts.settings),
    config: testConfig,
    logger,
    healthChecks: opts.healthChecks ?? [{ name: "postgres", run: async () => {} }],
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
