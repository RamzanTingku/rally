import type { Pool, PoolConnection, ResultSetHeader } from "mysql2/promise";
import type { Redis } from "ioredis";
import { Envelope, type EventDefinition, type EventOf } from "@rally/contracts";
import { streamName } from "./outbox.js";

export interface Handler<D extends EventDefinition = EventDefinition> {
  event: D;
  /** Runs inside a transaction together with the processed_event record: both commit or neither. */
  handle: (event: EventOf<D>, db: PoolConnection) => Promise<void>;
}

export const on = <D extends EventDefinition>(event: D, handle: Handler<D>["handle"]): Handler =>
  ({ event, handle }) as unknown as Handler;

export interface ConsumerOptions {
  /** The consuming service; also its consumer group and its key in processed_event. */
  service: string;
  handlers: Handler[];
  pool: Pool;
  redis: Redis;
  prefix: string;
  /** This process's name within the group. */
  consumerName?: string;
  /** A message failing this many times goes to the dead-letter stream. */
  maxDeliveries?: number;
  /** Pending messages idle this long are claimed again and retried. */
  retryAfterMs?: number;
  blockMs?: number;
  log?: { warn: (o: object, msg: string) => void; error: (o: object, msg: string) => void };
}

type StreamEntry = [id: string, fields: string[]];

const field = (fields: string[], name: string): string | undefined => {
  const i = fields.indexOf(name);
  return i >= 0 ? fields[i + 1] : undefined;
};

export const deadLetterStream = (prefix: string) => `${prefix}events:dead`;

/**
 * Reads the event stream as one consumer group per service (TDD §2.3). Each event is handled once:
 * its ID is recorded in processed_event in the handler's own transaction, so a redelivered or
 * replayed event is skipped. Events with no handler here are acknowledged and ignored.
 */
export class Consumer {
  private readonly stream: string;
  private readonly byKey: Map<string, Handler>;
  private readonly name: string;
  private stopped = false;
  private loop: Promise<void> | undefined;

  constructor(private readonly o: ConsumerOptions) {
    this.stream = streamName(o.prefix);
    this.byKey = new Map(o.handlers.map((h) => [`${h.event.type}.v${h.event.version}`, h]));
    this.name = o.consumerName ?? `${o.service}-${process.pid}`;
  }

  async init(): Promise<void> {
    try {
      await this.o.redis.xgroup("CREATE", this.stream, this.o.service, "0", "MKSTREAM");
    } catch (e) {
      if (!String(e).includes("BUSYGROUP")) throw e;
    }
  }

  /** Handles one message. Returns true when it is done with (handled, duplicate, ignored or dead-lettered). */
  async process(entryId: string, fields: string[], deliveries = 1): Promise<boolean> {
    const raw = field(fields, "envelope");
    const parsed = Envelope.safeParse(raw ? JSON.parse(raw) : undefined);
    if (!parsed.success) return this.deadLetter(entryId, fields, "bad envelope");
    const env = parsed.data;
    const handler = this.byKey.get(`${env.type}.v${env.version}`);
    if (!handler) return true;

    const data = handler.event.data.safeParse(env.data);
    if (!data.success) return this.deadLetter(entryId, fields, `data does not match ${env.type}.v${env.version}`);

    const conn = await this.o.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [res] = await conn.query<ResultSetHeader>(
        "INSERT IGNORE INTO processed_event (consumer, event_id) VALUES (?, ?)",
        [this.o.service, env.id],
      );
      if (res.affectedRows === 0) {
        await conn.rollback();
        return true; // already handled
      }
      await handler.handle({ ...env, data: data.data } as EventOf<EventDefinition>, conn);
      await conn.commit();
      return true;
    } catch (e) {
      await conn.rollback().catch(() => undefined);
      this.o.log?.warn({ err: e, eventId: env.id, type: env.type, deliveries }, "event handler failed");
      if (deliveries >= (this.o.maxDeliveries ?? 5)) return this.deadLetter(entryId, fields, String(e));
      return false;
    } finally {
      conn.release();
    }
  }

  private async deadLetter(entryId: string, fields: string[], reason: string): Promise<boolean> {
    this.o.log?.error({ entryId, reason }, "event moved to the dead-letter stream");
    await this.o.redis.xadd(
      deadLetterStream(this.o.prefix),
      "*",
      ...fields,
      "consumer",
      this.o.service,
      "reason",
      reason,
    );
    return true;
  }

  private async ack(ids: string[]): Promise<void> {
    if (ids.length) await this.o.redis.xack(this.stream, this.o.service, ...ids);
  }

  /** Reads and handles one batch: retries first, then new messages. For tests and the loop. */
  async pollOnce(count = 50): Promise<number> {
    let handled = 0;
    // Retries: messages another consumer (or this one) took but never acknowledged.
    const claimed = (await this.o.redis.xautoclaim(
      this.stream,
      this.o.service,
      this.name,
      this.o.retryAfterMs ?? 30_000,
      "0",
      "COUNT",
      count,
    )) as [string, StreamEntry[]];
    const retries = claimed[1].filter(Boolean);
    if (retries.length) {
      const pending = (await this.o.redis.xpending(
        this.stream,
        this.o.service,
        retries[0]![0],
        retries[retries.length - 1]![0],
        retries.length,
      )) as [string, string, number, number][];
      const counts = new Map(pending.map((p) => [p[0], p[3]]));
      const done: string[] = [];
      for (const [id, fields] of retries) {
        if (await this.process(id, fields, counts.get(id) ?? 1)) done.push(id);
      }
      await this.ack(done);
      handled += retries.length;
    }

    const res = (await this.o.redis.xreadgroup(
      "GROUP",
      this.o.service,
      this.name,
      "COUNT",
      count,
      "BLOCK",
      this.o.blockMs ?? 2000,
      "STREAMS",
      this.stream,
      ">",
    )) as [string, StreamEntry[]][] | null;
    const entries = res?.[0]?.[1] ?? [];
    const done: string[] = [];
    for (const [id, fields] of entries) {
      if (await this.process(id, fields)) done.push(id);
    }
    await this.ack(done);
    return handled + entries.length;
  }

  start(): void {
    this.loop = (async () => {
      let ready = false;
      while (!this.stopped) {
        try {
          if (!ready) {
            await this.init();
            ready = true;
          }
          await this.pollOnce();
        } catch (e) {
          this.o.log?.error({ err: e }, "event consumer failed; retrying");
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    })();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.loop;
  }
}
