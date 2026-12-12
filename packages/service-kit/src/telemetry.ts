import { NodeSDK } from "@opentelemetry/sdk-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { AggregationType, InstrumentType, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { BatchLogRecordProcessor } from "@opentelemetry/sdk-logs";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { HttpInstrumentation } from "@opentelemetry/instrumentation-http";
import { PgInstrumentation } from "@opentelemetry/instrumentation-pg";
import { IORedisInstrumentation } from "@opentelemetry/instrumentation-ioredis";
import { UndiciInstrumentation } from "@opentelemetry/instrumentation-undici";
import { PinoInstrumentation } from "@opentelemetry/instrumentation-pino";
import { FastifyOtelInstrumentation } from "@fastify/otel";

export type TelemetryBackend = "none" | "otlp" | "datadog";

interface Endpoints {
  traces: string;
  metrics: string;
  logs: string;
  headers: Record<string, string>;
}

/** Health checks are polled every few seconds; they make no spans (TDD §23.9, keeping the bill small). */
const UNTRACED = new Set(["/health", "/ready"]);

const parseHeaders = (value: string | undefined): Record<string, string> =>
  Object.fromEntries(
    (value ?? "")
      .split(",")
      .map((pair) => pair.split("=").map((s) => decodeURIComponent(s.trim())))
      .filter((kv): kv is [string, string] => kv.length === 2 && kv[0] !== ""),
  );

/**
 * Where the three signals go for TELEMETRY_BACKEND (TDD §23.9). `otlp` follows the standard
 * OTEL_EXPORTER_OTLP_* variables; `datadog` uses the agentless OTLP intake of DD_SITE with DD_API_KEY.
 */
export function telemetryEndpoints(env: NodeJS.ProcessEnv): Endpoints | undefined {
  const backend = (env.TELEMETRY_BACKEND ?? "none") as TelemetryBackend;
  if (backend === "none") return undefined;
  if (backend === "datadog") {
    const site = env.DD_SITE;
    const key = env.DD_API_KEY;
    if (!site || !key) throw new Error("TELEMETRY_BACKEND=datadog needs DD_SITE and DD_API_KEY");
    return {
      traces: `https://otlp.${site}/v1/traces`,
      metrics: `https://api.${site}/api/intake/otlp/v1/metrics`,
      logs: `https://otlp.${site}/v1/logs`,
      headers: { "dd-api-key": key },
    };
  }
  if (backend === "otlp") {
    const base = env.OTEL_EXPORTER_OTLP_ENDPOINT?.replace(/\/+$/, "");
    if (!base) throw new Error("TELEMETRY_BACKEND=otlp needs OTEL_EXPORTER_OTLP_ENDPOINT");
    return {
      traces: `${base}/v1/traces`,
      metrics: `${base}/v1/metrics`,
      logs: `${base}/v1/logs`,
      headers: parseHeaders(env.OTEL_EXPORTER_OTLP_HEADERS),
    };
  }
  throw new Error(`TELEMETRY_BACKEND must be none, otlp or datadog (got "${String(backend)}")`);
}

export interface Telemetry {
  /** Flushes what is buffered and stops; call before the process exits. */
  shutdown: () => Promise<void>;
}

/**
 * Starts the OpenTelemetry SDK for a service or worker (TDD §23.2): HTTP, Fastify, Postgres, Redis and
 * outgoing fetch are traced; pino lines go out as OTel logs; metrics are exported every
 * OTEL_METRIC_EXPORT_INTERVAL ms (60 s by default). With TELEMETRY_BACKEND=none nothing starts and
 * nothing is sent; logs still go to stdout.
 */
export function startTelemetry(env: NodeJS.ProcessEnv = process.env): Telemetry {
  const endpoints = telemetryEndpoints(env);
  if (!endpoints) return { shutdown: async () => {} };
  const headers = endpoints.headers;
  // TDD §23.4: delta temporality (the exporter reads this standard variable), and histograms as
  // exponential histograms (the view below), which Datadog stores as distributions.
  env.OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE ??= "delta";
  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      "service.name": env.OTEL_SERVICE_NAME ?? "rally",
      "service.version": env.APP_VERSION ?? env.RENDER_GIT_COMMIT ?? "dev",
      "deployment.environment.name": env.DD_ENV ?? env.NODE_ENV ?? "development",
    }),
    traceExporter: new OTLPTraceExporter({ url: endpoints.traces, headers }),
    metricReaders: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter({ url: endpoints.metrics, headers }),
        exportIntervalMillis: Number(env.OTEL_METRIC_EXPORT_INTERVAL ?? 60_000),
      }),
    ],
    views: [{ instrumentType: InstrumentType.HISTOGRAM, aggregation: { type: AggregationType.EXPONENTIAL_HISTOGRAM } }],
    logRecordProcessors: [
      new BatchLogRecordProcessor({ exporter: new OTLPLogExporter({ url: endpoints.logs, headers }) }),
    ],
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (req) => UNTRACED.has((req.url ?? "").split("?")[0] ?? ""),
      }),
      new FastifyOtelInstrumentation({ registerOnInitialization: true, ignorePaths: (o) => UNTRACED.has(o.url) }),
      new PgInstrumentation(),
      new IORedisInstrumentation(),
      new UndiciInstrumentation(),
      // Our own logger already writes trace_id and span_id; this only sends the lines as OTel logs.
      new PinoInstrumentation({ disableLogCorrelation: true }),
    ],
  });
  sdk.start();
  return { shutdown: () => sdk.shutdown() };
}
