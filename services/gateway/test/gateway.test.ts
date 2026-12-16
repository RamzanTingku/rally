import type { AddressInfo } from "node:net";
import { pino } from "pino";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CONTEXT_HEADER,
  buildServer,
  generateContextKeys,
  loadConfig,
  signAccessToken,
  DEMO_USER_ID,
  signContext,
  type RallyContext,
} from "@rally/service-kit";
import { makeApp, testKeys } from "./helpers/app.js";

/** A stand-in sales service that requires the gateway's context token and echoes what it got. */
let sales: FastifyInstance;
let salesUrl: string;
const seen: { ctx?: RallyContext; headers: Record<string, unknown>; body?: unknown; url?: string }[] = [];

beforeAll(async () => {
  sales = await buildServer({
    config: loadConfig({ REDIS_URL: "redis://localhost:6379" }, { service: "rally-sales" }),
    logger: pino({ level: "silent" }),
    healthChecks: [],
    context: { publicKey: testKeys.publicKey, service: "sales" },
    routes: (v1) => {
      const echo = async (req: {
        rallyContext?: RallyContext;
        headers: Record<string, unknown>;
        body?: unknown;
        url: string;
      }) => {
        seen.push({ ctx: req.rallyContext, headers: req.headers, body: req.body, url: req.url });
        return { ok: true, tenant: req.rallyContext?.tenantId ?? null };
      };
      v1.get("/public/offers/:slug", (req) => echo(req));
      v1.post("/public/offers/:id/bookings", async (req, reply) => {
        await echo(req);
        return reply.status(201).header("set-cookie", ["a=1", "b=2"]).send({ booked: true });
      });
      v1.get("/quotes", (req) => echo(req));
    },
  });
  await sales.listen({ host: "127.0.0.1", port: 0 });
  salesUrl = `http://127.0.0.1:${(sales.server.address() as AddressInfo).port}`;
});
afterAll(() => sales.close());

const gateway = (opts: Parameters<typeof makeApp>[0] = {}) =>
  makeApp({ ...opts, settings: { services: { sales: salesUrl }, ...opts.settings } }).then((t) => t.app);

describe("gateway", () => {
  it("forwards a public storefront call with a context token, keeping the query and dropping the caller's own token", async () => {
    const app = await gateway();
    const res = await app.inject({
      method: "GET",
      url: "/v1/public/offers/sreemangal?lang=bn",
      headers: { [CONTEXT_HEADER]: "forged", authorization: "Bearer stolen", "x-request-id": "req_from_client_123" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, tenant: null });
    const last = seen.at(-1)!;
    expect(last.url).toBe("/v1/public/offers/sreemangal?lang=bn");
    expect(last.ctx).toMatchObject({ requestId: "req_from_client_123", permissions: [] });
    expect(last.headers.authorization).toBeUndefined();
    expect(res.headers["x-request-id"]).toBe("req_from_client_123");
    expect(res.headers["ratelimit-limit"]).toBe("60");
    await app.close();
  });

  it("passes bodies, status codes and every cookie through", async () => {
    const app = await gateway();
    const res = await app.inject({
      method: "POST",
      url: "/v1/public/offers/o_1/bookings",
      payload: { people: 2, name: "Tanvir" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ booked: true });
    expect(seen.at(-1)!.body).toEqual({ people: 2, name: "Tanvir" });
    expect(res.headers["set-cookie"]).toEqual(["a=1", "b=2"]);
    await app.close();
  });

  it("refuses signed-in routes without a token, and while sign-in isn't built yet", async () => {
    const app = await gateway();
    const none = await app.inject({ method: "GET", url: "/v1/quotes" });
    expect(none.statusCode).toBe(401);
    expect(none.headers["content-type"]).toContain("application/problem+json");
    const any = await app.inject({ method: "GET", url: "/v1/quotes", headers: { authorization: "Bearer x" } });
    expect(any.json()).toMatchObject({ status: 401, detail: "Sign-in is not available yet" });
    await app.close();
  });

  it("tells the service who the user is once the token checks out", async () => {
    const app = await gateway({
      gateway: {
        verifyAccessToken: async (t) => {
          if (t !== "good") throw new Error("bad");
          return { userId: "u_1", tenantId: "t_alpha", permissions: ["quotes.read"] };
        },
      },
    });
    const res = await app.inject({ method: "GET", url: "/v1/quotes", headers: { authorization: "Bearer good" } });
    expect(res.json()).toEqual({ ok: true, tenant: "t_alpha" });
    expect(seen.at(-1)!.ctx).toMatchObject({ userId: "u_1", tenantId: "t_alpha", permissions: ["quotes.read"] });
    await app.close();
  });

  it("applies role limits: planners don't change invoices, finance doesn't change quotes (FR-2.10)", async () => {
    const app = await gateway({
      gateway: {
        verifyAccessToken: async (t) => ({ userId: "u_1", tenantId: "t_alpha", role: t, permissions: [] }),
      },
    });
    const call = (role: string, method: "GET" | "POST", url: string) =>
      app.inject({
        method,
        url,
        headers: { authorization: `Bearer ${role}` },
        ...(method === "POST" ? { payload: {} } : {}),
      });
    expect((await call("planner", "GET", "/v1/invoices")).statusCode).not.toBe(403);
    expect((await call("planner", "POST", "/v1/invoices")).statusCode).toBe(403);
    expect((await call("planner", "POST", "/v1/quotes")).statusCode).not.toBe(403);
    expect((await call("finance", "POST", "/v1/quotes")).statusCode).toBe(403);
    expect((await call("finance", "POST", "/v1/invoices/abc/payments")).statusCode).not.toBe(403);
    expect((await call("owner", "POST", "/v1/invoices")).statusCode).not.toBe(403);
    const refused = await call("finance", "POST", "/v1/quotes");
    expect(refused.json().detail ?? refused.json().title).toMatch(/finance can't make this change/);
    await app.close();
  });

  it("lets a member with several roles do what any of them allows, and passes the roles on (FR-2.10)", async () => {
    const access = generateContextKeys();
    const app = await gateway({ settings: { accessTokenPublicKey: access.publicKey } });
    const both = signAccessToken(
      { userId: "u_3", tenantId: "t_beta", role: "planner", roles: ["planner", "finance"] },
      access.privateKey,
    );
    const call = (token: string, url: string) =>
      app.inject({ method: "POST", url, headers: { authorization: `Bearer ${token}` }, payload: {} });
    expect((await call(both, "/v1/quotes")).statusCode).not.toBe(403);
    expect((await call(both, "/v1/invoices")).statusCode).not.toBe(403);
    await app.inject({ method: "GET", url: "/v1/quotes", headers: { authorization: `Bearer ${both}` } });
    expect(seen.at(-1)!.ctx).toMatchObject({ role: "planner", roles: ["planner", "finance"] });
    const tenancy = await call(both, "/v1/tenant/branding");
    expect(tenancy.statusCode).toBe(403);
    expect(tenancy.json().detail).toMatch(/planner and finance can't make this change/);
    const financeOnly = signAccessToken({ userId: "u_4", tenantId: "t_beta", role: "finance" }, access.privateKey);
    expect((await call(financeOnly, "/v1/quotes")).statusCode).toBe(403);
    await app.close();
  });

  it("lets demo visitors look and leave, and nothing else (FR-1.15)", async () => {
    const access = generateContextKeys();
    const app = await gateway({ settings: { accessTokenPublicKey: access.publicKey } });
    const as = (readOnly: boolean) => (method: "GET" | "POST", url: string) =>
      app.inject({
        method,
        url,
        headers: {
          authorization: `Bearer ${signAccessToken(
            {
              userId: DEMO_USER_ID,
              tenantId: "t_demo",
              role: "owner",
              sessionId: "s_1",
              ...(readOnly ? { readOnly } : {}),
            },
            access.privateKey,
          )}`,
        },
        ...(method === "POST" ? { payload: {} } : {}),
      });
    const visitor = as(true);
    expect((await visitor("GET", "/v1/quotes")).statusCode).toBe(200);
    // Open to other read-only agencies, but not here: visitors share the account.
    for (const url of [
      "/v1/quotes",
      "/v1/auth/password",
      "/v1/auth/sessions/sign-out-others",
      "/v1/billing/checkout",
    ]) {
      const r = await visitor("POST", url);
      expect([url, r.statusCode]).toEqual([url, 403]);
      expect(r.json().detail).toContain("This is the demo");
    }
    expect((await visitor("POST", "/v1/auth/logout")).statusCode).not.toBe(403);
    // The AI only drafts, so visitors may try it, ten times an hour; look-alike paths stay shut.
    for (const url of ["/v1/leads/l_1/ai-reply/x", "/v1/leads/ai-reply", "/v1/quotes/ai-draft/x", "/v1/expenses"])
      expect([url, (await visitor("POST", url)).statusCode]).toEqual([url, 403]);
    const drafts = [
      "/v1/quotes/ai-draft",
      "/v1/quotes/ai-listen",
      "/v1/leads/l_1/ai-reply",
      "/v1/expenses/read-receipt",
      "/v1/reports/ask",
    ];
    for (const url of [...drafts, ...drafts])
      expect([402, 403, 429]).not.toContain((await visitor("POST", url)).statusCode);
    const over = await visitor("POST", drafts[0]!);
    expect([over.statusCode, over.json().detail]).toEqual([429, expect.stringContaining("60 minutes")]);
    expect((await visitor("GET", "/v1/quotes")).statusCode).toBe(200);
    // The bundle's own token, which fills the demo, may write.
    expect((await as(false)("POST", "/v1/quotes")).statusCode).not.toBe(403);
    await app.close();
  });

  it("keeps a read-only agency to reading, sign-in and billing, with a 402 (FR-1.4)", async () => {
    const access = generateContextKeys();
    const app = await gateway({ settings: { accessTokenPublicKey: access.publicKey } });
    const token = signAccessToken(
      { userId: "u_2", tenantId: "t_beta", role: "owner", readOnly: true },
      access.privateKey,
    );
    const call = (method: "GET" | "POST", url: string) =>
      app.inject({
        method,
        url,
        headers: { authorization: `Bearer ${token}` },
        ...(method === "POST" ? { payload: {} } : {}),
      });
    expect((await call("GET", "/v1/quotes")).statusCode).toBe(200);
    const refused = await call("POST", "/v1/quotes");
    expect(refused.statusCode).toBe(402);
    expect(refused.json().detail).toMatch(/trial has ended, so Rally is read-only/);
    expect((await call("POST", "/v1/auth/sign-out")).statusCode).not.toBe(402);
    // Without the flag the same owner may change things.
    const normal = signAccessToken({ userId: "u_2", tenantId: "t_beta", role: "owner" }, access.privateKey);
    const ok = await app.inject({
      method: "POST",
      url: "/v1/quotes",
      headers: { authorization: `Bearer ${normal}` },
      payload: {},
    });
    expect(ok.statusCode).not.toBe(402);
    await app.close();
  });

  it("refuses a token issued before the member's access changed, and lets a newer one through (FR-2.10)", async () => {
    const access = generateContextKeys();
    let changedAt = 0;
    let failing = false;
    const app = await gateway({
      settings: { accessTokenPublicKey: access.publicKey },
      gateway: {
        accessChangedAt: async (tenantId, userId) => {
          if (failing) throw new Error("redis down");
          return tenantId === "t_beta" && userId === "u_2" ? changedAt : 0;
        },
      },
    });
    const old = signAccessToken({ userId: "u_2", tenantId: "t_beta", role: "owner" }, access.privateKey);
    const get = (token: string) =>
      app.inject({ method: "GET", url: "/v1/quotes", headers: { authorization: `Bearer ${token}` } });
    expect((await get(old)).statusCode).toBe(200);
    changedAt = Math.floor(Date.now() / 1000) + 5; // the owner changed the role after this token was issued
    const refused = await get(old);
    expect(refused.statusCode).toBe(401);
    expect(refused.headers["x-rally-access-changed"]).toBe("1");
    // A Redis hiccup lets the request through rather than signing everyone out.
    failing = true;
    expect((await get(old)).statusCode).toBe(200);
    failing = false;
    // Someone else in the agency is untouched.
    const other = signAccessToken({ userId: "u_3", tenantId: "t_beta", role: "planner" }, access.privateKey);
    expect((await get(other)).statusCode).toBe(200);
    await app.close();
  });

  it("checks identity's access JWT when its public key is set, and forwards the session", async () => {
    const access = generateContextKeys();
    const app = await gateway({ settings: { accessTokenPublicKey: access.publicKey } });
    const token = signAccessToken({ userId: "u_2", tenantId: "t_beta", sessionId: "s_9" }, access.privateKey);
    const ok = await app.inject({ method: "GET", url: "/v1/quotes", headers: { authorization: `Bearer ${token}` } });
    expect(ok.statusCode).toBe(200);
    expect(seen.at(-1)!.ctx).toMatchObject({ userId: "u_2", tenantId: "t_beta", sessionId: "s_9" });

    const forged = signAccessToken({ userId: "u_2" }, generateContextKeys().privateKey);
    const bad = await app.inject({ method: "GET", url: "/v1/quotes", headers: { authorization: `Bearer ${forged}` } });
    expect(bad.json()).toMatchObject({ status: 401, detail: "Access token has a bad signature" });
    await app.close();
  });

  it("services refuse calls that skip the gateway or carry another service's token", async () => {
    const direct = await fetch(`${salesUrl}/v1/quotes`);
    expect(direct.status).toBe(401);
    const wrong = await fetch(`${salesUrl}/v1/quotes`, {
      headers: { [CONTEXT_HEADER]: signContext({ requestId: "r", permissions: [] }, testKeys.privateKey, "money") },
    });
    expect(wrong.status).toBe(401);
  });

  it("limits public calls per IP and says when to retry", async () => {
    const app = await gateway({
      settings: {
        limits: {
          public: { max: 2, windowMs: 60_000 },
          user: { max: 9, windowMs: 60_000 },
          tenant: { max: 9, windowMs: 60_000 },
        },
      },
    });
    const call = () => app.inject({ method: "GET", url: "/v1/public/offers/x" });
    expect((await call()).headers["ratelimit-remaining"]).toBe("1");
    expect((await call()).statusCode).toBe(200);
    const blocked = await call();
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect(blocked.json()).toMatchObject({ type: expect.stringContaining("rate-limited") });
    await app.close();
  });

  it("can't be fooled by a made-up x-forwarded-for, and reads the real IP behind a known proxy", async () => {
    const limits = {
      public: { max: 1, windowMs: 60_000 },
      user: { max: 9, windowMs: 60_000 },
      tenant: { max: 9, windowMs: 60_000 },
    };
    const call = (app: FastifyInstance, xff: string) =>
      app.inject({ method: "GET", url: "/v1/public/offers/x", headers: { "x-forwarded-for": xff } });
    // Nothing in front (a laptop): changing the claimed IP doesn't reset the limit.
    const direct = await gateway({ settings: { limits, proxyHops: 0 } });
    expect((await call(direct, "1.1.1.1")).statusCode).toBe(200);
    expect((await call(direct, "2.2.2.2")).statusCode).toBe(429);
    await direct.close();
    // One proxy in front (Render): the entry it added is the caller; anything before it is the caller's claim.
    const behind = await gateway({ settings: { limits, proxyHops: 1 } });
    expect((await call(behind, "6.6.6.6, 10.0.0.1")).statusCode).toBe(200);
    expect((await call(behind, "7.7.7.7, 10.0.0.1")).statusCode).toBe(429);
    expect((await call(behind, "6.6.6.6, 10.0.0.2")).statusCode).toBe(200);
    await behind.close();
  });

  it("lets requests through when the rate limit store fails", async () => {
    const app = await gateway({ gateway: { rateLimitStore: { hit: () => Promise.reject(new Error("redis down")) } } });
    expect((await app.inject({ method: "GET", url: "/v1/public/offers/x" })).statusCode).toBe(200);
    await app.close();
  });

  it("answers clearly for unknown routes, services not deployed and services that are down", async () => {
    const app = await gateway({ settings: { services: { sales: "http://127.0.0.1:1" } } });
    expect((await app.inject({ method: "GET", url: "/v1/nope" })).statusCode).toBe(404);
    const missing = await app.inject({ method: "GET", url: "/v1/public/forms/alpha/x" });
    expect(missing.statusCode).toBe(503);
    expect(missing.json()).toMatchObject({ detail: "The leads service is not running here" });
    const down = await app.inject({ method: "GET", url: "/v1/public/offers/x" });
    expect(down.statusCode).toBe(502);
    expect(down.json()).toMatchObject({ detail: "The sales service is not reachable" });
    await app.close();
  });
});
