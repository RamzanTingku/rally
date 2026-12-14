import { accessChangedAt, ConfigError, createLogger, createRedis, loadConfig, redisCheck } from "@rally/service-kit";
import { buildGateway } from "./app.js";
import { loadGatewaySettings } from "./config.js";
import { redisStore } from "./rate-limit.js";

async function main(): Promise<void> {
  let config, settings;
  try {
    config = loadConfig(process.env, { service: "rally-gateway" });
    settings = loadGatewaySettings(config);
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }

  const logger = createLogger(config);
  if (settings.ephemeralKey) logger.warn("CONTEXT_SIGNING_KEY is not set; using a throwaway key for this run");
  const redis = createRedis(config.redisUrl);
  const app = await buildGateway({
    config,
    logger,
    settings,
    healthChecks: [redisCheck(redis)],
    rateLimitStore: redisStore(redis),
    accessChangedAt: (tenantId, userId) => accessChangedAt(redis, tenantId, userId),
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "shutting down");
    await app.close();
    await redis.quit().catch(() => undefined);
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
