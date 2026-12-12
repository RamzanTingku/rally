import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { AppError, buildServer, loadConfig } from "../src/index.js";

const config = loadConfig(
  { NODE_ENV: "test", DATABASE_URL: "postgres://a:b@localhost/rally", REDIS_URL: "redis://localhost:6379" },
  { service: "rally-test" },
);

describe("buildServer", () => {
  it("registers the service's routes under /v1 with the shared error handling", async () => {
    const app = await buildServer({
      config,
      logger: pino({ level: "silent" }),
      healthChecks: [],
      routes: (v1) => {
        v1.get("/ping", async () => ({ pong: true }));
        v1.get("/gone", async () => {
          throw new AppError("not-found", "No such booking");
        });
      },
    });

    const ok = await app.inject({ method: "GET", url: "/v1/ping" });
    expect(ok.json()).toEqual({ pong: true });
    expect(ok.headers["x-request-id"]).toMatch(/^req_/);

    const gone = await app.inject({ method: "GET", url: "/v1/gone" });
    expect(gone.statusCode).toBe(404);
    expect(gone.headers["content-type"]).toContain("application/problem+json");
    expect(gone.json()).toMatchObject({ detail: "No such booking", instance: "/v1/gone" });

    expect((await app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    await app.close();
  });
});
