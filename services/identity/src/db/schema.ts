// Drizzle tables for the rally_identity schema (TDD §6). After a change: pnpm --filter @rally/identity db:generate,
// review and commit the SQL in drizzle/; it is applied when the service starts.
import { sql } from "drizzle-orm";
import { bigserial, char, index, uniqueIndex, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/** A person who can sign in. Agencies (tenants) are linked through memberships (team ticket). */
export const users = pgTable("users", {
  id: char("id", { length: 26 }).primaryKey(),
  /** Stored lower-cased; unique across Rally. */
  email: varchar("email", { length: 254 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  /** argon2id (PHC string); null for users who only sign in with Google. */
  passwordHash: varchar("password_hash", { length: 200 }),
  emailVerifiedAt: at("email_verified_at"),
  /** The language the user picked on My account: en or bn. Emails will follow it. */
  language: varchar("language", { length: 5 }).notNull().default("en"),
  createdAt: at("created_at").notNull().defaultNow(),
});

/** One-use links sent by email: verify the address (24 h) or reset the password (1 h). Hash only. */
export const emailTokens = pgTable(
  "email_tokens",
  {
    id: char("id", { length: 26 }).primaryKey(),
    userId: char("user_id", { length: 26 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** verify-email or reset-password */
    purpose: varchar("purpose", { length: 20 }).notNull(),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    createdAt: at("created_at").notNull().defaultNow(),
    expiresAt: at("expires_at").notNull(),
    usedAt: at("used_at"),
  },
  (t) => [index("email_tokens_user").on(t.userId)],
);

/**
 * One sign-in on one device: the family of its refresh tokens (TDD §17.1). Revoking it signs that
 * device out; reuse of an old refresh token revokes it too.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: char("id", { length: 26 }).primaryKey(),
    userId: char("user_id", { length: 26 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The agency the session is signed in to, when the user picked one. */
    tenantId: char("tenant_id", { length: 26 }),
    userAgent: varchar("user_agent", { length: 300 }),
    createdAt: at("created_at").notNull().defaultNow(),
    lastUsedAt: at("last_used_at").notNull().defaultNow(),
    /** 30 days after the last refresh. */
    expiresAt: at("expires_at").notNull(),
    revokedAt: at("revoked_at"),
    /** signed-out, revoked-by-user, refresh-reuse */
    revokedReason: varchar("revoked_reason", { length: 40 }),
  },
  (t) => [index("sessions_user").on(t.userId)],
);

/** Refresh tokens: only a SHA-256 hash is kept. Each is used once; a second use is a stolen token. */
export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: char("id", { length: 26 }).primaryKey(),
    sessionId: char("session_id", { length: 26 })
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    createdAt: at("created_at").notNull().defaultNow(),
    expiresAt: at("expires_at").notNull(),
    usedAt: at("used_at"),
  },
  (t) => [index("refresh_tokens_session").on(t.sessionId)],
);

/** Who belongs to which agency (TDD §6). Roles arrive with FR-2.10; until then `role` is the built-in role. */
export const memberships = pgTable(
  "memberships",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    userId: char("user_id", { length: 26 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: varchar("role", { length: 30 }).notNull(),
    /** FR-2.4/2.10: further roles; the member may do what any of their roles may (planner + finance) */
    extraRoles: varchar("extra_roles", { length: 30 })
      .array()
      .notNull()
      .default(sql`'{}'::varchar[]`),
    /** FR-2.4: a suspended member can't sign in to this agency until an owner resumes them */
    suspendedAt: at("suspended_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("memberships_tenant_user").on(t.tenantId, t.userId), index("memberships_user").on(t.userId)],
);

/** Invitations to join an agency (FR-2.4): one-use email link, 7 days, hash only. */
export const invites = pgTable(
  "invites",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    email: varchar("email", { length: 254 }).notNull(),
    role: varchar("role", { length: 30 }).notNull(),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    invitedBy: char("invited_by", { length: 26 }).notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
    expiresAt: at("expires_at").notNull(),
    acceptedAt: at("accepted_at"),
  },
  (t) => [index("invites_tenant").on(t.tenantId)],
);

/** Failed sign-ins, for the lockout (FR-2.9): 10 in 15 minutes for one email or one IP blocks for 15 minutes. */
export const signInFailures = pgTable(
  "sign_in_failures",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    /** The email as typed, lower-cased (it may not have an account) */
    email: varchar("email", { length: 254 }).notNull(),
    ip: varchar("ip", { length: 45 }),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sign_in_failures_email").on(t.email, t.at), index("sign_in_failures_ip").on(t.ip, t.at)],
);

/** This service's copy of each agency's plan, for its user limit (FR-1.2); filled from tenancy's events. */
export const tenantPlans = pgTable("tenant_plans", {
  tenantId: char("tenant_id", { length: 26 }).primaryKey(),
  plan: varchar("plan", { length: 20 }).notNull(),
  /** The agency's status from tenancy; read_only makes access tokens read-only (FR-1.4). */
  status: varchar("status", { length: 20 }).notNull().default("active"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
