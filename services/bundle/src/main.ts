import type { FastifyInstance } from "fastify";
import {
  ConfigError,
  createJobsRedis,
  createLogger,
  createRedis,
  generateContextKeys,
  loadConfig,
  demoEnabled,
  prepareService,
  privateKeyFrom,
  redisCheck,
  type Check,
  type PreparedService,
  accessChangedAt,
} from "@rally/service-kit";
import { buildGateway } from "@rally/gateway";
import { loadGatewaySettings } from "@rally/gateway/config";
import { refreshDemo } from "./demo.js";
import { bundleUrl, inProcessFetch } from "./dispatch.js";
import { pickServices } from "./services.js";

async function main(): Promise<void> {
  const env = process.env;
  let config;
  try {
    config = loadConfig(env, { service: "rally-bundle" });
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
  const logger = createLogger(config);

  // One process signs and checks its own context tokens, so a fresh key pair per start is enough.
  const keys = generateContextKeys();
  const pem = (k: ReturnType<typeof generateContextKeys>["publicKey"], type: "spki" | "pkcs8") =>
    k.export({ type, format: "pem" }).toString();
  const sharedEnv = { ...env, CONTEXT_PUBLIC_KEY: pem(keys.publicKey, "spki") };

  const defs = pickServices(env.BUNDLE_SERVICES);
  const redis = createRedis(config.redisUrl);
  const jobsRedis = createJobsRedis(config.redisUrl);
  const prepared: PreparedService[] = [];
  try {
    for (const def of defs) {
      // Bundled services never listen: the gateway reaches them in-process, so their ports are unused.
      prepared.push(
        await prepareService(def, sharedEnv, logger, {
          deferAttach: true,
          shared: { commands: redis, jobs: jobsRedis },
        }),
      );
    }
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }

  const apps: Record<string, FastifyInstance> = {};
  const services: Record<string, string> = {};
  defs.forEach((d, i) => {
    apps[d.name] = prepared[i]!.app;
    services[d.name] = bundleUrl(d.name);
  });
  await Promise.all(Object.values(apps).map((a) => a.ready()));

  const settings = loadGatewaySettings(config, { ...env, CONTEXT_SIGNING_KEY: pem(keys.privateKey, "pkcs8") });
  // /health and /ready cover every bundled service, each check named after its service.
  const serviceChecks: Check[] = defs.flatMap((d, i) =>
    prepared[i]!.checks.map((c) => ({ name: `${d.name}.${c.name}`, run: c.run })),
  );
  const gateway = await buildGateway({
    config,
    logger,
    settings: { ...settings, services },
    healthChecks: [redisCheck(redis)],
    readinessChecks: serviceChecks,
    fetch: inProcessFetch(apps),
    accessChangedAt: (tenantId, userId) => accessChangedAt(redis, tenantId, userId),
  });

  // Sockets (the realtime service) live on the gateway's server: bundled services never listen.
  for (const p of prepared) await p.attachTo(gateway);

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "shutting down");
    await gateway.close();
    await Promise.all(prepared.map((p) => p.close()));
    await Promise.allSettled([redis.quit(), jobsRedis.quit()]);
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));

  await gateway.listen({ host: config.host, port: config.port });
  logger.info({ services: defs.map((d) => d.name) }, "bundle started");

  if (demoEnabled(config.rallyEnv, env) && env.ACCESS_TOKEN_SIGNING_KEY) {
    const signingKey = privateKeyFrom(env.ACCESS_TOKEN_SIGNING_KEY);
    const refresh = () =>
      refreshDemo({ inject: (o) => gateway.inject(o as never) as never, redis, signingKey }).then(
        (tenantId) => logger.info({ tenantId }, "public demo is ready"),
        // Rally itself is fine without its demo; the next round tries again.
        (e: unknown) => logger.error({ err: e }, "public demo could not be filled"),
      );
    void refresh();
    setInterval(() => void refresh(), 6 * 3_600_000).unref();
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
