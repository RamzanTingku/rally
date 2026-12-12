import type { Redis } from "ioredis";

/** Counts hits in fixed windows. Returns the count so far and the ms left in the window. */
export interface RateLimitStore {
  hit(key: string, windowMs: number): Promise<{ count: number; resetMs: number }>;
}

/** For tests and a single local process. */
export function memoryStore(now: () => number = Date.now): RateLimitStore {
  const windows = new Map<string, { count: number; resetAt: number }>();
  return {
    async hit(key, windowMs) {
      const t = now();
      let w = windows.get(key);
      if (!w || w.resetAt <= t) {
        w = { count: 0, resetAt: t + windowMs };
        windows.set(key, w);
      }
      w.count += 1;
      return { count: w.count, resetMs: w.resetAt - t };
    },
  };
}

/** Shared by every gateway instance, so limits hold across them (TDD §7.1). */
export function redisStore(redis: Redis): RateLimitStore {
  return {
    async hit(key, windowMs) {
      const k = `rl:${key}`;
      const res = await redis.multi().incr(k).pexpire(k, windowMs, "NX").pttl(k).exec();
      const count = Number(res?.[0]?.[1] ?? 1);
      const ttl = Number(res?.[2]?.[1] ?? windowMs);
      return { count, resetMs: ttl > 0 ? ttl : windowMs };
    },
  };
}

export interface Limit {
  /** Requests allowed per window. */
  max: number;
  windowMs: number;
}

export interface LimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
}

/** Applies every limit; the request passes only if all pass. Reports the tightest one. */
export async function checkLimits(
  store: RateLimitStore,
  checks: { key: string; limit: Limit }[],
): Promise<LimitResult> {
  const results = await Promise.all(
    checks.map(async ({ key, limit }) => {
      const { count, resetMs } = await store.hit(key, limit.windowMs);
      return {
        allowed: count <= limit.max,
        limit: limit.max,
        remaining: Math.max(0, limit.max - count),
        resetSeconds: Math.ceil(resetMs / 1000),
      };
    }),
  );
  const blocked = results.find((r) => !r.allowed);
  return blocked ?? results.reduce((a, b) => (b.remaining < a.remaining ? b : a));
}
