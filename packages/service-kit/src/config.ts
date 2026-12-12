import { z } from "zod";

/** Environment variables every service reads (TDD §22.3). A service parses its own extra keys with parseEnv. */
const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /** Every service with data has one (its own schema and user, ADR-017); the gateway has none. */
  DATABASE_URL: z.url({ protocol: /^mysql$/ }).optional(),
  /**
   * TLS to MySQL. verify: checked certificate (production); local: encrypted, certificate not checked
   * (the self-signed certificate of the local Docker MySQL); off: plain (not recommended).
   * MySQL 8.4 users need TLS for their first sign-in, so plain only works for some setups.
   */
  DATABASE_TLS: z.enum(["verify", "local", "off"]).optional(),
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
  OTEL_SERVICE_NAME: z.string().optional(),
  DD_ENV: z.string().optional(),
  RENDER_GIT_COMMIT: z.string().optional(),
});

export interface Config {
  env: "development" | "test" | "production";
  host: string;
  port: number;
  logLevel: z.infer<typeof EnvSchema>["LOG_LEVEL"];
  databaseUrl: string | undefined;
  databaseTls: "verify" | "local" | "off";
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
export function loadConfig(env: NodeJS.ProcessEnv = process.env, opts: { service?: string } = {}): Config {
  const e = parseEnv(EnvSchema, env);
  return {
    env: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    databaseTls: e.DATABASE_TLS ?? (e.NODE_ENV === "production" ? "verify" : "local"),
    redisUrl: e.REDIS_URL,
    corsOrigins: e.CORS_ORIGINS,
    service: e.OTEL_SERVICE_NAME ?? opts.service ?? "rally-api",
    deployEnv: e.DD_ENV ?? e.NODE_ENV,
    version: e.RENDER_GIT_COMMIT ?? "dev",
  };
}

/** Parses env with any zod schema, naming bad variables but never printing their values. */
export function parseEnv<S extends z.ZodType>(schema: S, env: NodeJS.ProcessEnv = process.env): z.infer<S> {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new ConfigError(`Invalid environment:\n  ${problems.join("\n  ")}`);
  }
  return parsed.data;
}
