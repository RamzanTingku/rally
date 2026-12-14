import type { KeyObject } from "node:crypto";
import { AppError, verifyAccessToken } from "@rally/service-kit";

/** Who a valid access token belongs to. */
export interface Principal {
  userId: string;
  tenantId?: string;
  sessionId?: string;
  /** The member's role in that agency: owner, planner or finance (FR-2.10). */
  role?: string;
  /** Every role when the member holds more than one (FR-2.10). */
  roles?: string[];
  /** The agency is read-only (trial ended unpaid, FR-1.4): only reads, sign-in and billing pass. */
  readOnly?: boolean;
  /** When the token was issued, in epoch seconds. */
  issuedAt?: number;
  permissions: string[];
}

/** Checks an access token. The identity service supplies the real one (JWT with its public keys, TDD §17.1). */
export type AccessTokenVerifier = (token: string) => Promise<Principal>;

/** Used until the identity service issues tokens: every signed-in route is refused. */
export const noSignInYet: AccessTokenVerifier = async () => {
  throw new AppError("unauthenticated", "Sign-in is not available yet");
};

/** Reads `Authorization: Bearer <token>`. */
export function bearerToken(header: string | undefined): string | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  return m?.[1];
}

/**
 * Checks the identity service's access JWT with its public key (TDD §17.1). Permissions come from the
 * roles ticket; until then a signed-in user carries none.
 */
export function jwtVerifier(publicKey: KeyObject): AccessTokenVerifier {
  return async (token) => {
    const c = verifyAccessToken(token, publicKey);
    return {
      userId: c.userId,
      ...(c.tenantId ? { tenantId: c.tenantId } : {}),
      ...(c.sessionId ? { sessionId: c.sessionId } : {}),
      ...(c.role ? { role: c.role } : {}),
      ...(c.roles ? { roles: c.roles } : {}),
      ...(c.readOnly ? { readOnly: true } : {}),
      ...(c.issuedAt ? { issuedAt: c.issuedAt } : {}),
      permissions: [],
    };
  };
}
