import type { FastifyInstance } from "fastify";

/** A named dependency check. `ok: false` with a short reason; never include secrets in `detail`. */
export interface Check {
  name: string;
  run: () => Promise<void>;
}

export interface CheckResult {
  status: "ok" | "fail";
  latencyMs: number;
  detail?: string;
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms))]);

async function runChecks(checks: Check[], timeoutMs: number): Promise<Record<string, CheckResult>> {
  const entries = await Promise.all(
    checks.map(async (c): Promise<[string, CheckResult]> => {
      const start = performance.now();
      try {
        await withTimeout(c.run(), timeoutMs);
        return [c.name, { status: "ok", latencyMs: Math.round(performance.now() - start) }];
      } catch (e) {
        const detail = e instanceof Error ? e.message.slice(0, 200) : "failed";
        return [c.name, { status: "fail", latencyMs: Math.round(performance.now() - start), detail }];
      }
    }),
  );
  return Object.fromEntries(entries);
}

export interface HealthOptions {
  version: string;
  /** local, dev or live (docs/ENVIRONMENTS.md), so tools can tell which Rally they are talking to */
  environment?: string;
  /** /health: is the process able to serve? (DB and Redis reachable) */
  healthChecks: Check[];
  /** /ready: may traffic be sent here? (migrations done, queues connected; later tickets add theirs) */
  readinessChecks: Check[];
  timeoutMs?: number;
}

/** /health and /ready (TDD §23.7). Not request-logged, to keep log volume small (TDD §23.3). */
export function registerHealthRoutes(app: FastifyInstance, opts: HealthOptions): void {
  const timeoutMs = opts.timeoutMs ?? 2000;
  const startedAt = Date.now();

  app.get("/health", { logLevel: "silent" }, async (_req, reply) => {
    const checks = await runChecks(opts.healthChecks, timeoutMs);
    const ok = Object.values(checks).every((c) => c.status === "ok");
    return reply
      .status(ok ? 200 : 503)
      .header("cache-control", "no-store")
      .send({
        status: ok ? "ok" : "fail",
        version: opts.version,
        ...(opts.environment ? { environment: opts.environment } : {}),
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        checks,
      });
  });

  app.get("/ready", { logLevel: "silent" }, async (_req, reply) => {
    const checks = await runChecks([...opts.healthChecks, ...opts.readinessChecks], timeoutMs);
    const ok = Object.values(checks).every((c) => c.status === "ok");
    return reply
      .status(ok ? 200 : 503)
      .header("cache-control", "no-store")
      .send({ status: ok ? "ready" : "not-ready", checks });
  });
}
