import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { defineService, memoryIdempotencyStore, redisIdempotencyStore, type IdempotencyStore } from "../src/index.js";
import { testService } from "../src/testing.js";

function money(store?: IdempotencyStore) {
  const calls = { pay: 0, flaky: 0 };
  const def = defineService({
    name: "money",
    port: 4107,
    database: false,
    routes: (v1) => {
      const r = v1.withTypeProvider<ZodTypeProvider>();
      r.post(
        "/payments",
        { schema: { body: z.object({ amountMinor: z.number().int().positive() }) } },
        async (req, reply) => {
          calls.pay += 1;
          return reply
            .status(201)
            .header("location", `/v1/payments/p_${calls.pay}`)
            .send({ id: `p_${calls.pay}`, amountMinor: req.body.amountMinor });
        },
      );
      r.post("/refunds", { config: { idempotency: "required" } }, async () => ({ ok: true }));
      r.post("/flaky", async () => {
        calls.flaky += 1;
        if (calls.flaky === 1) throw new Error("database went away");
        return { ok: true };
      });
    },
  });
  return { calls, svc: testService(def, store ? { idempotencyStore: store } : {}) };
}

const post = (url: string, payload: unknown, headers: Record<string, string>) => ({
  method: "POST" as const,
  url,
  payload: payload as Record<string, unknown>,
  headers,
});

describe("Idempotency-Key (TDD §7.1)", () => {
  it("replays the stored response for the same key and body", async () => {
    const { calls, svc } = money();
    const { app, contextHeaders } = await svc;
    const h = { ...contextHeaders({ tenantId: "t_1", userId: "u_1" }), "idempotency-key": "pay-123" };
    const first = await app.inject(post("/v1/payments", { amountMinor: 500 }, h));
    const again = await app.inject(post("/v1/payments", { amountMinor: 500 }, h));
    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(201);
    expect(again.json()).toEqual(first.json());
    expect(again.headers.location).toBe("/v1/payments/p_1");
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(first.headers["idempotent-replayed"]).toBeUndefined();
    expect(calls.pay).toBe(1);
  });

  it("answers 409 when the key is reused for a different body or path", async () => {
    const { calls, svc } = money();
    const { app, contextHeaders } = await svc;
    const h = { ...contextHeaders({ tenantId: "t_1" }), "idempotency-key": "k1" };
    await app.inject(post("/v1/payments", { amountMinor: 500 }, h));
    const other = await app.inject(post("/v1/payments", { amountMinor: 900 }, h));
    expect(other.statusCode).toBe(409);
    expect(other.json().type).toMatch(/conflict$/);
    expect((await app.inject(post("/v1/refunds", {}, h))).statusCode).toBe(409);
    expect(calls.pay).toBe(1);
  });

  it("keeps each agency's and user's keys apart", async () => {
    const { calls, svc } = money();
    const { app, contextHeaders } = await svc;
    for (const ctx of [{ tenantId: "t_1" }, { tenantId: "t_2" }, { tenantId: "t_1", userId: "u_9" }]) {
      const res = await app.inject(
        post("/v1/payments", { amountMinor: 500 }, { ...contextHeaders(ctx), "idempotency-key": "same" }),
      );
      expect(res.headers["idempotent-replayed"]).toBeUndefined();
    }
    expect(calls.pay).toBe(3);
  });

  it("requires the header where a route says so, and checks its form", async () => {
    const { svc } = money();
    const { app, contextHeaders } = await svc;
    expect((await app.inject(post("/v1/refunds", {}, contextHeaders()))).statusCode).toBe(400);
    expect(
      (await app.inject(post("/v1/refunds", {}, { ...contextHeaders(), "idempotency-key": "r1" }))).statusCode,
    ).toBe(200);
    const bad = await app.inject(
      post("/v1/payments", { amountMinor: 1 }, { ...contextHeaders(), "idempotency-key": "has space" }),
    );
    expect(bad.statusCode).toBe(400);
  });

  it("doesn't claim the key for invalid input or keep it after a server error", async () => {
    const { calls, svc } = money();
    const { app, contextHeaders } = await svc;
    const h = { ...contextHeaders(), "idempotency-key": "k2" };
    expect((await app.inject(post("/v1/payments", { amountMinor: -1 }, h))).statusCode).toBe(400);
    expect((await app.inject(post("/v1/payments", { amountMinor: 5 }, h))).statusCode).toBe(201);

    const f = { ...contextHeaders(), "idempotency-key": "k3" };
    expect((await app.inject(post("/v1/flaky", {}, f))).statusCode).toBe(500);
    expect((await app.inject(post("/v1/flaky", {}, f))).statusCode).toBe(200);
    expect(calls.flaky).toBe(2);
  });

  it("forgets the key after 24 hours", async () => {
    let now = 0;
    const { calls, svc } = money(memoryIdempotencyStore(() => now));
    const { app, contextHeaders } = await svc;
    const h = { ...contextHeaders(), "idempotency-key": "k4" };
    await app.inject(post("/v1/payments", { amountMinor: 5 }, h));
    now = 24 * 60 * 60 * 1000 - 1;
    await app.inject(post("/v1/payments", { amountMinor: 5 }, h));
    expect(calls.pay).toBe(1);
    now += 2;
    await app.inject(post("/v1/payments", { amountMinor: 5 }, h));
    expect(calls.pay).toBe(2);
  });

  it("works the same on Redis", async (ctx) => {
    const redis = new Redis(process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6379", {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
    try {
      await redis.connect();
    } catch {
      ctx.skip();
    }
    const prefix = `test:${randomUUID().slice(0, 8)}:`;
    const { calls, svc } = money(redisIdempotencyStore(redis, prefix));
    const { app, contextHeaders } = await svc;
    const h = { ...contextHeaders({ tenantId: "t_1" }), "idempotency-key": "k5" };
    await app.inject(post("/v1/payments", { amountMinor: 5 }, h));
    const again = await app.inject(post("/v1/payments", { amountMinor: 5 }, h));
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect((await app.inject(post("/v1/payments", { amountMinor: 6 }, h))).statusCode).toBe(409);
    expect(calls.pay).toBe(1);
    const ttl = await redis.pttl(`${prefix}idem:money:t_1:-:k5`);
    expect(ttl).toBeGreaterThan(23 * 60 * 60 * 1000);
    await redis.del(`${prefix}idem:money:t_1:-:k5`);
    await redis.quit();
  });
});
