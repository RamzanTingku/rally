import type { FastifyInstance } from "fastify";
import { AppError, buildServer, signContext, type ServerDeps } from "@rally/service-kit";
import { bearerToken, noSignInYet, type AccessTokenVerifier, type Principal } from "./auth.js";
import type { GatewaySettings } from "./config.js";
import { forward } from "./forward.js";
import { checkLimits, memoryStore, type RateLimitStore } from "./rate-limit.js";
import { ROUTES, routeMatcher, type Route } from "./routes.js";

export interface GatewayDeps extends Omit<ServerDeps, "routes" | "context"> {
  settings: GatewaySettings;
  verifyAccessToken?: AccessTokenVerifier;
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
  const verify = deps.verifyAccessToken ?? noSignInYet;
  const store = deps.rateLimitStore ?? memoryStore();

  return buildServer({
    ...deps,
    routes: (v1) => {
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
        }

        const checks = principal
          ? [
              { key: `user:${principal.userId}`, limit: settings.limits.user },
              ...(principal.tenantId ? [{ key: `tenant:${principal.tenantId}`, limit: settings.limits.tenant }] : []),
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
            throw new AppError("rate-limited", `Too many requests; try again in ${r.resetSeconds} s`);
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
}
