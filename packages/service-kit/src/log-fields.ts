import { createHmac, randomBytes } from "node:crypto";
import type { Logger } from "pino";

const TRACEPARENT = /^[\da-f]{2}-([\da-f]{32})-([\da-f]{16})-[\da-f]{2}$/;

/**
 * `trace_id` and `span_id` from a W3C traceparent, so a log line links to its trace (TDD §23.3).
 * Returns nothing for a missing or malformed header.
 */
export function traceFields(traceparent: string | undefined): { trace_id: string; span_id: string } | undefined {
  const m = traceparent ? TRACEPARENT.exec(traceparent.trim().toLowerCase()) : null;
  if (!m || /^0+$/.test(m[1]!)) return undefined;
  return { trace_id: m[1]!, span_id: m[2]! };
}

/** A new W3C traceparent, for a request that arrives without one (the edge starts the trace). */
export const newTraceparent = (): string =>
  `00-${randomBytes(16).toString("hex")}-${randomBytes(8).toString("hex")}-01`;

/**
 * A salted hash of a phone number or email: the only form in which contact details may appear in a
 * log (TDD §23.3). The same contact always gives the same hash, so lines can still be matched up.
 */
export function contactHash(contact: string, salt: string): string {
  const normal = contact.includes("@") ? contact.trim().toLowerCase() : contact.replace(/[^\d+]/g, "");
  return createHmac("sha256", salt).update(normal).digest("hex").slice(0, 16);
}

/**
 * Logs a repeated warning at most `perMinute` times a minute per key; the rest are counted and the
 * count is logged when the next minute's first warning goes out (TDD §23.3, "Volume").
 */
export function sampledWarn(logger: Logger, opts: { perMinute?: number; now?: () => number } = {}) {
  const limit = opts.perMinute ?? 10;
  const now = opts.now ?? Date.now;
  const seen = new Map<string, { minute: number; count: number; dropped: number }>();
  return (key: string, obj: Record<string, unknown>, msg: string): void => {
    const minute = Math.floor(now() / 60_000);
    let s = seen.get(key);
    if (!s || s.minute !== minute) {
      const dropped = s?.dropped ?? 0;
      s = { minute, count: 0, dropped: 0 };
      seen.set(key, s);
      if (dropped > 0) logger.warn({ key, dropped }, "repeated warning suppressed");
    }
    if (s.count < limit) {
      s.count += 1;
      logger.warn(obj, msg);
    } else {
      s.dropped += 1;
    }
  };
}
