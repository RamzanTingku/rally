import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import openapiTS, { astToString } from "openapi-typescript";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { defineService } from "@rally/service-kit";
import { kotlinArgs, mergeSpecs } from "../scripts/merge.js";

const hasJava = (() => {
  try {
    execFileSync("java", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const Offer = z.object({ slug: z.string(), title: z.string(), priceMinor: z.number().int() });
const sales = defineService({
  name: "sales",
  port: 4104,
  database: false,
  routes: (v1) => {
    const r = v1.withTypeProvider<ZodTypeProvider>();
    r.get(
      "/public/offers/:slug",
      { schema: { params: z.object({ slug: z.string() }), response: { 200: Offer } } },
      async () => ({
        slug: "s",
        title: "t",
        priceMinor: 1,
      }),
    );
    r.post("/internal/quotes/recalculate", async () => ({}));
  },
});
const money = defineService({
  name: "money",
  port: 4107,
  database: false,
  routes: (v1) => {
    v1.withTypeProvider<ZodTypeProvider>().post(
      "/payments",
      {
        schema: {
          body: z.object({ amountMinor: z.number().int().positive() }),
          response: { 201: z.object({ id: z.string() }) },
        },
      },
      async (_req, reply) => reply.status(201).send({ id: "p" }),
    );
  },
});

describe("pnpm openapi:generate", () => {
  it("merges the services' public routes, tagged by service, with internal routes left out", async () => {
    const spec = (await mergeSpecs([sales, money])) as {
      paths: Record<string, Record<string, { tags: string[]; operationId: string }>>;
    };
    expect(Object.keys(spec.paths)).toEqual(["/v1/payments", "/v1/public/offers/{slug}"]);
    expect(spec.paths["/v1/public/offers/{slug}"]!.get!.tags).toEqual(["sales"]);
    expect(spec.paths["/v1/public/offers/{slug}"]!.get!.operationId).toBe("sales_getPublicOffersSlug");
    expect(spec.paths["/v1/payments"]!.post!.tags).toEqual(["money"]);

    const types = astToString(await openapiTS(spec as never));
    expect(types).toContain('"/v1/public/offers/{slug}"');
    expect(types).toMatch(/priceMinor: number/);
  });

  it("refuses two services claiming the same path", async () => {
    await expect(mergeSpecs([sales, { ...sales, name: "leads" }])).rejects.toThrow(/two services/);
  });

  it.runIf(hasJava)("generates a Kotlin multiplatform client with the operations", { timeout: 120_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "rally-kotlin-"));
    const specFile = join(dir, "openapi.json");
    writeFileSync(specFile, JSON.stringify(await mergeSpecs([sales, money])));
    execFileSync("pnpm", kotlinArgs(specFile, `${dir}/out`), { stdio: "ignore" });
    const apis = join(dir, "out/src/commonMain/kotlin/dev/rally/api/apis");
    expect(readdirSync(apis).sort()).toEqual(["MoneyApi.kt", "SalesApi.kt"]);
    expect(readFileSync(join(apis, "SalesApi.kt"), "utf8")).toMatch(
      /suspend fun salesGetPublicOffersSlug\(slug: kotlin.String\)/,
    );
  });
});
