import type { Redis } from "ioredis";
import { withTransaction, type DbPool, type Queryable } from "../db/pg.js";
import { ulid } from "ulid";
import type { Envelope, EventDefinition } from "@rally/contracts";
import type { z } from "zod";

export interface PublishOptions {
  tenantId?: string;
  /** The signed-in user who caused it (FR-14.4 audit log) */
  actorId?: string;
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
    ...(opts.actorId ? { actorId: opts.actorId } : {}),
    occurredAt: (opts.now ?? new Date()).toISOString(),
    ...(opts.traceparent ? { traceparent: opts.traceparent } : {}),
    data: def.data.parse(data) as Record<string, unknown>,
  };
  await db.query("INSERT INTO outbox (id, type, version, envelope) VALUES ($1, $2, $3, $4)", [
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
export async function relayOnce(pool: DbPool, redis: Redis, prefix: string, batch = 100): Promise<number> {
  return withTransaction(pool, async (tx) => {
    const { rows } = await tx.query<{ id: string; envelope: unknown }>(
      "SELECT id, envelope FROM outbox WHERE published_at IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED",
      [batch],
    );
    if (rows.length === 0) return 0;
    const minId = `${Date.now() - RETENTION_MS}-0`;
    const pipe = redis.multi();
    for (const r of rows) {
      const env = typeof r.envelope === "string" ? r.envelope : JSON.stringify(r.envelope);
      pipe.xadd(streamName(prefix), "MINID", "~", minId, "*", "id", r.id, "envelope", env);
    }
    await pipe.exec();
    await tx.query("UPDATE outbox SET published_at = now() WHERE id = ANY($1)", [rows.map((r) => r.id)]);
    return rows.length;
  });
}

export interface Relay {
  stop: () => Promise<void>;
}

/** Runs relayOnce every `intervalMs` (TDD §9: every 2 s), and right away while there is a backlog. */
export function startRelay(
  pool: DbPool,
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
