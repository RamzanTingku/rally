import type { FastifyInstance } from "fastify";
import { buildServer, type ServerDeps } from "@rally/service-kit";

export type AppDeps = Omit<ServerDeps, "routes">;

/**
 * The API process. Its parts move into their own services next (TDD §2.3); until then
 * feature modules register their routes here, under /v1.
 */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  return buildServer({ ...deps, routes: async () => {} });
}
