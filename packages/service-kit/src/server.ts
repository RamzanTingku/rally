import Fastify, { LogController, type FastifyBaseLogger, type FastifyInstance } from "fastify";
import type { Logger } from "pino";
import swagger from "@fastify/swagger";
import { jsonSchemaTransform, serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import type { KeyObject } from "node:crypto";
import type { Config } from "./config.js";
import { CONTEXT_HEADER, requireContext } from "./context.js";
import { newTraceparent, traceFields } from "./log-fields.js";
import { recordHttp } from "./metrics.js";

const header = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
import { registerIdempotency, type IdempotencyStore } from "./idempotency.js";
import { notFound, registerErrorHandling } from "./errors.js";
import { registerHealthRoutes, type Check } from "./health.js";
import { genRequestId } from "./request-id.js";

export interface ServerDeps {
  config: Config;
  logger: Logger;
  healthChecks: Check[];
  readinessChecks?: Check[];
  /** The service's own routes, registered under /v1 (TDD §7.1). */
  routes?: (v1: FastifyInstance) => Promise<void> | void;
  /**
   * Services behind the gateway pass the gateway's public key: every /v1 route then refuses calls
   * without a valid x-rally-context token for this service. The gateway itself leaves this out.
   */
  context?: { publicKey: KeyObject; service: string };
  /** Serve this document as the OpenAPI spec instead of one built from the app's own routes (the gateway's merged spec). */
  openapiDocument?: Record<string, unknown>;
  /**
   * Which x-forwarded-for entries to believe. Services behind the gateway trust it (the default, true). The
   * gateway faces the internet, so it trusts only its host's own proxies, by count: a caller can't pick its IP.
   */
  trustProxy?: boolean | ((address: string, hop: number) => boolean);
  /** Turns on Idempotency-Key handling for /v1 POSTs (TDD §7.1). */
  idempotency?: { store: IdempotencyStore; service: string };
}

/**
 * Builds a service's Fastify server without listening, so tests can use app.inject().
 * Every service gets the same request ids, logging, problem+json errors and /health and /ready (TDD §2.4).
 * Routes get zod-typed handlers with `app.withTypeProvider<ZodTypeProvider>()`.
 */
export async function buildServer(deps: ServerDeps): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: deps.logger as FastifyBaseLogger,
    genReqId: genRequestId,
    // One line per request, written below, instead of Fastify's two (TDD §23.3).
    logController: new LogController({ requestIdLogLabel: "requestId", disableRequestLogging: true }),
    trustProxy: deps.trustProxy ?? true,
    bodyLimit: 1_048_576,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.addHook("onRequest", async (req) => {
    let trace = traceFields(header(req.headers.traceparent));
    // A request from outside with no trace starts one; it is forwarded with the call (the gateway puts it
    // in the context token). Calls between services carry the gateway's trace in their context token.
    if (!trace && !req.headers[CONTEXT_HEADER]) {
      req.headers.traceparent = newTraceparent();
      trace = traceFields(req.headers.traceparent);
    }
    if (trace) req.log = req.log.child(trace);
  });
  app.addHook("onSend", async (req, reply) => {
    reply.header("x-request-id", req.id);
  });
  // Health checks are polled every few seconds and are not logged (TDD §23.3, "Volume").
  app.addHook("onResponse", async (req, reply) => {
    const route = req.routeOptions.url;
    if (route === "/health" || route === "/ready") return;
    // Unmatched URLs share one tag value: a raw URL would make a new series per probe.
    recordHttp(route ?? "(no route)", req.method, reply.statusCode, reply.elapsedTime);
    req.log.info(
      {
        method: req.method,
        route: route ?? "(no route)",
        statusCode: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
      },
      "request completed",
    );
  });

  // Each service's OpenAPI document comes from its zod schemas (TDD §7.1). Internal calls and health
  // checks stay out of it; app.swagger() returns it once the app is ready.
  await app.register(
    swagger,
    deps.openapiDocument
      ? { mode: "static", specification: { document: deps.openapiDocument as never } }
      : {
          openapi: {
            openapi: "3.1.0",
            info: { title: deps.config.service, version: deps.config.version },
          },
          transform: (input) => {
            const out = jsonSchemaTransform(input);
            const hidden = !input.url.startsWith("/v1/") || input.url.startsWith("/v1/internal/");
            return hidden ? { ...out, schema: { ...out.schema, hide: true } } : out;
          },
        },
  );

  registerErrorHandling(app);
  registerHealthRoutes(app, {
    environment: deps.config.rallyEnv,
    version: deps.config.version,
    healthChecks: deps.healthChecks,
    readinessChecks: deps.readinessChecks ?? [],
  });

  await app.register(
    async (v1) => {
      if (deps.context) {
        requireContext(v1, deps.context);
        // Unknown /v1 paths also need the token first, so outsiders can't probe which routes exist.
        v1.setNotFoundHandler(notFound);
      }
      if (deps.idempotency) registerIdempotency(v1, deps.idempotency);
      await deps.routes?.(v1);
    },
    { prefix: "/v1" },
  );

  return app;
}
