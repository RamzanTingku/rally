import { z } from "zod";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, DEMO_USER_ID, isDemoUser } from "@rally/service-kit";
import type { SessionStore } from "./db/sessions.js";
import type { TokenService } from "./auth/tokens.js";
import type { Accounts } from "./auth/accounts.js";

const TokenPair = z.object({
  accessToken: z.string(),
  /** Left out for the web app, which gets it as an HTTP-only cookie instead (TDD §17.1). */
  refreshToken: z.string().optional(),
  expiresIn: z.number().int(),
});
/** The web app sends no token: it is read from the cookie. */
const RefreshBody = z.object({ refreshToken: z.string().min(20).max(200).optional() });

/** Browsers say `x-rally-client: web`; they get the refresh token as a cookie the page's scripts can't read. */
const COOKIE = "rally_refresh";
const isWeb = (req: FastifyRequest) => req.headers["x-rally-client"] === "web";
const cookieAttrs = (req: FastifyRequest) =>
  `Path=/v1/auth; HttpOnly; SameSite=Strict${req.headers["x-forwarded-proto"] === "https" ? "; Secure" : ""}`;

function readCookie(req: FastifyRequest): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=") || undefined;
  }
  return undefined;
}

function refreshTokenOf(req: FastifyRequest, body: { refreshToken?: string | undefined }): string {
  const t = body.refreshToken ?? readCookie(req);
  if (!t) throw new AppError("unauthenticated", "Refresh token is not valid");
  return t;
}

function sendPair(
  req: FastifyRequest,
  reply: FastifyReply,
  p: { accessToken: string; refreshToken: string; expiresIn: number },
) {
  if (!isWeb(req)) return { accessToken: p.accessToken, refreshToken: p.refreshToken, expiresIn: p.expiresIn };
  reply.header("set-cookie", `${COOKIE}=${p.refreshToken}; Max-Age=${30 * 24 * 3600}; ${cookieAttrs(req)}`);
  return { accessToken: p.accessToken, expiresIn: p.expiresIn };
}
const Session = z.object({
  id: z.string(),
  current: z.boolean(),
  tenantId: z.string().nullable(),
  userAgent: z.string().nullable(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});

const Me = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  /** A visitor of the public demo, who can only look. */
  demo: z.boolean(),
  language: z.string(),
  memberships: z.array(z.object({ tenantId: z.string(), role: z.string() })),
});

function signedIn(req: { rallyContext?: { userId?: string; sessionId?: string } }) {
  const userId = req.rallyContext?.userId;
  if (!userId) throw new AppError("unauthenticated", "Sign in first");
  return { userId, sessionId: req.rallyContext?.sessionId };
}

/** Tokens and sessions (FR-2.7, TDD §17.1). Sign-in routes that start sessions arrive with their tickets. */
export function authRoutes(
  app: FastifyInstance,
  deps: {
    tokens: TokenService;
    store: SessionStore;
    accounts: Accounts;
    /** The public demo's agency, undefined while it is being filled; left out where there is no demo. */
    demoAgency?: () => Promise<string | undefined>;
  },
): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const Email = z.email().max(254);
  const Accepted = z.object({ message: z.string() });

  v1.post(
    "/auth/register",
    {
      schema: {
        tags: ["identity"],
        summary: "Create an account; a confirmation link is emailed",
        body: z.object({ email: Email, password: z.string(), name: z.string().trim().min(1).max(120) }),
        response: { 202: Accepted },
      },
    },
    async (req, reply) => {
      await deps.accounts.register(req.body);
      return reply.code(202).send({ message: "Check your email to confirm your address" });
    },
  );

  v1.post(
    "/auth/verify-email",
    {
      schema: {
        tags: ["identity"],
        summary: "Confirm an email address from the emailed link",
        body: z.object({ token: z.string().min(20).max(200) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      await deps.accounts.verifyEmail(req.body.token);
      return reply.code(204).send(null);
    },
  );

  v1.post(
    "/auth/login",
    {
      schema: {
        tags: ["identity"],
        summary: "Sign in with email and password",
        body: z.object({ email: Email, password: z.string().min(1).max(128) }),
        response: { 200: TokenPair },
      },
    },
    async (req, reply) => {
      const ua = req.headers["user-agent"];
      const pair = await deps.accounts.login({ ...req.body, ...(ua ? { userAgent: ua } : {}), ip: req.ip });
      return sendPair(req, reply, pair);
    },
  );

  const { demoAgency } = deps;
  if (demoAgency) {
    v1.get(
      "/auth/demo",
      {
        schema: {
          tags: ["identity"],
          summary: "Whether the public demo is open here",
          description: "404 where there is no demo, such as the live environment.",
          response: { 200: z.object({ ready: z.boolean() }) },
        },
      },
      async () => ({ ready: Boolean(await demoAgency()) }),
    );
    v1.post(
      "/auth/demo",
      {
        schema: {
          tags: ["identity"],
          summary: "Look around a made-up agency without signing up; nothing can be changed",
          response: { 200: TokenPair },
        },
      },
      async (req, reply) => {
        await deps.store.ensureDemoUser();
        const tenantId = await demoAgency();
        if (!tenantId || !(await deps.store.roleIn(DEMO_USER_ID, tenantId)))
          throw new AppError("provider-error", "The demo is being prepared. Try again in a minute.", { status: 503 });
        const ua = req.headers["user-agent"];
        const pair = await deps.tokens.startSession(DEMO_USER_ID, { tenantId, ...(ua ? { userAgent: ua } : {}) });
        return sendPair(req, reply, pair);
      },
    );
  }

  v1.post(
    "/auth/password/forgot",
    {
      schema: {
        tags: ["identity"],
        summary: "Email a password reset link",
        body: z.object({ email: Email }),
        response: { 202: Accepted },
      },
    },
    async (req, reply) => {
      await deps.accounts.forgotPassword(req.body.email);
      return reply.code(202).send({ message: "If that email has an account, a reset link is on its way" });
    },
  );

  v1.post(
    "/auth/password/reset",
    {
      schema: {
        tags: ["identity"],
        summary: "Choose a new password from a reset link",
        body: z.object({ token: z.string().min(20).max(200), password: z.string() }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      await deps.accounts.resetPassword(req.body.token, req.body.password);
      return reply.code(204).send(null);
    },
  );

  v1.post(
    "/auth/refresh",
    {
      schema: {
        tags: ["identity"],
        summary: "Swap a refresh token for a new access and refresh token",
        description: "Each refresh token works once. Using one twice signs its session out everywhere.",
        body: RefreshBody,
        response: { 200: TokenPair },
      },
    },
    async (req, reply) => sendPair(req, reply, await deps.tokens.refresh(refreshTokenOf(req, req.body))),
  );

  v1.post(
    "/auth/logout",
    { schema: { tags: ["identity"], summary: "Sign out this device", body: RefreshBody, response: { 204: z.null() } } },
    async (req, reply) => {
      signedIn(req);
      await deps.tokens.signOut(refreshTokenOf(req, req.body));
      if (isWeb(req)) reply.header("set-cookie", `${COOKIE}=; Max-Age=0; ${cookieAttrs(req)}`);
      return reply.code(204).send(null);
    },
  );

  v1.get(
    "/auth/me",
    {
      schema: {
        tags: ["identity"],
        summary: "Who is signed in",
        response: {
          200: Me,
        },
      },
    },
    async (req) => {
      const me = signedIn(req);
      const user = await deps.store.findUserById(me.userId);
      if (!user) throw new AppError("unauthenticated", "Sign in first");
      return { ...user, demo: isDemoUser(me.userId), memberships: await deps.store.listMemberships(me.userId) };
    },
  );

  v1.patch(
    "/auth/me",
    {
      schema: {
        tags: ["identity"],
        summary: "Change your name or language (My account)",
        body: z.object({
          name: z.string().trim().min(1).max(120).optional(),
          language: z.enum(["en", "bn"]).optional(),
        }),
        response: { 200: Me },
      },
    },
    async (req) => {
      const me = signedIn(req);
      await deps.store.updateProfile(me.userId, {
        ...(req.body.name !== undefined ? { name: req.body.name } : {}),
        ...(req.body.language !== undefined ? { language: req.body.language } : {}),
      });
      const user = await deps.store.findUserById(me.userId);
      if (!user) throw new AppError("unauthenticated", "Sign in first");
      return { ...user, demo: isDemoUser(me.userId), memberships: await deps.store.listMemberships(me.userId) };
    },
  );

  v1.post(
    "/auth/password",
    {
      schema: {
        tags: ["identity"],
        summary: "Change your password; signs out every other device",
        body: z.object({ currentPassword: z.string().min(1).max(128), newPassword: z.string().max(128) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const me = signedIn(req);
      if (!me.sessionId) throw new AppError("unauthenticated", "Sign in first");
      await deps.accounts.changePassword({
        userId: me.userId,
        sessionId: me.sessionId,
        current: req.body.currentPassword,
        next: req.body.newPassword,
      });
      return reply.code(204).send(null);
    },
  );

  v1.post(
    "/auth/switch-agency",
    {
      schema: {
        tags: ["identity"],
        summary: "Act in one of your agencies: a new access token carrying it",
        body: z.object({ tenantId: z.string().min(1).max(26) }),
        response: { 200: z.object({ accessToken: z.string(), expiresIn: z.number().int() }) },
      },
    },
    async (req) => {
      const me = signedIn(req);
      if (!me.sessionId) throw new AppError("unauthenticated", "Sign in first");
      return deps.tokens.switchTenant(me.userId, me.sessionId, req.body.tenantId);
    },
  );

  v1.get(
    "/auth/sessions",
    {
      schema: {
        tags: ["identity"],
        summary: "Devices signed in to this account",
        response: { 200: z.object({ sessions: z.array(Session) }) },
      },
    },
    async (req) => {
      const me = signedIn(req);
      // Demo visitors share one account: each sees only their own device.
      const rows = (await deps.store.listSessions(me.userId)).filter(
        (s) => !isDemoUser(me.userId) || s.id === me.sessionId,
      );
      return {
        sessions: rows.map((s) => ({
          id: s.id,
          current: s.id === me.sessionId,
          tenantId: s.tenantId,
          userAgent: s.userAgent,
          createdAt: s.createdAt.toISOString(),
          lastUsedAt: s.lastUsedAt.toISOString(),
          expiresAt: s.expiresAt.toISOString(),
        })),
      };
    },
  );

  v1.post(
    "/auth/sessions/sign-out-others",
    {
      schema: {
        tags: ["identity"],
        summary: "Sign out every device except this one",
        response: { 200: z.object({ signedOut: z.number().int() }) },
      },
    },
    async (req) => {
      const me = signedIn(req);
      if (!me.sessionId) throw new AppError("unauthenticated", "Sign in first");
      return { signedOut: await deps.store.revokeOtherSessions(me.userId, me.sessionId, "revoked-by-user") };
    },
  );

  v1.delete(
    "/auth/sessions/:id",
    {
      schema: {
        tags: ["identity"],
        summary: "Sign out one device",
        params: z.object({ id: z.string().length(26) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const me = signedIn(req);
      const ok = await deps.store.revokeSession(req.params.id, "revoked-by-user", me.userId);
      if (!ok) throw new AppError("not-found", "No such session");
      return reply.code(204).send(null);
    },
  );
}
