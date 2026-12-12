import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import type { Redis } from "ioredis";
import { ulid } from "ulid";
import type { Envelope, EventDefinition } from "@rally/contracts";
import type { z } from "zod";

/** Any MySQL handle that can run a statement: the pool, or a connection inside a transaction. */
type Queryable = Pick<PoolConnection, "query">;

export interface PublishOptions {
  tenantId?: string;
  traceparent?: string;
  /** For tests. */
  now?: Date;
}

/**
 * Records an event in the outbox. Call it with the same connection as the change it describes,
 * inside the same transaction: then the event exists exactly when the change does (TDD §2.3).
 */
export async function publish<D extends EventDefinition>(
  db: Queryable,
  def: D,
  data: z.input<D["data"]>,
  opts: PublishOptions = {},
): Promise<Envelope> {
  const envelope: Envelope = {
    id: ulid(),
    type: def.type,
    version: def.version,
    source: def.source,
    ...(opts.tenantId ? { tenantId: opts.tenantId } : {}),
    occurredAt: (opts.now ?? new Date()).toISOString(),
    ...(opts.traceparent ? { traceparent: opts.traceparent } : {}),
    data: def.data.parse(data) as Record<string, unknown>,
  };
  await db.query("INSERT INTO outbox (id, type, version, envelope) VALUES (?, ?, ?, ?)", [
    envelope.id,
    envelope.type,
    envelope.version,
    JSON.stringify(envelope),
  ]);
  return envelope;
}

export const streamName = (prefix: string) => `${prefix}events`;

/** How long the stream keeps events (ADR-016: capped at 7 days). */
export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Moves committed outbox rows onto the Redis Stream, oldest first. Several relays may run:
 * SKIP LOCKED gives each row to one of them. A row is marked published only after XADD succeeds,
 * so a crash can publish a row twice but never lose it; consumers drop the duplicate.
 */
export async function relayOnce(pool: Pool, redis: Redis, prefix: string, batch = 100): Promise<number> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query<RowDataPacket[]>(
      "SELECT id, envelope FROM outbox WHERE published_at IS NULL ORDER BY id LIMIT ? FOR UPDATE SKIP LOCKED",
      [batch],
    );
    if (rows.length === 0) {
      await conn.commit();
      return 0;
    }
    const minId = `${Date.now() - RETENTION_MS}-0`;
    const pipe = redis.multi();
    for (const r of rows) {
      const env = typeof r.envelope === "string" ? r.envelope : JSON.stringify(r.envelope);
      pipe.xadd(streamName(prefix), "MINID", "~", minId, "*", "id", r.id as string, "envelope", env);
    }
    await pipe.exec();
    await conn.query("UPDATE outbox SET published_at = CURRENT_TIMESTAMP(3) WHERE id IN (?)", [rows.map((r) => r.id)]);
    await conn.commit();
    return rows.length;
  } catch (e) {
    await conn.rollback().catch(() => undefined);
    throw e;
  } finally {
    conn.release();
  }
}

export interface Relay {
  stop: () => Promise<void>;
}

/** Runs relayOnce every `intervalMs` (TDD §9: every 2 s), and right away while there is a backlog. */
export function startRelay(
  pool: Pool,
  redis: Redis,
  opts: { prefix: string; intervalMs?: number; onError?: (e: unknown) => void },
): Relay {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();
  const tick = () => {
    running = (async () => {
      let moved = 0;
      try {
        moved = await relayOnce(pool, redis, opts.prefix);
      } catch (e) {
        opts.onError?.(e);
      }
      if (!stopped) timer = setTimeout(tick, moved > 0 ? 0 : (opts.intervalMs ?? 2000));
    })();
  };
  tick();
  return {
    stop: async () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      await running;
    },
  };
}
