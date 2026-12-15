import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { hasZodFastifySchemaValidationErrors, isResponseSerializationError } from "fastify-type-provider-zod";
import { problemTypeUri, type Problem, type ProblemType } from "@rally/shared";

const TITLES: Record<ProblemType, string> = {
  validation: "Some fields need attention",
  unauthenticated: "You need to sign in",
  forbidden: "You can't do that",
  "not-found": "Not found",
  conflict: "That clashes with the current state",
  "plan-limit": "Your plan's limit is reached",
  "rate-limited": "Too many requests",
  "provider-error": "An outside service failed",
  "demo-blocked": "Not available in the demo",
  internal: "Something went wrong on our side",
};

const STATUS: Record<ProblemType, number> = {
  validation: 400,
  unauthenticated: 401,
  forbidden: 403,
  "not-found": 404,
  conflict: 409,
  "plan-limit": 402,
  "rate-limited": 429,
  "provider-error": 502,
  "demo-blocked": 403,
  internal: 500,
};

/** An error the API means to show to the client as an RFC 9457 problem (ADR-011). */
export class AppError extends Error {
  readonly type: ProblemType;
  readonly status: number;
  readonly title: string;
  readonly errors: Problem["errors"];

  constructor(type: ProblemType, detail?: string, opts: { status?: number; errors?: Problem["errors"] } = {}) {
    super(detail ?? TITLES[type]);
    this.name = "AppError";
    this.type = type;
    this.status = opts.status ?? STATUS[type];
    this.title = TITLES[type];
    this.errors = opts.errors;
  }
}

export function problem(type: ProblemType, req: FastifyRequest, extra: Partial<Problem> = {}): Problem {
  return {
    type: problemTypeUri(type),
    title: TITLES[type],
    status: STATUS[type],
    instance: req.url.split("?")[0],
    requestId: req.id,
    ...extra,
  };
}

function send(reply: FastifyReply, body: Problem): FastifyReply {
  return reply.status(body.status).type("application/problem+json").send(body);
}

/** The 404 problem for a route that doesn't exist. */
export function notFound(req: FastifyRequest, reply: FastifyReply): FastifyReply {
  return send(reply, problem("not-found", req, { detail: `No route for ${req.method} ${req.url.split("?")[0]}` }));
}

/** Turns every error and unknown route into application/problem+json. */
export function registerErrorHandling(app: FastifyInstance): void {
  app.setNotFoundHandler(notFound);

  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err instanceof AppError) {
      if (err.status >= 500) req.log.error({ err }, "request failed");
      return send(
        reply,
        problem(err.type, req, {
          status: err.status,
          detail: err.message,
          ...(err.errors ? { errors: err.errors } : {}),
        }),
      );
    }

    if (hasZodFastifySchemaValidationErrors(err)) {
      const errors = err.validation.map((v) => ({
        path: [err.validationContext, ...v.instancePath.split("/").filter(Boolean)].join("."),
        message: v.message ?? "Invalid value",
      }));
      return send(
        reply,
        problem("validation", req, {
          // A rule with its own wording ("Check the year of the date") says more than a count.
          detail: err.validation.every((v) => v.keyword === "custom")
            ? [...new Set(errors.map((e) => e.message))].join(". ")
            : `${errors.length} field${errors.length === 1 ? " is" : "s are"} invalid`,
          errors,
        }),
      );
    }

    if (isResponseSerializationError(err)) {
      req.log.error({ err }, "response did not match its schema");
      return send(reply, problem("internal", req));
    }

    // Fastify's own client errors (bad JSON, body too large, unsupported media type…).
    const status = err.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      const type: ProblemType = status === 429 ? "rate-limited" : status === 404 ? "not-found" : "validation";
      return send(reply, problem(type, req, { status, detail: err.message }));
    }

    req.log.error({ err }, "unhandled error");
    // Never leak the message or stack of an unexpected error to the client.
    return send(reply, problem("internal", req));
  });
}
