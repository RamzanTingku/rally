import { describe, expect, it } from "vitest";
import type { Redis } from "ioredis";
import { accessChangedAt, markAccessChanged } from "../src/access-changes.js";

/** Just enough of Redis for the marks: set with a lifetime, and mget. */
function fakeRedis() {
  const data = new Map<string, { value: string; ttl: number }>();
  return {
    data,
    redis: {
      set: async (key: string, value: string, _ex: "EX", ttl: number) => void data.set(key, { value, ttl }),
      mget: async (...keys: string[]) => keys.map((k) => data.get(k)?.value ?? null),
    } as unknown as Redis,
  };
}

describe("access changes (FR-2.10)", () => {
  it("reports the later of the member's own change and the agency's, and nothing for others", async () => {
    const { redis, data } = fakeRedis();
    expect(await accessChangedAt(redis, "t1", "u1")).toBe(0);
    await markAccessChanged(redis, "t1", "u1", 1_000_000);
    expect(await accessChangedAt(redis, "t1", "u1")).toBe(1000);
    expect(await accessChangedAt(redis, "t1", "u2")).toBe(0);
    expect(await accessChangedAt(redis, "t2", "u1")).toBe(0);
    // The whole agency went read-only later: everyone in it gets a fresh token.
    await markAccessChanged(redis, "t1", undefined, 2_000_000);
    expect(await accessChangedAt(redis, "t1", "u1")).toBe(2000);
    expect(await accessChangedAt(redis, "t1", "u2")).toBe(2000);
    // Marks outlive the 15-minute tokens they cancel, and no longer.
    for (const { ttl } of data.values()) expect(ttl).toBe(15 * 60 + 60);
  });
});
