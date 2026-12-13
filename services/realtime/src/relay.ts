import type { Redis } from "ioredis";
import { streamName, tenantKey } from "@rally/service-kit";

/** Events the admin hears about live, and what of each it may see (TDD §8). */
const RELAYED: Record<string, (data: Record<string, unknown>) => Record<string, unknown>> = {
  "lead.created": (d) => ({ leadId: d.leadId, channel: d.channel }),
};

export interface Emitter {
  to(room: string): { emit(event: string, payload: unknown): unknown };
}

/**
 * Follows the event stream and tells each agency's sockets what changed. A nudge, not a record: the
 * admin re-reads the API when it hears one, so a missed message (a restart) only costs a refresh.
 * Reads with plain XREAD from "now" on its own connection; holds no state of its own.
 */
export function relayEvents(
  io: Emitter,
  redis: Redis,
  prefix: string,
  log: { warn: (o: object, msg: string) => void },
): () => Promise<void> {
  let running = true;
  let last = "$";
  const loop = async () => {
    while (running) {
      try {
        const res = (await redis.xread("BLOCK", 2000, "STREAMS", streamName(prefix), last)) as
          [string, [string, string[]][]][] | null;
        for (const [, entries] of res ?? []) {
          for (const [id, fields] of entries) {
            last = id;
            const raw = fields[fields.indexOf("envelope") + 1];
            if (!raw) continue;
            const env = JSON.parse(raw) as { type: string; tenantId?: string; data?: Record<string, unknown> };
            const pick = RELAYED[env.type];
            if (pick && env.tenantId) io.to(tenantKey(env.tenantId)).emit(env.type, pick(env.data ?? {}));
          }
        }
      } catch (err) {
        if (!running) break;
        log.warn({ err }, "event relay read failed; retrying");
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  };
  const done = loop();
  return async () => {
    running = false;
    redis.disconnect();
    await done;
  };
}
