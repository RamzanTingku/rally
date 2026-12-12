import { buildApp } from "./app.js";
import { ConfigError, loadConfig } from "./config.js";
import { createInfra } from "./core/infra.js";
import { createLogger } from "./core/logger.js";

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }

  const logger = createLogger(config);
  const infra = createInfra(config);
  const app = await buildApp({ config, logger, healthChecks: infra.checks });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "shutting down");
    await app.close();
    await infra.close();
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
