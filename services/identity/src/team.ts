import { createHash, randomBytes } from "node:crypto";
import { ulid } from "ulid";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, checkPlanLimit } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import type { Mailer } from "./mail.js";
import { assertGoodPassword, checkPassword, hashPassword, type BreachCheck } from "./auth/passwords.js";

/** Built-in roles for the MVP (SRS §3.2): the owner runs everything; planners sell and plan; finance runs money. */
export const ROLES = ["owner", "planner", "finance"] as const;
const INVITE_DAYS = 7;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");

/** Team and invitations (FR-2.4): list members, invite by email with a role, change a role, remove. */
export function teamRoutes(
  app: FastifyInstance,
  d: {
    pool: DbPool;
    mail: Mailer;
    appUrl: string;
    breached: BreachCheck;
    now?: () => number;
    /** Makes the member's older access tokens stop working on their next request (FR-2.10). */
    accessChanged?: (tenantId: string, userId?: string) => Promise<void>;
  },
): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const now = d.now ?? Date.now;
  const Role = z.enum(ROLES);

  /** The caller and their role in the agency they act in. */
  async function me(req: { rallyContext?: { userId?: string; tenantId?: string } }) {
    const userId = req.rallyContext?.userId;
    const tenantId = req.rallyContext?.tenantId;
    if (!userId) throw new AppError("unauthenticated", "Sign in first");
    if (!tenantId) throw new AppError("forbidden", "Choose an agency first");
    const { rows } = await d.pool.query<{ role: string }>(
      "SELECT role FROM memberships WHERE tenant_id = $1 AND user_id = $2 AND suspended_at IS NULL",
      [tenantId, userId],
    );
    if (!rows[0]) throw new AppError("forbidden", "You are not a member of this agency");
    return { userId, tenantId, role: rows[0].role };
  }
  async function owner(req: Parameters<typeof me>[0]) {
    const m = await me(req);
    if (m.role !== "owner") throw new AppError("forbidden", "Only an owner can manage the team");
    return m;
  }
  async function owners(tenantId: string) {
    const { rows } = await d.pool.query<{ n: string }>(
      "SELECT count(*) AS n FROM memberships WHERE tenant_id = $1 AND role = 'owner' AND suspended_at IS NULL",
      [tenantId],
    );
    return Number(rows[0]!.n);
  }

  const Member = z.object({
    userId: z.string(),
    name: z.string(),
    email: z.string(),
    role: z.string(),
    /** Every role, main role first (FR-2.10). */
    roles: z.array(z.string()),
    you: z.boolean(),
    suspended: z.boolean(),
  });
  const Invite = z.object({ id: z.string(), email: z.string(), role: z.string(), expiresAt: z.string() });

  v1.get(
    "/team",
    {
      schema: {
        tags: ["identity"],
        summary: "The agency's members and open invitations",
        response: { 200: z.object({ members: z.array(Member), invites: z.array(Invite), myRole: z.string() }) },
      },
    },
    async (req) => {
      const m = await me(req);
      const members = await d.pool.query<{
        user_id: string;
        name: string;
        email: string;
        role: string;
        extra_roles: string[];
        suspended: boolean;
      }>(
        `SELECT m.user_id, u.name, u.email, m.role, m.extra_roles, m.suspended_at IS NOT NULL AS suspended FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.tenant_id = $1 ORDER BY m.created_at`,
        [m.tenantId],
      );
      const invites = await d.pool.query<{ id: string; email: string; role: string; expires_at: Date }>(
        `SELECT id, email, role, expires_at FROM invites
         WHERE tenant_id = $1 AND accepted_at IS NULL AND expires_at > now() ORDER BY created_at`,
        [m.tenantId],
      );
      return {
        myRole: m.role,
        members: members.rows.map((r) => ({
          userId: r.user_id,
          name: r.name,
          email: r.email,
          role: r.role,
          roles: [r.role, ...r.extra_roles.filter((x) => x !== r.role)],
          you: r.user_id === m.userId,
          suspended: r.suspended,
        })),
        invites: invites.rows.map((r) => ({
          id: r.id,
          email: r.email,
          role: r.role,
          expiresAt: r.expires_at.toISOString(),
        })),
      };
    },
  );

  v1.post(
    "/team/invites",
    {
      schema: {
        tags: ["identity"],
        summary: "Invite someone by email with a role; the link works once, for 7 days",
        body: z.object({ email: z.email().max(254), role: Role }),
        response: { 201: Invite },
      },
    },
    async (req, reply) => {
      const m = await owner(req);
      const email = req.body.email.trim().toLowerCase();
      const already = await d.pool.query(
        "SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = $1 AND u.email = $2",
        [m.tenantId, email],
      );
      if (already.rows[0]) throw new AppError("conflict", "This person is already in your team");
      // The plan's user limit (FR-1.2): active members plus open invitations (one to this email is replaced).
      const seats = await d.pool.query<{ n: string }>(
        `SELECT (SELECT count(*) FROM memberships WHERE tenant_id = $1 AND suspended_at IS NULL)
              + (SELECT count(*) FROM invites WHERE tenant_id = $1 AND accepted_at IS NULL
                   AND expires_at > now() AND email <> $2) AS n`,
        [m.tenantId, email],
      );
      await checkPlanLimit(
        d.pool,
        m.tenantId,
        "users",
        Number(seats.rows[0]!.n),
        (max, plan) =>
          `Your ${plan} plan has room for ${max} people, counting open invitations. Remove someone, or upgrade.`,
      );
      const inviter = await d.pool.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [m.userId]);
      const token = randomBytes(32).toString("base64url");
      const id = ulid();
      const expiresAt = new Date(now() + INVITE_DAYS * 24 * 3600_000);
      // A new invite to the same email replaces the old one.
      await d.pool.query("DELETE FROM invites WHERE tenant_id = $1 AND email = $2 AND accepted_at IS NULL", [
        m.tenantId,
        email,
      ]);
      await d.pool.query(
        `INSERT INTO invites (id, tenant_id, email, role, token_hash, invited_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, m.tenantId, email, req.body.role, hash(token), m.userId, expiresAt],
      );
      await d.mail({
        to: email,
        subject: `${inviter.rows[0]?.name ?? "Your team"} invited you to Rally`,
        text:
          `You're invited to join their event agency on Rally as ${req.body.role}.\n\n` +
          `Open this link to join (it works once, for ${INVITE_DAYS} days):\n\n${d.appUrl}/join?token=${token}\n`,
      });
      return reply.code(201).send({ id, email, role: req.body.role, expiresAt: expiresAt.toISOString() });
    },
  );

  v1.delete(
    "/team/invites/:id",
    {
      schema: {
        tags: ["identity"],
        summary: "Cancel an invitation",
        params: z.object({ id: z.string().length(26) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const m = await owner(req);
      await d.pool.query("DELETE FROM invites WHERE tenant_id = $1 AND id = $2 AND accepted_at IS NULL", [
        m.tenantId,
        req.params.id,
      ]);
      return reply.code(204).send(null);
    },
  );

  v1.put(
    "/team/members/:userId",
    {
      schema: {
        tags: ["identity"],
        summary: "Change a member's roles",
        description:
          "Send `roles` to give several (FR-2.10): the member may do what any of them allows. Owner can't be combined. `role` alone still works.",
        params: z.object({ userId: z.string().length(26) }),
        body: z
          .object({ role: Role.optional(), roles: z.array(Role).min(1).max(3).optional() })
          .refine((b) => b.role || b.roles, "Give role or roles"),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const m = await owner(req);
      const cur = await d.pool.query<{ role: string }>(
        "SELECT role FROM memberships WHERE tenant_id = $1 AND user_id = $2",
        [m.tenantId, req.params.userId],
      );
      if (!cur.rows[0]) throw new AppError("not-found", "No such member");
      const roles = [...new Set(req.body.roles ?? [req.body.role!])];
      if (roles.includes("owner") && roles.length > 1)
        throw new AppError("validation", "An owner can already do everything; give owner on its own");
      const [main, ...extra] = roles as [string, ...string[]];
      if (cur.rows[0].role === "owner" && main !== "owner" && (await owners(m.tenantId)) < 2)
        throw new AppError("conflict", "The agency needs at least one owner");
      await d.pool.query("UPDATE memberships SET role = $3, extra_roles = $4 WHERE tenant_id = $1 AND user_id = $2", [
        m.tenantId,
        req.params.userId,
        main,
        extra,
      ]);
      await d.accessChanged?.(m.tenantId, req.params.userId);
      return reply.code(204).send(null);
    },
  );

  v1.delete(
    "/team/members/:userId",
    {
      schema: {
        tags: ["identity"],
        summary: "Remove someone from the team",
        params: z.object({ userId: z.string().length(26) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const m = await owner(req);
      const cur = await d.pool.query<{ role: string }>(
        "SELECT role FROM memberships WHERE tenant_id = $1 AND user_id = $2",
        [m.tenantId, req.params.userId],
      );
      if (!cur.rows[0]) throw new AppError("not-found", "No such member");
      if (cur.rows[0].role === "owner" && (await owners(m.tenantId)) < 2)
        throw new AppError("conflict", "The agency needs at least one owner");
      await d.pool.query("DELETE FROM memberships WHERE tenant_id = $1 AND user_id = $2", [
        m.tenantId,
        req.params.userId,
      ]);
      // Their sessions in this agency end now.
      await d.pool.query(
        "UPDATE sessions SET revoked_at = now(), revoked_reason = 'removed-from-team' WHERE user_id = $1 AND tenant_id = $2 AND revoked_at IS NULL",
        [req.params.userId, m.tenantId],
      );
      await d.accessChanged?.(m.tenantId, req.params.userId);
      return reply.code(204).send(null);
    },
  );

  for (const action of ["suspend", "resume"] as const) {
    v1.post(
      `/team/members/:userId/${action}`,
      {
        schema: {
          tags: ["identity"],
          summary:
            action === "suspend"
              ? "Suspend a member: they are signed out of this agency and can't come back until resumed"
              : "Let a suspended member sign in to this agency again",
          params: z.object({ userId: z.string().length(26) }),
          response: { 204: z.null() },
        },
      },
      async (req, reply) => {
        const m = await owner(req);
        if (req.params.userId === m.userId) throw new AppError("conflict", "You can't suspend yourself");
        const cur = await d.pool.query<{ role: string }>(
          "SELECT role FROM memberships WHERE tenant_id = $1 AND user_id = $2",
          [m.tenantId, req.params.userId],
        );
        if (!cur.rows[0]) throw new AppError("not-found", "No such member");
        if (action === "suspend" && cur.rows[0].role === "owner" && (await owners(m.tenantId)) < 2)
          throw new AppError("conflict", "The agency needs at least one owner");
        await d.pool.query(
          `UPDATE memberships SET suspended_at = ${action === "suspend" ? "COALESCE(suspended_at, now())" : "NULL"}
           WHERE tenant_id = $1 AND user_id = $2`,
          [m.tenantId, req.params.userId],
        );
        if (action === "suspend") {
          await d.pool.query(
            "UPDATE sessions SET revoked_at = now(), revoked_reason = 'suspended' WHERE user_id = $1 AND tenant_id = $2 AND revoked_at IS NULL",
            [req.params.userId, m.tenantId],
          );
          await d.accessChanged?.(m.tenantId, req.params.userId);
        }
        return reply.code(204).send(null);
      },
    );
  }

  const tokenParams = z.object({ token: z.string().min(20).max(100) });
  async function openInvite(token: string) {
    const { rows } = await d.pool.query<{ id: string; tenant_id: string; email: string; role: string }>(
      "SELECT id, tenant_id, email, role FROM invites WHERE token_hash = $1 AND accepted_at IS NULL AND expires_at > now()",
      [hash(token)],
    );
    if (!rows[0]) throw new AppError("not-found", "This invitation is not valid or has expired");
    return rows[0];
  }

  v1.get(
    "/public/invites/:token",
    {
      schema: {
        tags: ["identity"],
        summary: "What an invitation is for, and whether the email already has an account",
        params: tokenParams,
        response: { 200: z.object({ email: z.string(), role: z.string(), hasAccount: z.boolean() }) },
      },
    },
    async (req) => {
      const inv = await openInvite(req.params.token);
      const u = await d.pool.query("SELECT 1 FROM users WHERE email = $1", [inv.email]);
      return { email: inv.email, role: inv.role, hasAccount: Boolean(u.rows[0]) };
    },
  );

  v1.post(
    "/public/invites/:token/accept",
    {
      schema: {
        tags: ["identity"],
        summary: "Join the agency: new people choose a name and password; existing accounts confirm their password",
        params: tokenParams,
        body: z.object({ name: z.string().trim().min(1).max(100).optional(), password: z.string().min(1).max(200) }),
        response: { 200: z.object({ email: z.string() }) },
      },
    },
    async (req) => {
      const inv = await openInvite(req.params.token);
      const found = await d.pool.query<{ id: string; password_hash: string | null }>(
        "SELECT id, password_hash FROM users WHERE email = $1",
        [inv.email],
      );
      let userId = found.rows[0]?.id;
      if (userId) {
        if (!(await checkPassword(found.rows[0]!.password_hash ?? undefined, req.body.password)))
          throw new AppError("unauthenticated", "Password is wrong");
      } else {
        if (!req.body.name) throw new AppError("validation", "Tell us your name");
        await assertGoodPassword(req.body.password, d.breached);
        userId = ulid();
        // Opening the emailed link proves the address.
        await d.pool.query(
          "INSERT INTO users (id, email, name, password_hash, email_verified_at) VALUES ($1, $2, $3, $4, now())",
          [userId, inv.email, req.body.name, await hashPassword(req.body.password)],
        );
      }
      await d.pool.query(
        `INSERT INTO memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, user_id) DO NOTHING`,
        [ulid(), inv.tenant_id, userId, inv.role],
      );
      await d.pool.query("UPDATE invites SET accepted_at = now() WHERE id = $1", [inv.id]);
      return { email: inv.email };
    },
  );
}
