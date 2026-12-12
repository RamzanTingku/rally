import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import { AppError } from "./errors.js";

export const IDEMPOTENCY_HEADER = "idempotency-key";
export const REPLAYED_HEADER = "idempotent-replayed";

declare module "fastify" {
  interface FastifyContextConfig {
    /** "required": POSTs without an Idempotency-Key get 400 (money, tickets, check-ins, offline sync; TDD §7.1). */
    idempotency?: "required";
  }
  interface FastifyRequest {
    idempotencySlot?: string;
    idempotencyHash?: string;
  }
}

type Stored =
  | { state: "pending"; hash: string }
  | { state: "done"; hash: string; status: number; contentType?: string; location?: string; body: string };

/** Where claimed keys and stored responses live: Redis in services, memory in tests. */
export interface IdempotencyStore {
  /** Saves the value only if the key is free; otherwise returns what is there. */
  claim(key: string, value: string, ttlMs: number): Promise<string | null>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  del(key: string): Promise<void>;
}

export function redisIdempotencyStore(redis: Redis, prefix = "rally:"): IdempotencyStore {
  const k = (key: string) => `${prefix}idem:${key}`;
  return {
    async claim(key, value, ttlMs) {
      const ok = await redis.set(k(key), value, "PX", ttlMs, "NX");
      return ok === "OK" ? null : ((await redis.get(k(key))) ?? null);
    },
    async set(key, value, ttlMs) {
      await redis.set(k(key), value, "PX", ttlMs);
    },
    async del(key) {
      await redis.del(k(key));
    },
  };
}

export function memoryIdempotencyStore(now: () => number = Date.now): IdempotencyStore {
  const m = new Map<string, { value: string; until: number }>();
  const live = (key: string) => {
    const e = m.get(key);
    if (e && e.until <= now()) m.delete(key);
    return m.get(key);
  };
  return {
    async claim(key, value, ttlMs) {
      const e = live(key);
      if (e) return e.value;
      m.set(key, { value, until: now() + ttlMs });
      return null;
    },
    async set(key, value, ttlMs) {
      m.set(key, { value, until: now() + ttlMs });
    },
    async del(key) {
      m.delete(key);
    },
  };
}

export interface IdempotencyOptions {
  store: IdempotencyStore;
  service: string;
  /** How long a response is replayed (TDD §7.1: 24 h). */
  ttlMs?: number;
  /** How long a key stays claimed while its first request runs. */
  pendingTtlMs?: number;
}

const KEY_PATTERN = /^[\x21-\x7e]{1,255}$/;

/**
 * Idempotency-Key on POSTs (TDD §7.1). Runs after validation, so a request rejected for bad input
 * never claims its key. The key is scoped to the agency and the user; the stored fingerprint covers
 * the method, path and body, so reusing a key for a different request gets 409.
 */
export function registerIdempotency(app: FastifyInstance, opts: IdempotencyOptions): void {
  const ttlMs = opts.ttlMs ?? 24 * 60 * 60 * 1000;
  const pendingTtlMs = opts.pendingTtlMs ?? 60_000;

  app.addHook("preHandler", async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.method !== "POST") return;
    const raw = req.headers[IDEMPOTENCY_HEADER];
    const key = Array.isArray(raw) ? raw[0] : raw;
    if (key === undefined) {
      if (req.routeOptions.config.idempotency === "required") {
        throw new AppError("validation", "This request needs an Idempotency-Key header");
      }
      return;
    }
    if (!KEY_PATTERN.test(key)) {
      throw new AppError("validation", "Idempotency-Key must be 1 to 255 visible ASCII characters");
    }

    const ctx = req.rallyContext;
    const slot = `${opts.service}:${ctx?.tenantId ?? "-"}:${ctx?.userId ?? "-"}:${key}`;
    const hash = createHash("sha256")
      .update(`${req.method} ${req.url.split("?")[0]}\n${JSON.stringify(req.body ?? null)}`)
      .digest("base64url");

    const existing = await opts.store.claim(
      slot,
      JSON.stringify({ state: "pending", hash } satisfies Stored),
      pendingTtlMs,
    );
    if (existing === null) {
      req.idempotencySlot = slot;
      req.idempotencyHash = hash;
      return;
    }
    const prior = JSON.parse(existing) as Stored;
    if (prior.hash !== hash) {
      throw new AppError("conflict", "This Idempotency-Key was already used for a different request");
    }
    if (prior.state === "pending") {
      throw new AppError("conflict", "A request with this Idempotency-Key is still being processed; retry shortly");
    }
    reply.status(prior.status).header(REPLAYED_HEADER, "true");
    if (prior.contentType) reply.header("content-type", prior.contentType);
    if (prior.location) reply.header("location", prior.location);
    return reply.send(prior.body);
  });

  app.addHook("onSend", async (req, reply, payload) => {
    const slot = req.idempotencySlot;
    if (!slot) return payload;
    req.idempotencySlot = undefined;
    // Server errors free the key so the client's retry runs again.
    if (reply.statusCode >= 500 || (typeof payload !== "string" && !Buffer.isBuffer(payload))) {
      await opts.store.del(slot);
      return payload;
    }
    const stored: Stored = {
      state: "done",
      hash: req.idempotencyHash!,
      status: reply.statusCode,
      body: payload.toString(),
      ...(reply.getHeader("content-type") ? { contentType: String(reply.getHeader("content-type")) } : {}),
      ...(reply.getHeader("location") ? { location: String(reply.getHeader("location")) } : {}),
    };
    await opts.store.set(slot, JSON.stringify(stored), ttlMs);
    return payload;
  });

  // A handler that throws before onSend still reaches onSend through the error handler; a dropped
  // connection doesn't, so the pending claim simply expires after pendingTtlMs.
}
