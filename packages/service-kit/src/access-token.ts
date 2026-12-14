import { sign, verify, type KeyObject } from "node:crypto";
import { AppError } from "./errors.js";

/** The access JWT (TDD §17.1): EdDSA, 15 minutes, issued by the identity service. */
export interface AccessClaims {
  userId: string;
  tenantId?: string;
  role?: string;
  /** Every role when the member holds more than one, main role first (FR-2.10). */
  roles?: string[];
  plan?: string;
  sessionId?: string;
  /** The agency can only be read, e.g. its trial ended unpaid (FR-1.4); the gateway refuses changes. */
  readOnly?: boolean;
  /** When the token was issued, in epoch seconds; set by verifyAccessToken. */
  issuedAt?: number;
}

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const ISSUER = "rally-identity";
const AUDIENCE = "rally";
const SKEW = 5;
const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const HEADER = b64url(JSON.stringify({ alg: "EdDSA", typ: "JWT" }));

interface Wire {
  iss: string;
  aud: string;
  sub: string;
  tid?: string;
  role?: string;
  rls?: string[];
  plan?: string;
  sid?: string;
  ro?: true;
  iat: number;
  exp: number;
}

/** Signs an access token. The identity service uses this; tests too. */
export function signAccessToken(c: AccessClaims, key: KeyObject, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const wire: Wire = {
    iss: ISSUER,
    aud: AUDIENCE,
    sub: c.userId,
    ...(c.tenantId ? { tid: c.tenantId } : {}),
    ...(c.role ? { role: c.role } : {}),
    ...(c.roles?.length ? { rls: c.roles } : {}),
    ...(c.plan ? { plan: c.plan } : {}),
    ...(c.sessionId ? { sid: c.sessionId } : {}),
    ...(c.readOnly ? { ro: true as const } : {}),
    iat,
    exp: iat + ACCESS_TOKEN_TTL_SECONDS,
  };
  const input = `${HEADER}.${b64url(JSON.stringify(wire))}`;
  return `${input}.${b64url(sign(null, Buffer.from(input), key))}`;
}

/** Checks an access token; throws a 401 problem when it is missing, forged, expired or not Rally's. */
export function verifyAccessToken(token: unknown, key: KeyObject, now = Date.now()): AccessClaims {
  const fail = (why: string): never => {
    throw new AppError("unauthenticated", `Access token ${why}`);
  };
  if (typeof token !== "string" || !token) return fail("is missing");
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== HEADER) return fail("is malformed");
  const [h, p, s] = parts as [string, string, string];
  if (!verify(null, Buffer.from(`${h}.${p}`), key, Buffer.from(s, "base64url"))) return fail("has a bad signature");
  let w: Wire;
  try {
    w = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as Wire;
  } catch {
    return fail("is malformed");
  }
  const t = Math.floor(now / 1000);
  if (w.iss !== ISSUER || w.aud !== AUDIENCE || typeof w.sub !== "string") return fail("is not a Rally access token");
  if (typeof w.exp !== "number" || t > w.exp + SKEW) return fail("has expired");
  if (typeof w.iat !== "number" || w.iat > t + SKEW) return fail("is not valid yet");
  return {
    userId: w.sub,
    ...(w.tid ? { tenantId: w.tid } : {}),
    ...(w.role ? { role: w.role } : {}),
    ...(Array.isArray(w.rls) && w.rls.every((r) => typeof r === "string") ? { roles: w.rls } : {}),
    ...(w.plan ? { plan: w.plan } : {}),
    ...(w.sid ? { sessionId: w.sid } : {}),
    ...(w.ro === true ? { readOnly: true } : {}),
    issuedAt: w.iat,
  };
}

/** Room, cache, job and file keys all carry the tenant (TDD §5.1 rule 4): t:{tenantId}:… */
export const tenantKey = (tenantId: string, ...parts: string[]) => [`t:${tenantId}`, ...parts].join(":");
