import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// TEST-PLAN §9.6 "Trace propagation": one request that queues a job, which calls an outside service,
// gives spans and log lines that share one trace_id. Needs the local Redis (docker compose up).
const instrument = fileURLToPath(new URL("../dist/instrument.js", import.meta.url));
const appFile = fileURLToPath(new URL("./fixtures/otel/job-app.mjs", import.meta.url));

interface OtlpSpan {
  traceId: string;
  name: string;
  kind: number;
  attributes?: { key: string; value: { stringValue?: string } }[];
}
interface OtlpLog {
  traceId?: string;
  body?: { stringValue?: string };
}

let server: Server;
let url = "";
const bodies: Record<string, unknown[]> = {};
let available = false;

beforeAll(async () => {
  const redis = new Redis("redis://127.0.0.1:6379", { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await redis.connect();
    available = true;
  } catch (e) {
    console.warn(`trace tests skipped: local Redis not reachable (${(e as Error).message})`);
  } finally {
    redis.disconnect();
  }
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c: Buffer) => (raw += c.toString()));
    req.on("end", () => {
      const path = req.url ?? "";
      try {
        (bodies[path] ??= []).push(JSON.parse(raw || "{}"));
      } catch {
        (bodies[path] ??= []).push(raw);
      }
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const spans = (): OtlpSpan[] =>
  (bodies["/v1/traces"] ?? []).flatMap((b) =>
    ((b as { resourceSpans?: { scopeSpans: { spans: OtlpSpan[] }[] }[] }).resourceSpans ?? []).flatMap((r) =>
      r.scopeSpans.flatMap((s) => s.spans),
    ),
  );
const logs = (): OtlpLog[] =>
  (bodies["/v1/logs"] ?? []).flatMap((b) =>
    ((b as { resourceLogs?: { scopeLogs: { logRecords: OtlpLog[] }[] }[] }).resourceLogs ?? []).flatMap((r) =>
      r.scopeLogs.flatMap((s) => s.logRecords),
    ),
  );
const attr = (s: OtlpSpan, key: string) => s.attributes?.find((a) => a.key === key)?.value.stringValue;

describe("trace propagation (TDD §23.2)", () => {
  it.runIf(() => available)(
    "request, its job and the job's outgoing call share one trace_id",
    async () => {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(process.execPath, ["--import", instrument, appFile], {
          env: {
            PATH: process.env.PATH ?? "",
            TELEMETRY_BACKEND: "otlp",
            OTEL_EXPORTER_OTLP_ENDPOINT: url,
            OTEL_SERVICE_NAME: "rally-trace-test",
            VENDOR_URL: url,
            QUEUE_PREFIX: `test:${randomUUID().slice(0, 8)}`,
          },
          stdio: ["ignore", "ignore", "inherit"],
        });
        child.on("error", reject);
        child.on("exit", () => resolve());
      });

      const all = spans();
      const request = all.find((s) => s.kind === 2 && attr(s, "url.path") === "/v1/bookings");
      const job = all.find((s) => s.name === "job notify");
      const vendor = all.find((s) => s.kind === 3 && (attr(s, "url.full") ?? "").endsWith("/vendor/notify"));
      expect(request, "request span").toBeDefined();
      expect(job, "job span").toBeDefined();
      expect(vendor, "outgoing call span").toBeDefined();
      expect(job!.traceId).toBe(request!.traceId);
      expect(vendor!.traceId).toBe(request!.traceId);

      // The job's log line carries the same trace.
      const line = logs().find((l) => l.body?.stringValue === "vendor notified");
      expect(line?.traceId).toBe(request!.traceId);
    },
    30_000,
  );
});
