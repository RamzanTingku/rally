import { and, desc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { DEMO_EMAIL, DEMO_USER_ID } from "@rally/service-kit";
import { createDb, withTransaction, type DbPool } from "@rally/service-kit/db";
import { emailTokens, memberships, refreshTokens, sessions, users, tenantPlans } from "./schema.js";

/** Data access for users, sessions and refresh tokens. The only module that touches these tables. */
export function sessionStore(pool: DbPool) {
  const db = createDb(pool);
  return {
    async createUser(u: { id: string; email: string; name: string; passwordHash?: string }): Promise<void> {
      await db.insert(users).values({ ...u, email: u.email.trim().toLowerCase() });
    },

    /** The one account every demo visitor uses. It has no password, so nobody can sign in to it. */
    async ensureDemoUser(): Promise<void> {
      await db
        .insert(users)
        .values({ id: DEMO_USER_ID, email: DEMO_EMAIL, name: "Demo Visitor", emailVerifiedAt: new Date() })
        .onConflictDoNothing();
    },

    /** True when the agency can only be read, e.g. its trial ended unpaid (FR-1.4). */
    async tenantReadOnly(tenantId: string): Promise<boolean> {
      const [t] = await db
        .select({ status: tenantPlans.status })
        .from(tenantPlans)
        .where(eq(tenantPlans.tenantId, tenantId));
      return t?.status === "read_only";
    },
    /** Every role the member holds in the agency, main role first (FR-2.10); empty when not an active member. */
    async rolesIn(userId: string, tenantId: string): Promise<string[]> {
      const [m] = await db
        .select({ role: memberships.role, extra: memberships.extraRoles })
        .from(memberships)
        .where(
          and(eq(memberships.userId, userId), eq(memberships.tenantId, tenantId), isNull(memberships.suspendedAt)),
        );
      return m ? [m.role, ...m.extra.filter((r) => r !== m.role)] : [];
    },
    async roleIn(userId: string, tenantId: string): Promise<string | undefined> {
      const [m] = await db
        .select({ role: memberships.role })
        .from(memberships)
        .where(
          and(eq(memberships.userId, userId), eq(memberships.tenantId, tenantId), isNull(memberships.suspendedAt)),
        );
      return m?.role;
    },

    async listMemberships(userId: string) {
      return db
        .select({ tenantId: memberships.tenantId, role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.userId, userId), isNull(memberships.suspendedAt)))
        .orderBy(memberships.createdAt);
    },

    /** Points a live session at one of the user's agencies; false if they aren't a member. */
    async setSessionTenant(sessionId: string, userId: string, tenantId: string): Promise<boolean> {
      const [member] = await db
        .select({ id: memberships.id })
        .from(memberships)
        .where(
          and(eq(memberships.userId, userId), eq(memberships.tenantId, tenantId), isNull(memberships.suspendedAt)),
        );
      if (!member) return false;
      const rows = await db
        .update(sessions)
        .set({ tenantId })
        .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt)))
        .returning({ id: sessions.id });
      return rows.length > 0;
    },

    async findUserById(id: string) {
      const [row] = await db
        .select({ id: users.id, email: users.email, name: users.name, language: users.language })
        .from(users)
        .where(eq(users.id, id));
      return row;
    },

    async passwordHashOf(userId: string): Promise<string | null | undefined> {
      const [row] = await db.select({ h: users.passwordHash }).from(users).where(eq(users.id, userId));
      return row?.h;
    },

    async updateProfile(userId: string, p: { name?: string; language?: string }): Promise<void> {
      if (p.name === undefined && p.language === undefined) return;
      await db
        .update(users)
        .set({
          ...(p.name !== undefined ? { name: p.name } : {}),
          ...(p.language !== undefined ? { language: p.language } : {}),
        })
        .where(eq(users.id, userId));
    },

    /** Failed sign-ins in the last 15 minutes for this email and for this IP (FR-2.9). */
    async recentSignInFailures(email: string, ip: string | null): Promise<{ email: number; ip: number }> {
      const { rows } = await pool.query<{ by_email: string; by_ip: string }>(
        `SELECT (SELECT count(*) FROM sign_in_failures WHERE email = $1 AND at > now() - interval '15 minutes') AS by_email,
                (SELECT count(*) FROM sign_in_failures WHERE $2::text IS NOT NULL AND ip = $2
                   AND at > now() - interval '15 minutes') AS by_ip`,
        [email, ip],
      );
      return { email: Number(rows[0]!.by_email), ip: Number(rows[0]!.by_ip) };
    },

    /** Notes a failed sign-in; rows older than a day are cleared on the way. */
    async recordSignInFailure(email: string, ip: string | null): Promise<void> {
      await pool.query("INSERT INTO sign_in_failures (email, ip) VALUES ($1, $2)", [email, ip]);
      await pool.query("DELETE FROM sign_in_failures WHERE at < now() - interval '1 day'");
    },

    /** A good sign-in wipes the slate for that email. */
    async clearSignInFailures(email: string): Promise<void> {
      await pool.query("DELETE FROM sign_in_failures WHERE email = $1", [email]);
    },

    async findUserByEmail(email: string) {
      const [row] = await db
        .select({
          id: users.id,
          name: users.name,
          passwordHash: users.passwordHash,
          emailVerifiedAt: users.emailVerifiedAt,
        })
        .from(users)
        .where(eq(users.email, email.trim().toLowerCase()));
      return row;
    },

    async createEmailToken(t: {
      id: string;
      userId: string;
      purpose: EmailPurpose;
      tokenHash: string;
      expiresAt: Date;
    }) {
      await db.insert(emailTokens).values(t);
    },

    /** Uses a live, unused token once. Returns its user, or undefined when it is unknown, used or expired. */
    async useEmailToken(tokenHash: string, purpose: EmailPurpose): Promise<string | undefined> {
      const [row] = await db
        .update(emailTokens)
        .set({ usedAt: sql`now()` })
        .where(
          and(
            eq(emailTokens.tokenHash, tokenHash),
            eq(emailTokens.purpose, purpose),
            isNull(emailTokens.usedAt),
            gt(emailTokens.expiresAt, sql`now()`),
          ),
        )
        .returning({ userId: emailTokens.userId });
      return row?.userId;
    },

    async markEmailVerified(userId: string): Promise<void> {
      await db
        .update(users)
        .set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` })
        .where(eq(users.id, userId));
    },

    async setPassword(userId: string, passwordHash: string): Promise<void> {
      await db.update(users).set({ passwordHash }).where(eq(users.id, userId));
    },

    /** Signs the user out on every device but one (My account → "Sign out everywhere else"). Returns how many. */
    async revokeOtherSessions(userId: string, keepSessionId: string, reason: string): Promise<number> {
      const rows = await db
        .update(sessions)
        .set({ revokedAt: sql`now()`, revokedReason: reason })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), ne(sessions.id, keepSessionId)))
        .returning({ id: sessions.id });
      return rows.length;
    },

    /** Signs a user out everywhere (after a password reset). */
    async revokeAllSessions(userId: string, reason: string): Promise<void> {
      await db
        .update(sessions)
        .set({ revokedAt: sql`now()`, revokedReason: reason })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
    },

    async createSession(s: {
      id: string;
      userId: string;
      tenantId?: string;
      userAgent?: string;
      expiresAt: Date;
      refresh: { id: string; tokenHash: string };
    }): Promise<void> {
      await withTransaction(pool, async (tx) => {
        const t = createDb(tx);
        await t.insert(sessions).values({
          id: s.id,
          userId: s.userId,
          tenantId: s.tenantId ?? null,
          userAgent: s.userAgent?.slice(0, 300) ?? null,
          expiresAt: s.expiresAt,
        });
        await t
          .insert(refreshTokens)
          .values({ id: s.refresh.id, sessionId: s.id, tokenHash: s.refresh.tokenHash, expiresAt: s.expiresAt });
      });
    },

    async findRefresh(tokenHash: string) {
      const [row] = await db
        .select({
          id: refreshTokens.id,
          usedAt: refreshTokens.usedAt,
          expiresAt: refreshTokens.expiresAt,
          sessionId: sessions.id,
          userId: sessions.userId,
          tenantId: sessions.tenantId,
          revokedAt: sessions.revokedAt,
        })
        .from(refreshTokens)
        .innerJoin(sessions, eq(sessions.id, refreshTokens.sessionId))
        .where(eq(refreshTokens.tokenHash, tokenHash));
      return row;
    },

    /**
     * Uses one refresh token and stores its successor, in one transaction. Returns false when the token
     * had already been used: two calls racing with the same token can't both win.
     */
    async rotate(r: { usedId: string; sessionId: string; next: { id: string; tokenHash: string }; expiresAt: Date }) {
      return withTransaction(pool, async (tx) => {
        const t = createDb(tx);
        const used = await t
          .update(refreshTokens)
          .set({ usedAt: sql`now()` })
          .where(and(eq(refreshTokens.id, r.usedId), isNull(refreshTokens.usedAt)))
          .returning({ id: refreshTokens.id });
        if (used.length === 0) return false;
        await t
          .insert(refreshTokens)
          .values({ id: r.next.id, sessionId: r.sessionId, tokenHash: r.next.tokenHash, expiresAt: r.expiresAt });
        await t
          .update(sessions)
          .set({ lastUsedAt: sql`now()`, expiresAt: r.expiresAt })
          .where(eq(sessions.id, r.sessionId));
        return true;
      });
    },

    /**
     * The reply to a refresh can be lost (the page was closed or navigated mid-request), leaving the
     * browser with the token it just used. Within `graceMs` of that use, and only while the successor
     * has never been used, the old token may rotate once more: the undelivered successor is retired
     * and a new one stored. Returns false when that doesn't hold (then it is real reuse).
     */
    async rotateAfterLostReply(r: {
      usedId: string;
      sessionId: string;
      graceMs: number;
      next: { id: string; tokenHash: string };
      expiresAt: Date;
    }) {
      return withTransaction(pool, async (tx) => {
        const recent = await tx.query(
          `SELECT 1 FROM refresh_tokens
           WHERE id = $1 AND used_at > now() - make_interval(secs => $2::double precision / 1000)
           FOR UPDATE`,
          [r.usedId, r.graceMs],
        );
        if (!recent.rowCount) return false;
        // The successor: issued by that very use (rotation stamps both with the same transaction time).
        // Deleted, not marked used: it never reached the browser, and a used copy would itself qualify
        // as "the newest predecessor" and could be replayed.
        const retired = await tx.query(
          `DELETE FROM refresh_tokens
           WHERE session_id = $1 AND used_at IS NULL
             AND created_at = (SELECT used_at FROM refresh_tokens WHERE id = $2)
           RETURNING id`,
          [r.sessionId, r.usedId],
        );
        if (retired.rowCount !== 1) return false;
        await tx.query("INSERT INTO refresh_tokens (id, session_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)", [
          r.next.id,
          r.sessionId,
          r.next.tokenHash,
          r.expiresAt,
        ]);
        await tx.query("UPDATE sessions SET last_used_at = now(), expires_at = $2 WHERE id = $1", [
          r.sessionId,
          r.expiresAt,
        ]);
        return true;
      });
    },

    /** Revokes a session (the whole refresh-token family). Returns false if it was not the user's or already gone. */
    async revokeSession(sessionId: string, reason: string, userId?: string): Promise<boolean> {
      const rows = await db
        .update(sessions)
        .set({ revokedAt: sql`now()`, revokedReason: reason })
        .where(
          and(eq(sessions.id, sessionId), isNull(sessions.revokedAt), ...(userId ? [eq(sessions.userId, userId)] : [])),
        )
        .returning({ id: sessions.id });
      return rows.length > 0;
    },

    /** The user's live sessions, most recently used first. */
    async listSessions(userId: string) {
      return db
        .select({
          id: sessions.id,
          tenantId: sessions.tenantId,
          userAgent: sessions.userAgent,
          createdAt: sessions.createdAt,
          lastUsedAt: sessions.lastUsedAt,
          expiresAt: sessions.expiresAt,
        })
        .from(sessions)
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, sql`now()`)))
        .orderBy(desc(sessions.lastUsedAt));
    },
  };
}

export type EmailPurpose = "verify-email" | "reset-password";

export type SessionStore = ReturnType<typeof sessionStore>;
