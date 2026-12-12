import type { ServiceDefinition } from "@rally/service-kit";
import { testService } from "@rally/service-kit/testing";

export const METHODS = ["get", "put", "post", "delete", "patch", "head", "options"] as const;

type Operation = { operationId?: string; tags?: string[]; [k: string]: unknown };
type Doc = { paths?: Record<string, Record<string, Operation>>; components?: { schemas?: Record<string, unknown> } };

const stable = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(stable)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, stable((v as Record<string, unknown>)[k])]),
        )
      : v;

/** Merges each service's OpenAPI document into the one the gateway serves, with stable key order. */
export async function mergeSpecs(services: ServiceDefinition[]): Promise<object> {
  const paths: Record<string, Record<string, Operation>> = {};
  const schemas: Record<string, unknown> = {};
  for (const def of services) {
    const { app } = await testService(def);
    const doc = app.swagger() as Doc;
    await app.close();
    for (const [path, item] of Object.entries(doc.paths ?? {})) {
      if (paths[path]) throw new Error(`${path} is defined by two services`);
      for (const m of METHODS) {
        const op = item[m];
        if (!op) continue;
        op.tags = [def.name];
        op.operationId ??= `${def.name}_${m}${path
          .replace(/\/v1/, "")
          .replace(/[{}]/g, "")
          .replace(/[^a-zA-Z0-9]+(.)?/g, (_x, c: string | undefined) => (c ?? "").toUpperCase())}`;
      }
      paths[path] = item;
    }
    for (const [name, schema] of Object.entries(doc.components?.schemas ?? {})) {
      if (name in schemas && JSON.stringify(schemas[name]) !== JSON.stringify(schema)) {
        throw new Error(`Two services define the schema ${name} differently`);
      }
      schemas[name] = schema;
    }
  }
  return stable({
    openapi: "3.1.0",
    info: {
      title: "Rally API",
      version: "1",
      description: "The public API behind the gateway. Generated from each service's zod schemas; do not edit.",
    },
    servers: [{ url: "/" }],
    tags: services.map((d) => ({ name: d.name })),
    paths,
    components: {
      schemas,
      securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
    },
  }) as object;
}

/** OpenAPI Generator arguments for the Kotlin multiplatform client (Ktor, kotlinx-datetime). */
export const kotlinArgs = (input: string, output: string) => [
  "exec",
  "openapi-generator-cli",
  "generate",
  "--generator-name=kotlin",
  "--library=multiplatform",
  `--input-spec=${input}`,
  `--output=${output}`,
  "--additional-properties=packageName=dev.rally.api,dateLibrary=kotlinx-datetime",
  "--global-property=apiTests=false,modelTests=false,apiDocs=false,modelDocs=false",
];
