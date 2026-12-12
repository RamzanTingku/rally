import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bookingCreated, bookingLinkReset, quoteAccepted } from "@rally/contracts";
import { Consumer, deadLetterStream, ensureBusTables, on, publish, relayOnce, streamName } from "../src/index.js";
import type { DbPool } from "../src/db/pg.js";
import { freshDatabase } from "./helpers/pg.js";

// Runs against the local Docker Postgres and Redis (docker compose up). Skipped when they aren't there.
const REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6379";
let pool: DbPool;
let redis: Redis;
let available = false;
const run = `test:${randomUUID().slice(0, 8)}:`;
/** A fresh stream per test, so events from one test never reach another. */
let prefix = run;

beforeAll(async () => {
  const p = await freshDatabase("rally_bus_test", "bus");
  if (!p) return;
  pool = p;
  try {
    redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: true });
    await redis.connect();
    await ensureBusTables(pool);
    available = true;
  } catch (e) {
    console.warn(`bus tests skipped: local Redis not reachable (${(e as Error).message})`);
  }
});
afterAll(async () => {
  if (!available) return;
  const keys = await redis.keys(`${run}*`);
  if (keys.length) await redis.del(...keys);
  await redis.quit();
  await pool.end();
});
beforeEach(async () => {
  prefix = `${run}${randomUUID().slice(0, 4)}:`;
  if (!available) return;
  await pool.query("CREATE TABLE IF NOT EXISTS seats (booking_id VARCHAR(40) PRIMARY KEY)");
  await pool.query("DELETE FROM outbox");
  await pool.query("DELETE FROM processed_event");
  await pool.query("DELETE FROM seats");
});

const booking = { bookingId: "b_1", offerId: "o_1", people: 2, total: { amountMinor: 1700000, currency: "BDT" } };
const outboxCount = async () => Number((await pool.query<{ n: string }>("SELECT COUNT(*) n FROM outbox")).rows[0]!.n);

describe.runIf(() => available)("event bus", () => {
  it("writes an event only when its transaction commits", async () => {
    const conn = await pool.connect();
    await conn.query("BEGIN");
    await conn.query("INSERT INTO seats VALUES ('b_1')");
    await publish(conn, bookingCreated, booking, { tenantId: "t_1" });
    await conn.query("ROLLBACK");
    expect(await outboxCount()).toBe(0);

    await conn.query("BEGIN");
    await conn.query("INSERT INTO seats VALUES ('b_1')");
    await publish(conn, bookingCreated, booking, { tenantId: "t_1" });
    await conn.query("COMMIT");
    conn.release();
    expect(await outboxCount()).toBe(1);
  });

  it("refuses data that breaks the contract", async () => {
    await expect(publish(pool, bookingCreated, { ...booking, people: 0 })).rejects.toThrow();
    expect(await outboxCount()).toBe(0);
  });

  it("relays committed events to the stream once", async () => {
    await publish(pool, bookingCreated, booking);
    await publish(pool, bookingLinkReset, { bookingId: "b_1" });
    expect(await relayOnce(pool, redis, prefix)).toBe(2);
    expect(await relayOnce(pool, redis, prefix)).toBe(0);
    expect(await redis.xlen(streamName(prefix))).toBe(2);
  });

  it("handles each event once, skips replays, and ignores events it doesn't listen to", async () => {
    const handled: string[] = [];
    const consumer = new Consumer({
      service: "money",
      pool,
      redis,
      prefix,
      blockMs: 10,
      handlers: [
        on(bookingCreated, async (e, db) => {
          handled.push(e.data.bookingId);
          await db.query("INSERT INTO seats VALUES ($1)", [`paid-${e.data.bookingId}`]);
        }),
      ],
    });
    await consumer.init();
    const env = await publish(pool, bookingCreated, booking, { tenantId: "t_1" });
    await publish(pool, quoteAccepted, { quoteId: "q", version: 1, clientId: "c", total: booking.total });
    await relayOnce(pool, redis, prefix);
    await consumer.pollOnce();

    // Replay the same event, as after a relay crash between XADD and marking it published.
    await redis.xadd(streamName(prefix), "*", "id", env.id, "envelope", JSON.stringify(env));
    await consumer.pollOnce();

    expect(handled).toEqual(["b_1"]);
    const { rows } = await pool.query<{ event_id: string }>(
      "SELECT event_id FROM processed_event WHERE consumer = 'money'",
    );
    expect(rows.map((r) => r.event_id)).toEqual([env.id]);
    expect(((await redis.xpending(streamName(prefix), "money")) as [number])[0]).toBe(0);
  });

  it("rolls back a failed handler, retries it, and dead-letters it after too many tries", async () => {
    let tries = 0;
    const consumer = new Consumer({
      service: "events",
      pool,
      redis,
      prefix,
      blockMs: 10,
      retryAfterMs: 0,
      maxDeliveries: 3,
      handlers: [
        on(bookingLinkReset, async (_e, db) => {
          tries += 1;
          await db.query("INSERT INTO seats VALUES ($1)", [`try-${tries}`]);
          throw new Error("vendor API down");
        }),
      ],
    });
    await consumer.init();
    await publish(pool, bookingLinkReset, { bookingId: "b_9" });
    await relayOnce(pool, redis, prefix);
    for (let i = 0; i < 4; i++) await consumer.pollOnce();

    expect(tries).toBe(3);
    expect(await outboxCount()).toBe(1);
    const { rows: seats } = await pool.query("SELECT * FROM seats");
    expect(seats).toEqual([]); // every failed try rolled back
    const { rows: done } = await pool.query("SELECT * FROM processed_event WHERE consumer = 'events'");
    expect(done).toEqual([]);
    expect(await redis.xlen(deadLetterStream(prefix))).toBe(1);
    expect(((await redis.xpending(streamName(prefix), "events")) as [number])[0]).toBe(0);
  });
});
