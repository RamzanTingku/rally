import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Jobs, defineQueue } from "../src/index.js";
import type { DbPool } from "../src/db/pg.js";
import { freshDatabase } from "./helpers/pg.js";

// Runs against the local Docker Postgres and Redis. Skipped when they aren't there.
const REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6379";
const connection = { url: REDIS_URL, maxRetriesPerRequest: null };
let pool: DbPool;
let redis: Redis;
let available = false;
const open: Jobs[] = [];

beforeAll(async () => {
  const p = await freshDatabase("rally_jobs_test", "job");
  if (!p) return;
  pool = p;
  redis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await redis.connect();
    available = true;
  } catch (e) {
    console.warn(`job tests skipped: local Redis not reachable (${(e as Error).message})`);
  }
});
afterAll(async () => {
  await Promise.all(open.map((j) => j.close()));
  if (!available) return;
  const keys = await redis.keys("test-jobs:*");
  if (keys.length) await redis.del(...keys);
  await redis.quit();
  await pool.end();
});

const until = async (cond: () => boolean | Promise<boolean>, ms = 8000) => {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
};

function reminders(prefix: string, seen: unknown[], failFirst = 0) {
  let failures = failFirst;
  const jobs = new Jobs({
    service: "events",
    pool,
    connection,
    prefix,
    queues: [
      defineQueue<{ eventId: string }>({
        name: "reminders",
        attempts: 3,
        backoff: { type: "fixed", delay: 20 },
        handle: async (data, job) => {
          if (failures-- > 0) throw new Error("WhatsApp is down");
          seen.push({ ...data, tenantId: job.tenantId, attempt: job.attempt });
        },
      }),
    ],
  });
  open.push(jobs);
  return jobs;
}

describe.runIf(() => available)("jobs (TDD §9)", () => {
  it("runs a delayed job after Redis lost it, re-queued from Postgres at start-up", async () => {
    const prefix = `test-jobs:${randomUUID().slice(0, 8)}`;
    const seen: unknown[] = [];
    const before = reminders(prefix, seen);
    await before.init();
    await before.schedule(pool, "reminders", "reminder:ev1", { eventId: "ev1" }, new Date(Date.now() + 700), {
      tenantId: "T".repeat(26),
    });
    await before.close();

    // The free Redis has no persistence: a restart loses every key.
    const keys = await redis.keys(`${prefix}:*`);
    expect(keys.length).toBeGreaterThan(0);
    await redis.del(...keys);

    const after = reminders(prefix, seen);
    expect(await after.requeueScheduled()).toBe(1);
    after.startWorkers();
    await until(() => seen.length === 1);
    expect(seen).toEqual([{ eventId: "ev1", tenantId: "T".repeat(26), attempt: 1 }]);

    const { rows } = await pool.query("SELECT done_at FROM scheduled_job WHERE id = 'reminder:ev1'");
    expect(rows[0]!.done_at).not.toBeNull();
    expect(await after.requeueScheduled()).toBe(0);
  });

  it("skips a scheduled job whose transaction rolled back", async () => {
    const prefix = `test-jobs:${randomUUID().slice(0, 8)}`;
    const seen: unknown[] = [];
    const jobs = reminders(prefix, seen);
    await jobs.init();
    const conn = await pool.connect();
    await conn.query("BEGIN");
    await jobs.schedule(conn, "reminders", "reminder:gone", { eventId: "gone" }, new Date());
    await conn.query("ROLLBACK");
    conn.release();
    await jobs.add("reminders", "marker", { eventId: "marker" });
    jobs.startWorkers();
    await until(() => seen.length === 1);
    await new Promise((r) => setTimeout(r, 200));
    expect(seen).toEqual([{ eventId: "marker", tenantId: undefined, attempt: 1 }]);
  });

  it("queues a job ID once and retries a failing job", async () => {
    const prefix = `test-jobs:${randomUUID().slice(0, 8)}`;
    const seen: { attempt: number }[] = [];
    const jobs = reminders(prefix, seen, 2);
    await jobs.add("reminders", "hold:o1", { eventId: "o1" });
    await jobs.add("reminders", "hold:o1", { eventId: "o1" });
    jobs.startWorkers();
    await until(() => seen.length === 1);
    await new Promise((r) => setTimeout(r, 200));
    expect(seen.map((s) => s.attempt)).toEqual([3]);
  });
});
