import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { SessionStore } from "./db/sessions.js";
import type { TokenService } from "./auth/tokens.js";

const TokenPair = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresIn: z.number().int(),
});
const RefreshBody = z.object({ refreshToken: z.string().min(20).max(200) });
const Session = z.object({
  id: z.string(),
  current: z.boolean(),
  tenantId: z.string().nullable(),
  userAgent: z.string().nullable(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});

function signedIn(req: { rallyContext?: { userId?: string; sessionId?: string } }) {
  const userId = req.rallyContext?.userId;
  if (!userId) throw new AppError("unauthenticated", "Sign in first");
  return { userId, sessionId: req.rallyContext?.sessionId };
}

/** Tokens and sessions (FR-2.7, TDD §17.1). Sign-in routes that start sessions arrive with their tickets. */
export function authRoutes(app: FastifyInstance, deps: { tokens: TokenService; store: SessionStore }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();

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
    async (req) => {
      const { accessToken, refreshToken, expiresIn } = await deps.tokens.refresh(req.body.refreshToken);
      return { accessToken, refreshToken, expiresIn };
    },
  );

  v1.post(
    "/auth/logout",
    { schema: { tags: ["identity"], summary: "Sign out this device", body: RefreshBody, response: { 204: z.null() } } },
    async (req, reply) => {
      signedIn(req);
      await deps.tokens.signOut(req.body.refreshToken);
      return reply.code(204).send(null);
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
      const rows = await deps.store.listSessions(me.userId);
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
