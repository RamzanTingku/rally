import { pino, type DestinationStream, type Logger, type LoggerOptions } from "pino";
import { REDACT_CENSOR, REDACT_PATHS, redactDeep, scrubText } from "@rally/telemetry";
import type { Config } from "./config.js";

interface SerializedRequest {
  method: string;
  url: string;
  headers?: Record<string, string | string[] | undefined>;
  routeOptions?: { url?: string };
}

/** Request headers that may appear in logs. Everything else is dropped (allow-list, TDD §23.3). */
const LOGGED_HEADERS = ["user-agent", "content-type", "content-length", "x-request-id", "idempotency-key"] as const;

/** Removes the query string: query parameters can carry tokens (magic links, signed URLs). */
const stripQuery = (url: string): string => url.split("?")[0] ?? url;

export function loggerOptions(config: Pick<Config, "service" | "deployEnv" | "version" | "logLevel">): LoggerOptions {
  return {
    level: config.logLevel,
    base: { service: config.service, env: config.deployEnv, version: config.version },
    messageKey: "msg",
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: [...REDACT_PATHS], censor: REDACT_CENSOR },
    serializers: {
      req(req: SerializedRequest) {
        const headers: Record<string, unknown> = {};
        for (const h of LOGGED_HEADERS) if (req.headers?.[h] !== undefined) headers[h] = req.headers[h];
        return { method: req.method, url: stripQuery(req.url), route: req.routeOptions?.url, headers };
      },
      res(res: { statusCode: number }) {
        return { statusCode: res.statusCode };
      },
      err(err: Error) {
        const out = pino.stdSerializers.err(err);
        return { ...out, message: scrubText(out.message), ...(out.stack ? { stack: scrubText(out.stack) } : {}) };
      },
    },
    // Sensitive fields are censored at any depth, and contacts in other strings masked (TDD §23.3).
    formatters: { log: (obj) => redactDeep(obj) as Record<string, unknown> },
    hooks: {
      // Emails, phone and card numbers written into a message are masked (TDD §23.3).
      logMethod(args, method) {
        method.apply(this, args.map((a) => (typeof a === "string" ? scrubText(a) : a)) as Parameters<typeof method>);
      },
    },
  };
}

export function createLogger(config: Config, destination?: DestinationStream): Logger {
  const options = loggerOptions(config);
  if (destination) return pino(options, destination);
  if (config.env === "development") {
    return pino({ ...options, transport: { target: "pino-pretty", options: { singleLine: true } } });
  }
  return pino(options);
}
