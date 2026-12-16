import { createHash, randomBytes, type KeyObject } from "node:crypto";
import { ulid } from "ulid";
import { ACCESS_TOKEN_TTL_SECONDS, AppError, isDemoUser, signAccessToken } from "@rally/service-kit";
import type { SessionStore } from "../db/sessions.js";

/** Refresh tokens live 30 days, renewed on each use (TDD §17.1). */
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
  sessionId: string;
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
/** 256 random bits; only its hash is stored. */
const newRefresh = () => {
  const token = randomBytes(32).toString("base64url");
  return { id: ulid(), token, tokenHash: hash(token) };
};

const refused = () => new AppError("unauthenticated", "Refresh token is not valid; sign in again");

/**
 * How long after a refresh its token may be presented again, when the reply never arrived and the
 * newer token was never used: as long as the session lasts. A browser closed mid-refresh (easy while
 * the API wakes up) comes back days later with the old cookie and must stay signed in. Safety comes
 * from the successor being unused: once the real browser uses it, any replay of the old token is reuse.
 */
export const LOST_REPLY_GRACE_MS = REFRESH_TTL_MS;

export function tokenService(store: SessionStore, signingKey: KeyObject, now: () => number = Date.now) {
  // The role in the agency rides in the token, so the gateway can apply role limits (FR-2.10).
  // A role change reaches the user at their next refresh, within 15 minutes.
  const access = async (userId: string, sessionId: string, tenantId: string | null | undefined) => {
    const roles = tenantId ? await store.rolesIn(userId, tenantId) : [];
    const role = roles[0];
    // A read-only agency (FR-1.4) reaches its members at their next refresh, within 15 minutes.
    const readOnly = isDemoUser(userId) || (tenantId ? await store.tenantReadOnly(tenantId) : false);
    return signAccessToken(
      {
        userId,
        sessionId,
        ...(tenantId ? { tenantId } : {}),
        ...(role ? { role } : {}),
        ...(roles.length > 1 ? { roles } : {}),
        ...(readOnly ? { readOnly } : {}),
      },
      signingKey,
      now(),
    );
  };

  return {
    /** A new access token for the same session, now acting in one of the user's agencies. */
    async switchTenant(
      userId: string,
      sessionId: string,
      tenantId: string,
    ): Promise<{ accessToken: string; expiresIn: number }> {
      if (!(await store.setSessionTenant(sessionId, userId, tenantId))) {
        throw new AppError("forbidden", "You are not a member of that agency");
      }
      return { accessToken: await access(userId, sessionId, tenantId), expiresIn: ACCESS_TOKEN_TTL_SECONDS };
    },

    /** Starts a session after a successful sign-in (password, Google or email code tickets). */
    async startSession(userId: string, opts: { tenantId?: string; userAgent?: string } = {}): Promise<TokenPair> {
      const sessionId = ulid();
      const r = newRefresh();
      await store.createSession({
        id: sessionId,
        userId,
        ...opts,
        expiresAt: new Date(now() + REFRESH_TTL_MS),
        refresh: { id: r.id, tokenHash: r.tokenHash },
      });
      return {
        accessToken: await access(userId, sessionId, opts.tenantId),
        refreshToken: r.token,
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        sessionId,
      };
    },

    /**
     * Swaps a refresh token for a new pair. A token that was already used means someone else holds a
     * copy: the whole session (every token of the family) is revoked and both holders must sign in again.
     */
    async refresh(token: string): Promise<TokenPair> {
      const row = await store.findRefresh(hash(token));
      if (!row) throw refused();
      if (row.revokedAt) throw refused();
      if (row.expiresAt.getTime() <= now()) throw refused();
      const next = newRefresh();
      if (row.usedAt) {
        const recovered = await store.rotateAfterLostReply({
          usedId: row.id,
          sessionId: row.sessionId,
          graceMs: LOST_REPLY_GRACE_MS,
          next: { id: next.id, tokenHash: next.tokenHash },
          expiresAt: new Date(now() + REFRESH_TTL_MS),
        });
        if (!recovered) {
          await store.revokeSession(row.sessionId, "refresh-reuse");
          throw new AppError("unauthenticated", "Refresh token was already used; this session has been signed out");
        }
        return {
          accessToken: await access(row.userId, row.sessionId, row.tenantId),
          refreshToken: next.token,
          expiresIn: ACCESS_TOKEN_TTL_SECONDS,
          sessionId: row.sessionId,
        };
      }
      const won = await store.rotate({
        usedId: row.id,
        sessionId: row.sessionId,
        next: { id: next.id, tokenHash: next.tokenHash },
        expiresAt: new Date(now() + REFRESH_TTL_MS),
      });
      if (!won) {
        // Another request used the same token a moment ago: treat it as reuse.
        await store.revokeSession(row.sessionId, "refresh-reuse");
        throw new AppError("unauthenticated", "Refresh token was already used; this session has been signed out");
      }
      return {
        accessToken: await access(row.userId, row.sessionId, row.tenantId),
        refreshToken: next.token,
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        sessionId: row.sessionId,
      };
    },

    /** Signs out the session a refresh token belongs to. Unknown tokens are ignored. */
    async signOut(token: string): Promise<void> {
      const row = await store.findRefresh(hash(token));
      if (row) await store.revokeSession(row.sessionId, "signed-out");
    },
  };
}

export type TokenService = ReturnType<typeof tokenService>;
