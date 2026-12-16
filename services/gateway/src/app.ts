import swaggerUi from "@fastify/swagger-ui";
import type { FastifyInstance } from "fastify";
import { openapiDocument } from "@rally/api-client";
import { AppError, buildServer, signContext, type ServerDeps, isDemoUser } from "@rally/service-kit";
import { bearerToken, jwtVerifier, noSignInYet, type AccessTokenVerifier, type Principal } from "./auth.js";
import type { GatewaySettings } from "./config.js";
import { forward } from "./forward.js";
import { checkLimits, memoryStore, type RateLimitStore } from "./rate-limit.js";
import { ROUTES, routeMatcher, type Route } from "./routes.js";
import { checkDemo, checkReadOnly, checkRole, isDemoAi } from "./roles.js";

/** AI drafts one address may ask for in the public demo. */
const DEMO_AI = { max: 10, windowMs: 3_600_000 };

export interface GatewayDeps extends Omit<ServerDeps, "routes" | "context"> {
  settings: GatewaySettings;
  verifyAccessToken?: AccessTokenVerifier;
  /** When a member's access last changed, in epoch seconds (FR-2.10); tokens issued before it are refused. */
  accessChangedAt?: (tenantId: string, userId: string) => Promise<number>;
  rateLimitStore?: RateLimitStore;
  routes?: Route[];
  fetch?: typeof fetch;
}

/**
 * The one public entry (ADR-018, TDD §2.3): finds the owning service, checks the access token,
 * applies rate limits, and forwards with a 60-second signed context token.
 */
export async function buildGateway(deps: GatewayDeps): Promise<FastifyInstance> {
  const { settings } = deps;
  const match = routeMatcher(deps.routes ?? ROUTES);
  const verify =
    deps.verifyAccessToken ??
    (deps.settings.accessTokenPublicKey ? jwtVerifier(deps.settings.accessTokenPublicKey) : noSignInYet);
  const store = deps.rateLimitStore ?? memoryStore();

  const openapi = openapiDocument();
  const app = await buildServer({
    ...deps,
    // Hop 0 is the connection itself; each trusted hop lets one more x-forwarded-for entry (from the right) count.
    // (Fastify's numeric setting doesn't count this way, so the rule is spelled out.)
    trustProxy: (_address: string, hop: number) => hop < deps.settings.proxyHops,
    openapiDocument: openapi,
    routes: (v1) => {
      // The merged spec of every service (TDD §7.1); public, like the API description it is.
      v1.get("/openapi.json", async () => openapi);

      // Bodies pass through untouched; the owning service parses and validates them.
      v1.removeAllContentTypeParsers();
      v1.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: 10_485_760 }, (_req, body, done) =>
        done(null, body),
      );

      v1.all("/*", async (req, reply) => {
        const path = req.url.slice("/v1".length).split("?")[0] ?? "/";
        const route = match(path);
        if (!route) throw new AppError("not-found", `No route for ${req.method} /v1${path}`);

        let principal: Principal | undefined;
        if (route.access === "user") {
          const token = bearerToken(req.headers.authorization);
          if (!token) throw new AppError("unauthenticated", "Sign in first");
          principal = await verify(token);
          // A role change, suspension or read-only agency applies on the next request (FR-2.10): a token
          // issued before the change is refused, and the app fetches a fresh one. A Redis hiccup lets it pass.
          if (principal.tenantId && principal.issuedAt && deps.accessChangedAt) {
            const changed = await deps.accessChangedAt(principal.tenantId, principal.userId).catch((e: unknown) => {
              req.log.warn({ err: e }, "access-change check failed; request allowed");
              return 0;
            });
            if (principal.issuedAt < changed) {
              reply.header("x-rally-access-changed", "1");
              throw new AppError("unauthenticated", "Your access in this agency changed; get a fresh token");
            }
          }
          checkDemo(principal, req.method, path);
          checkRole(principal.role, req.method, path, principal.roles);
          if (!isDemoAi(principal, req.method, path)) checkReadOnly(principal.readOnly, req.method, path);
        }

        const checks = principal
          ? [
              // Demo visitors share one user, so each session counts by itself.
              {
                key: `user:${isDemoUser(principal.userId) ? principal.sessionId : principal.userId}`,
                limit: settings.limits.user,
              },
              ...(principal.tenantId ? [{ key: `tenant:${principal.tenantId}`, limit: settings.limits.tenant }] : []),
              // The demo is one agency with one daily AI allowance: no single visitor may use it up.
              ...(isDemoAi(principal, req.method, path) ? [{ key: `demo-ai:${req.ip}`, limit: DEMO_AI }] : []),
            ]
          : [{ key: `ip:${req.ip}:${route.service}`, limit: settings.limits.public }];
        try {
          const r = await checkLimits(store, checks);
          reply.header("ratelimit-limit", r.limit);
          reply.header("ratelimit-remaining", r.remaining);
          reply.header("ratelimit-reset", r.resetSeconds);
          if (!r.allowed) {
            reply.header("retry-after", r.resetSeconds);
            req.log.warn({ route: route.path, service: route.service }, "rate limit hit");
            throw new AppError(
              "rate-limited",
              r.resetSeconds > 90
                ? `Too many requests; try again in ${Math.ceil(r.resetSeconds / 60)} minutes`
                : `Too many requests; try again in ${r.resetSeconds} s`,
            );
          }
        } catch (e) {
          if (e instanceof AppError) throw e;
          // Never turn a Redis hiccup into an outage: let the request through and say so.
          req.log.warn({ err: e }, "rate limit store failed; request allowed");
        }

        const baseUrl = settings.services[route.service];
        if (!baseUrl) {
          throw new AppError("provider-error", `The ${route.service} service is not running here`, { status: 503 });
        }

        const traceparent = req.headers.traceparent;
        const contextToken = signContext(
          {
            requestId: req.id,
            ...(principal?.userId ? { userId: principal.userId } : {}),
            ...(principal?.tenantId ? { tenantId: principal.tenantId } : {}),
            ...(principal?.sessionId ? { sessionId: principal.sessionId } : {}),
            ...(principal?.role ? { role: principal.role } : {}),
            ...(principal?.roles ? { roles: principal.roles } : {}),
            permissions: principal?.permissions ?? [],
            ...(typeof traceparent === "string" ? { traceparent } : {}),
          },
          settings.signingKey,
          route.service,
        );
        return forward(req, reply, {
          baseUrl,
          service: route.service,
          contextToken,
          timeoutMs: settings.upstreamTimeoutMs,
          ...(deps.fetch ? { fetch: deps.fetch } : {}),
        });
      });
    },
  });

  // Swagger UI for the merged spec, outside production only (TDD §7.1).
  if (deps.config.env !== "production") {
    await app.register(swaggerUi, { routePrefix: "/docs" });
  }
  return app;
}
