import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

describe("config", () => {
  it("names bad variables without printing their values", () => {
    const secret = "mysql-but-wrong://user:s3cr3t@host/db";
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
    const c = loadConfig({ DATABASE_URL: "mysql://a:b@localhost/rally", REDIS_URL: "redis://localhost:6379" });
    expect(c).toMatchObject({ port: 4000, env: "development", version: "dev", service: "rally-api", corsOrigins: [] });
  });
});
