import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { traceFields } from "./log-fields.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { AppError } from "./errors.js";

/**
 * What the gateway tells a service about a request (TDD §2.3, §17.1). Services trust only this,
 * never the caller's own headers.
 */
export interface RallyContext {
  requestId: string;
  userId?: string;
  tenantId?: string;
  /** The sign-in session the access token belongs to (TDD §17.1). */
  sessionId?: string;
  /** The member's role in the agency: owner, planner or finance (FR-2.10) */
  role?: string;
  /** Every role when the member holds more than one (FR-2.10); use hasRole() to check. */
  roles?: string[];
  permissions: string[];
  /** W3C traceparent, so the service's spans join the gateway's trace. */
  traceparent?: string;
}

/** True when the member holds this role, as their main role or one of several (FR-2.10). */
export const hasRole = (c: Pick<RallyContext, "role" | "roles">, role: string): boolean =>
  c.role === role || (c.roles ?? []).includes(role);

export const CONTEXT_HEADER = "x-rally-context";
export const CONTEXT_TTL_SECONDS = 60;
const ISSUER = "rally-gateway";
/** Clocks on two hosts can differ a little; allow this much either way. */
const CLOCK_SKEW_SECONDS = 5;

interface Claims extends RallyContext {
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

const b64url = (b: Buffer | string): string => Buffer.from(b).toString("base64url");
const HEADER = b64url(JSON.stringify({ alg: "EdDSA", typ: "JWT" }));

/** Reads a PEM key, or a PEM key encoded in base64 (handy for one-line env vars). */
function pemFrom(value: string): string {
  const v = value.trim();
  return v.startsWith("-----BEGIN") ? v : Buffer.from(v, "base64").toString("utf8");
}
export const privateKeyFrom = (value: string): KeyObject => createPrivateKey(pemFrom(value));
export const publicKeyFrom = (value: string): KeyObject => createPublicKey(pemFrom(value));

/** A fresh Ed25519 key pair, for tests and for local development without keys set. */
export function generateContextKeys(): { privateKey: KeyObject; publicKey: KeyObject } {
  return generateKeyPairSync("ed25519");
}

/** Signs a context token for one service. It is valid for 60 seconds. */
export function signContext(ctx: RallyContext, key: KeyObject, audience: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const claims: Claims = { ...ctx, iss: ISSUER, aud: audience, iat, exp: iat + CONTEXT_TTL_SECONDS };
  const input = `${HEADER}.${b64url(JSON.stringify(claims))}`;
  return `${input}.${b64url(sign(null, Buffer.from(input), key))}`;
}

/** Checks a context token. Throws a 401 problem if it is missing, forged, expired or for another service. */
export function verifyContext(
  token: string | undefined,
  key: KeyObject,
  audience: string,
  now = Date.now(),
): RallyContext {
  const fail = (why: string): never => {
    throw new AppError("unauthenticated", `Context token ${why}`);
  };
  if (!token) return fail("is missing");
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== HEADER) return fail("is malformed");
  const [header, payload, signature] = parts as [string, string, string];
  if (!verify(null, Buffer.from(`${header}.${payload}`), key, Buffer.from(signature, "base64url"))) {
    return fail("has a bad signature");
  }
  let c: Claims;
  try {
    c = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Claims;
  } catch {
    return fail("is malformed");
  }
  const t = Math.floor(now / 1000);
  if (c.iss !== ISSUER || c.aud !== audience) return fail("is for another service");
  if (typeof c.exp !== "number" || t > c.exp + CLOCK_SKEW_SECONDS) return fail("has expired");
  if (typeof c.iat !== "number" || c.iat > t + CLOCK_SKEW_SECONDS) return fail("is not valid yet");
  return {
    requestId: c.requestId,
    ...(c.userId ? { userId: c.userId } : {}),
    ...(c.tenantId ? { tenantId: c.tenantId } : {}),
    ...(c.sessionId ? { sessionId: c.sessionId } : {}),
    ...(typeof c.role === "string" ? { role: c.role } : {}),
    ...(Array.isArray(c.roles) ? { roles: c.roles.filter((r): r is string => typeof r === "string") } : {}),
    permissions: Array.isArray(c.permissions) ? c.permissions : [],
    ...(c.traceparent ? { traceparent: c.traceparent } : {}),
  };
}

declare module "fastify" {
  interface FastifyRequest {
    /** Set on every /v1 request of a service that requires a context token. */
    rallyContext?: RallyContext;
  }
}

/** Makes every route in `scope` refuse calls that don't carry a valid context token for this service. */
export function requireContext(scope: FastifyInstance, opts: { publicKey: KeyObject; service: string }): void {
  scope.addHook("onRequest", async (req: FastifyRequest) => {
    const header = req.headers[CONTEXT_HEADER];
    const ctx = verifyContext(typeof header === "string" ? header : undefined, opts.publicKey, opts.service);
    req.rallyContext = ctx;
    // Every later line of this request carries who it is for and which trace it belongs to (TDD §23.3).
    const trace = req.headers.traceparent ? undefined : traceFields(ctx.traceparent);
    req.log = req.log.child({
      ...(ctx.tenantId ? { tenantId: ctx.tenantId } : {}),
      ...(ctx.userId ? { userId: ctx.userId } : {}),
      ...(trace ?? {}),
    });
  });
}
