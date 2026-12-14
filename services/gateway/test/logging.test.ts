import { afterEach, describe, expect, it } from "vitest";
import { makeApp, type TestApp } from "./helpers/app.js";

let t: TestApp;
afterEach(async () => t?.app.close());

const SECRETS = {
  bearer: "eyJhbGciOiJFZERTQSJ9.secret-access-token",
  cookie: "rally_session=very-secret-cookie",
  password: "correct horse battery staple",
  apiKey: "sk_live_should_never_appear",
  phone: "+8801712345678",
  email: "farhana@example.com",
  magicToken: "magic-link-token-123",
};

describe("logs (TDD §23.3)", () => {
  it("writes one line per request with requestId, trace_id, route and service fields", async () => {
    t = await makeApp({ setup: (app) => app.get("/v1/test/ping", async () => ({ pong: true })) });
    const res = await t.app.inject({ method: "GET", url: "/v1/test/ping" });
    const id = res.headers["x-request-id"];

    const lines = t.logs().filter((l) => l.requestId === id);
    expect(lines.map((l) => l.msg)).toEqual(["request completed"]);
    expect(lines[0]).toMatchObject({
      service: "rally-api",
      env: "local",
      version: "abc1234",
      method: "GET",
      route: "/v1/test/ping",
      statusCode: 200,
    });
    expect(lines[0]!.trace_id).toMatch(/^[\da-f]{32}$/);
  });

  it("keeps a well-formed incoming X-Request-Id", async () => {
    t = await makeApp({ setup: (app) => app.get("/v1/test/ping", async () => ({ pong: true })) });
    const res = await t.app.inject({
      method: "GET",
      url: "/v1/test/ping",
      headers: { "x-request-id": "edge-0123456789" },
    });
    expect(res.headers["x-request-id"]).toBe("edge-0123456789");
    expect(t.logs().some((l) => l.requestId === "edge-0123456789")).toBe(true);
  });

  it("redacts secrets and personal data from headers, query strings and logged objects", async () => {
    t = await makeApp({
      setup: (app) =>
        app.post("/v1/test/signup", async (req) => {
          // A careless log call: the whole body and a nested credentials object.
          req.log.info({ body: req.body, account: { apiKey: SECRETS.apiKey, token: SECRETS.bearer } }, "signup");
          return { ok: true };
        }),
    });
    await t.app.inject({
      method: "POST",
      url: `/v1/test/signup?token=${SECRETS.magicToken}`,
      headers: { authorization: `Bearer ${SECRETS.bearer}`, cookie: SECRETS.cookie },
      payload: { password: SECRETS.password, phone: SECRETS.phone, email: SECRETS.email, name: "Farhana" },
    });

    const raw = t.rawLogs();
    for (const [name, value] of Object.entries(SECRETS)) {
      expect(raw, `${name} leaked into the logs`).not.toContain(value);
    }
    expect(raw).toContain("[redacted]");
    const signup = t.logs().find((l) => l.msg === "signup") as { body: Record<string, unknown> };
    expect(signup.body.name).toBe("Farhana");
  });

  it("does not log health checks", async () => {
    t = await makeApp();
    await t.app.inject({ method: "GET", url: "/health" });
    await t.app.inject({ method: "GET", url: "/ready" });
    expect(t.logs().filter((l) => String((l.req as { url?: string })?.url ?? "").match(/health|ready/))).toEqual([]);
  });
});
