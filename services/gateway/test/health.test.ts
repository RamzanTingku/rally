import { afterEach, describe, expect, it } from "vitest";
import { makeApp, type TestApp } from "./helpers/app.js";

let t: TestApp;
afterEach(async () => t?.app.close());

const ok = (name: string) => ({ name, run: async () => {} });
const failing = (name: string) => ({
  name,
  run: async () => {
    throw new Error("connect ECONNREFUSED");
  },
});

describe("/health and /ready (TDD §23.7)", () => {
  it("reports ok with the version when every check passes", async () => {
    t = await makeApp({ healthChecks: [ok("postgres"), ok("redis")] });
    const res = await t.app.inject({ method: "GET", url: "/health" });

    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toMatchObject({
      status: "ok",
      version: "abc1234",
      checks: { postgres: { status: "ok" }, redis: { status: "ok" } },
    });
  });

  it("returns 503 and names the failing dependency", async () => {
    t = await makeApp({ healthChecks: [ok("postgres"), failing("redis")] });
    const res = await t.app.inject({ method: "GET", url: "/health" });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({
      status: "fail",
      checks: { redis: { status: "fail", detail: "connect ECONNREFUSED" } },
    });
  });

  it("is not ready while a readiness check fails", async () => {
    t = await makeApp({ healthChecks: [ok("postgres")], readinessChecks: [failing("migrations")] });
    const res = await t.app.inject({ method: "GET", url: "/ready" });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ status: "not-ready", checks: { migrations: { status: "fail" } } });
  });

  it("times out a hanging check", async () => {
    t = await makeApp({ healthChecks: [{ name: "postgres", run: () => new Promise(() => {}) }] });
    // Default timeout is 2 s; the check must fail instead of hanging the request.
    const res = await t.app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(503);
    expect(res.json().checks.postgres.detail).toMatch(/timed out/);
  }, 5000);
});
