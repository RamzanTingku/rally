import { AppError } from "@rally/service-kit";

/** Who a valid access token belongs to. */
export interface Principal {
  userId: string;
  tenantId?: string;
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
