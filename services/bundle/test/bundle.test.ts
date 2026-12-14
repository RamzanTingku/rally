import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import {
  buildService,
  defineService,
  generateContextKeys,
  loadConfig,
  type ServiceDefinition,
} from "@rally/service-kit";
import { buildGateway } from "@rally/gateway";
import { bundleUrl, inProcessFetch } from "../src/dispatch.js";
import { ALL, pickServices } from "../src/services.js";

const keys = generateContextKeys();
const config = loadConfig({ NODE_ENV: "test", REDIS_URL: "redis://127.0.0.1:6379" });
const logger = pino({ level: "silent" });

const sales = defineService({
  name: "sales",
  port: 4104,
  database: true,
  routes: (v1) => {
    v1.get("/public/offers/:slug", async (req) => ({
      slug: (req.params as { slug: string }).slug,
      requestId: req.rallyContext?.requestId,
    }));
    v1.post("/public/offers/:id/bookings", async (req, reply) =>
      reply.status(201).header("set-cookie", ["a=1", "b=2"]).send({ got: req.body }),
    );
    v1.delete("/public/bookings/:token", async (_req, reply) => reply.status(204).send());
  },
});

const settings = (services: Record<string, string>) => ({
  services,
  signingKey: keys.privateKey,
  ephemeralKey: false,
  limits: {
    public: { max: 100, windowMs: 60_000 },
    user: { max: 100, windowMs: 60_000 },
    tenant: { max: 100, windowMs: 60_000 },
  },
  upstreamTimeoutMs: 2000,
  proxyHops: 0,
});

async function gatewayFor(defs: ServiceDefinition[], mode: "bundle" | "separate") {
  const apps: Record<string, FastifyInstance> = {};
  for (const d of defs) {
    apps[d.name] = await buildService(d, { config, logger, publicKey: keys.publicKey, healthChecks: [] });
  }
  const services: Record<string, string> = {};
  if (mode === "bundle") {
    for (const d of defs) services[d.name] = bundleUrl(d.name);
  } else {
    for (const [name, app] of Object.entries(apps)) {
      await app.listen({ host: "127.0.0.1", port: 0 });
      services[name] = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    }
  }
  const gateway = await buildGateway({
    config,
    logger,
    settings: settings(services),
    healthChecks: [],
    ...(mode === "bundle" ? { fetch: inProcessFetch(apps) } : {}),
  });
  return { gateway, close: async () => Promise.all([gateway.close(), ...Object.values(apps).map((a) => a.close())]) };
}

const requests = [
  { method: "GET" as const, url: "/v1/public/offers/sreemangal?lang=bn", headers: { "x-request-id": "req_same_123" } },
  { method: "POST" as const, url: "/v1/public/offers/o_1/bookings", payload: { people: 2 } },
  { method: "DELETE" as const, url: "/v1/public/bookings/tok" },
  { method: "GET" as const, url: "/v1/quotes" },
];

describe("bundle mode", () => {
  it("answers exactly like separate services", async () => {
    const bundle = await gatewayFor([sales], "bundle");
    const separate = await gatewayFor([sales], "separate");
    for (const r of requests) {
      const a = await bundle.gateway.inject(r);
      const b = await separate.gateway.inject(r);
      expect(a.statusCode, r.url).toBe(b.statusCode);
      // Generated request IDs differ between the two runs; everything else must match.
      const norm = (s: string) => s.replace(/req_[0-9A-Z]{26}/g, "req_x");
      expect(norm(a.body), r.url).toBe(norm(b.body));
      expect(a.headers["set-cookie"]).toEqual(b.headers["set-cookie"]);
    }
    const one = await bundle.gateway.inject(requests[0]!);
    expect(one.json()).toEqual({ slug: "sreemangal", requestId: "req_same_123" });
    const booked = await bundle.gateway.inject(requests[1]!);
    expect(booked.json()).toEqual({ got: { people: 2 } });
    expect(booked.headers["set-cookie"]).toEqual(["a=1", "b=2"]);
    await bundle.close();
    await separate.close();
  });

  it("starts every service by default, or the ones named in BUNDLE_SERVICES", () => {
    expect(pickServices(undefined).map((d) => d.name)).toHaveLength(11);
    expect(pickServices("sales, money").map((d) => d.name)).toEqual(["sales", "money"]);
    expect(() => pickServices("sales,nope")).toThrow(/nope/);
    expect(new Set(ALL.map((d) => d.port)).size).toBe(ALL.length);
  });
});
