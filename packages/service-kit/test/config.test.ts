import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ConfigError, loadConfig, parseEnv } from "../src/config.js";

describe("config", () => {
  it("names bad variables without printing their values", () => {
    const secret = "postgres-but-wrong://user:s3cr3t@host/db";
    let message = "";
    try {
      loadConfig({ DATABASE_URL: secret, REDIS_URL: "redis://localhost:6379" });
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      message = (e as Error).message;
    }
    expect(message).toContain("DATABASE_URL");
    expect(message).not.toContain("s3cr3t");
  });

  it("applies defaults", () => {
    const c = loadConfig({ DATABASE_URL: "postgres://a:b@localhost/rally", REDIS_URL: "redis://localhost:6379" });
    expect(c).toMatchObject({
      rallyEnv: "local",
      port: 4000,
      env: "development",
      deployEnv: "local",
      version: "dev",
      service: "rally-api",
      corsOrigins: [],
    });
  });

  it("uses verified TLS to Postgres in production and plain connections elsewhere", () => {
    const base = { DATABASE_URL: "postgres://a:b@localhost/rally", REDIS_URL: "redis://localhost:6379" };
    expect(loadConfig({ ...base, NODE_ENV: "production" }).databaseTls).toBe("verify");
    expect(loadConfig(base).databaseTls).toBe("off");
    expect(loadConfig({ ...base, DATABASE_TLS: "local" }).databaseTls).toBe("local");
  });

  it("names the service from OTEL_SERVICE_NAME, then the service's own default", () => {
    const base = { DATABASE_URL: "postgres://a:b@localhost/rally", REDIS_URL: "redis://localhost:6379" };
    expect(loadConfig(base, { service: "rally-sales" }).service).toBe("rally-sales");
    expect(loadConfig({ ...base, OTEL_SERVICE_NAME: "rally-x" }, { service: "rally-sales" }).service).toBe("rally-x");
  });

  it("parses a service's own variables without printing their values", () => {
    const schema = z.object({ STRIPE_KEY: z.string().startsWith("sk_") });
    expect(parseEnv(schema, { STRIPE_KEY: "sk_test_1" })).toEqual({ STRIPE_KEY: "sk_test_1" });
    expect(() => parseEnv(schema, { STRIPE_KEY: "pk_secret" })).toThrow(ConfigError);
    expect(() => parseEnv(schema, { STRIPE_KEY: "pk_secret" })).not.toThrow(/pk_secret/);
  });

  it("keeps the three environments apart (docs/ENVIRONMENTS.md)", () => {
    const base = { DATABASE_URL: "postgres://a:b@localhost/rally", REDIS_URL: "redis://localhost:6379" };
    const dev = { ...base, RALLY_ENV: "dev", NODE_ENV: "production" };
    expect(loadConfig(dev)).toMatchObject({ rallyEnv: "dev", deployEnv: "dev", databaseTls: "verify" });
    // A hosted environment runs a production build with checked TLS.
    expect(() => loadConfig({ ...base, RALLY_ENV: "dev" })).toThrow(/needs NODE_ENV=production/);
    expect(() => loadConfig({ ...dev, DATABASE_TLS: "off" })).toThrow(/needs DATABASE_TLS=verify/);
    // Real payments only on live.
    expect(() => loadConfig({ ...dev, SSLCOMMERZ_LIVE: "true" })).toThrow(/only allowed with RALLY_ENV=live/);
    expect(() => loadConfig({ ...base, SSLCOMMERZ_LIVE: "true" })).toThrow(/local uses the sandbox/);
    expect(loadConfig({ ...dev, RALLY_ENV: "live", SSLCOMMERZ_LIVE: "true" }).rallyEnv).toBe("live");
    expect(() => loadConfig({ ...base, RALLY_ENV: "staging" })).toThrow(/RALLY_ENV/);
  });
});
