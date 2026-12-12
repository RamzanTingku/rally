import { readFileSync } from "node:fs";
import createClient, { type ClientOptions } from "openapi-fetch";
import type { paths } from "./schema.js";

export type { components, operations, paths } from "./schema.js";

/**
 * A typed client for the Rally API (ADR-013). Paths, bodies and responses come from openapi.json,
 * so a changed endpoint breaks the build of every caller instead of the app.
 */
export function createRallyClient(baseUrl: string, opts: Omit<ClientOptions, "baseUrl"> & { token?: string } = {}) {
  const { token, headers, ...rest } = opts;
  return createClient<paths>({
    baseUrl,
    ...rest,
    headers: {
      ...(headers as Record<string, string> | undefined),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
}

export type RallyClient = ReturnType<typeof createRallyClient>;

/** The merged OpenAPI document, which the gateway serves at /v1/openapi.json. */
export function openapiDocument(): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL("../openapi.json", import.meta.url), "utf8")) as Record<string, unknown>;
}
