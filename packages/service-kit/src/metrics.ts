import { metrics, type Attributes, type Counter, type Histogram } from "@opentelemetry/api";

/**
 * Rally's own metrics (TDD §23.4), through the OTel metrics API so dashboards don't depend on a vendor's
 * automatic names. With no SDK running (TELEMETRY_BACKEND=none) every call is a no-op.
 * Tags must stay low-cardinality: never a tenant ID, user ID or raw URL.
 */
const FORBIDDEN_TAGS = /^(tenant|tenantId|tenant_id|tenant\.id|user|userId|user_id|user\.id|url|path)$/;

export function assertLowCardinality(tags: Attributes): void {
  for (const k of Object.keys(tags)) {
    if (FORBIDDEN_TAGS.test(k)) throw new Error(`metric tag "${k}" is not allowed (TDD §23.4: no IDs or raw URLs)`);
  }
}

const meter = () => metrics.getMeter("rally");
const counters = new Map<string, Counter>();
const histograms = new Map<string, Histogram>();

/** Adds to a counter such as rally.webhook.received. */
export function count(name: string, tags: Attributes = {}, by = 1): void {
  assertLowCardinality(tags);
  let c = counters.get(name);
  if (!c) counters.set(name, (c = meter().createCounter(name)));
  c.add(by, tags);
}

/** Records a value in a histogram such as rally.job.duration_ms. */
export function record(name: string, value: number, tags: Attributes = {}, unit?: string): void {
  assertLowCardinality(tags);
  let h = histograms.get(name);
  if (!h) histograms.set(name, (h = meter().createHistogram(name, unit ? { unit } : {})));
  h.record(value, tags);
}

/** NFR-02: reads within 300 ms and writes within 600 ms count as fast. */
export const isFast = (method: string, ms: number): boolean =>
  ms <= (method === "GET" || method === "HEAD" ? 300 : 600);

/** rally.http.requests and rally.http.duration for one finished request. */
export function recordHttp(route: string, method: string, status: number, ms: number): void {
  const tags = { route, method };
  count("rally.http.requests", { ...tags, status_class: `${Math.floor(status / 100)}xx`, fast: isFast(method, ms) });
  record("rally.http.duration", ms, tags, "ms");
}

/**
 * Registers gauges read at each export, e.g. rally.queue.depth per queue. `read` returns one value per
 * tag set; it may be async.
 */
export function observeGauge(
  name: string,
  read: () => Promise<{ value: number; tags: Attributes }[]> | { value: number; tags: Attributes }[],
): void {
  meter()
    .createObservableGauge(name)
    .addCallback(async (result) => {
      for (const { value, tags } of await read()) {
        assertLowCardinality(tags);
        result.observe(value, tags);
      }
    });
}
