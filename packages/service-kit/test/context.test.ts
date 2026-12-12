import { pino } from "pino";
import { describe, expect, it } from "vitest";
import {
  CONTEXT_HEADER,
  buildServer,
  generateContextKeys,
  loadConfig,
  privateKeyFrom,
  publicKeyFrom,
  signContext,
  verifyContext,
} from "../src/index.js";

const keys = generateContextKeys();
const ctx = { requestId: "req_1", userId: "u_1", tenantId: "t_1", permissions: ["quotes.read"] };

describe("context token", () => {
  it("round-trips for the service it was signed for", () => {
    const token = signContext(ctx, keys.privateKey, "sales");
    expect(verifyContext(token, keys.publicKey, "sales")).toEqual(ctx);
  });

  it("refuses another service, another key, a tampered body and an old token", () => {
    const token = signContext(ctx, keys.privateKey, "sales");
    expect(() => verifyContext(token, keys.publicKey, "money")).toThrow(/another service/);
    expect(() => verifyContext(token, generateContextKeys().publicKey, "sales")).toThrow(/bad signature/);

    const [h, p, s] = token.split(".") as [string, string, string];
    const forged = JSON.parse(Buffer.from(p, "base64url").toString()) as Record<string, unknown>;
    forged.tenantId = "t_other";
    expect(() =>
      verifyContext(`${h}.${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${s}`, keys.publicKey, "sales"),
    ).toThrow(/bad signature/);

    const old = signContext(ctx, keys.privateKey, "sales", Date.now() - 70_000);
    expect(() => verifyContext(old, keys.publicKey, "sales")).toThrow(/expired/);
    expect(() => verifyContext(undefined, keys.publicKey, "sales")).toThrow(/missing/);
  });

  it("reads keys as PEM or base64 PEM", () => {
    const pem = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
    const privPem = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const token = signContext(ctx, privateKeyFrom(Buffer.from(privPem).toString("base64")), "sales");
    expect(verifyContext(token, publicKeyFrom(pem), "sales").userId).toBe("u_1");
  });
});

describe("a service behind the gateway", () => {
  it("refuses /v1 calls without a valid context token but still answers /health", async () => {
    const config = loadConfig({ DATABASE_URL: "postgres://a:b@localhost/x", REDIS_URL: "redis://localhost:6379" });
    const app = await buildServer({
      config,
      logger: pino({ level: "silent" }),
      healthChecks: [],
      context: { publicKey: keys.publicKey, service: "sales" },
      routes: (v1) => {
        v1.get("/quotes", async (req) => ({ tenant: req.rallyContext?.tenantId }));
      },
    });

    const none = await app.inject({ method: "GET", url: "/v1/quotes" });
    expect(none.statusCode).toBe(401);
    expect(none.json()).toMatchObject({ detail: "Context token is missing" });

    const ok = await app.inject({
      method: "GET",
      url: "/v1/quotes",
      headers: { [CONTEXT_HEADER]: signContext(ctx, keys.privateKey, "sales") },
    });
    expect(ok.json()).toEqual({ tenant: "t_1" });

    expect((await app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    await app.close();
  });
});
