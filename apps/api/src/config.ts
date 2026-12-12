import { z } from "zod";

/** Environment variables the API reads (TDD §22.3). Later tickets add their own keys here. */
const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  DATABASE_URL: z.url({ protocol: /^mysql$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  CORS_ORIGINS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  OTEL_SERVICE_NAME: z.string().default("rally-api"),
  DD_ENV: z.string().optional(),
  RENDER_GIT_COMMIT: z.string().optional(),
});

export interface Config {
  env: "development" | "test" | "production";
  host: string;
  port: number;
  logLevel: z.infer<typeof EnvSchema>["LOG_LEVEL"];
  databaseUrl: string;
  redisUrl: string;
  corsOrigins: string[];
  service: string;
  deployEnv: string;
  version: string;
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

/**
 * Reads and checks the environment. Fails fast with the names of the bad variables,
 * never their values, so a misconfigured secret is not printed to the logs.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new ConfigError(`Invalid environment:\n  ${problems.join("\n  ")}`);
  }
  const e = parsed.data;
  return {
    env: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    redisUrl: e.REDIS_URL,
    corsOrigins: e.CORS_ORIGINS,
    service: e.OTEL_SERVICE_NAME,
    deployEnv: e.DD_ENV ?? e.NODE_ENV,
    version: e.RENDER_GIT_COMMIT ?? "dev",
  };
}
