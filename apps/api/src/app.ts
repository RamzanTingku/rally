import Fastify, { LogController, type FastifyBaseLogger, type FastifyInstance } from "fastify";
import type { Logger } from "pino";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import type { Config } from "./config.js";
import { registerErrorHandling } from "./core/errors.js";
import { registerHealthRoutes, type Check } from "./core/health.js";
import { genRequestId } from "./core/request-id.js";

export interface AppDeps {
  config: Config;
  logger: Logger;
  healthChecks: Check[];
  readinessChecks?: Check[];
}

/**
 * Builds the Fastify app without listening, so tests can use app.inject().
 * Routes get zod-typed handlers with `app.withTypeProvider<ZodTypeProvider>()`.
 */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: deps.logger as FastifyBaseLogger,
    genReqId: genRequestId,
    logController: new LogController({ requestIdLogLabel: "requestId" }),
    trustProxy: true,
    bodyLimit: 1_048_576,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.addHook("onSend", async (req, reply) => {
    reply.header("x-request-id", req.id);
  });

  registerErrorHandling(app);
  registerHealthRoutes(app, {
    version: deps.config.version,
    healthChecks: deps.healthChecks,
    readinessChecks: deps.readinessChecks ?? [],
  });

  // Feature modules register under /v1 (TDD §7.1).
  await app.register(async (_v1) => {}, { prefix: "/v1" });

  return app;
}
