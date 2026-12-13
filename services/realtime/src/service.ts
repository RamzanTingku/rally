import { Redis } from "ioredis";
import { defineService, publicKeyFrom, verifyAccessToken, AppError } from "@rally/service-kit";
import { attachSockets } from "./sockets.js";
import { relayEvents } from "./relay.js";

/** Socket.IO for the admin and the app; holds no data and is fed by the event bus (TDD §8). */
export const service = defineService({
  name: "realtime",
  port: 4111,
  database: false,
  // Routes arrive with their feature tickets; every one sits under /v1 behind the gateway's context token.
  routes: () => {},
  attach: (app, { env, config, logger }) => {
    // The identity service's public key. Until it exists, every socket is refused.
    const key = env.ACCESS_TOKEN_PUBLIC_KEY ? publicKeyFrom(env.ACCESS_TOKEN_PUBLIC_KEY) : undefined;
    if (!key) logger.warn("ACCESS_TOKEN_PUBLIC_KEY is not set: every socket will be refused");
    const pub = new Redis(config.redisUrl, { lazyConnect: false, maxRetriesPerRequest: null });
    const sub = pub.duplicate();
    pub.on("error", (err) => logger.warn({ err }, "socket adapter Redis error"));
    sub.on("error", (err) => logger.warn({ err }, "socket adapter Redis error"));
    const io = attachSockets(app.server, {
      verify: (token) => {
        if (!key) throw new AppError("unauthenticated", "Sign-in is not available yet");
        return verifyAccessToken(token, key);
      },
      redis: { pub, sub },
      ...(env.CORS_ORIGINS ? { corsOrigins: env.CORS_ORIGINS.split(",").map((o) => o.trim()) } : {}),
    });
    // Its own connection: XREAD BLOCK holds it.
    const stopRelay = relayEvents(
      io,
      new Redis(config.redisUrl, { maxRetriesPerRequest: null }),
      env.BUS_STREAM_PREFIX ?? "rally:",
      logger,
    );
    return async () => {
      await stopRelay();
      // Fastify closes the HTTP server; this only ends this instance's sockets.
      io.local.disconnectSockets(true);
      io.engine.close();
      await Promise.all([pub.quit(), sub.quit()].map((p) => p.catch(() => undefined)));
    };
  },
});
