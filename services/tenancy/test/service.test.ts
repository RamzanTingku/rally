import { describe, expect, it } from "vitest";
import { testService } from "@rally/service-kit/testing";
import { service } from "../src/service.js";

describe("tenancy service", () => {
  it("answers /health and /ready", async () => {
    const { app } = await testService(service);
    expect((await app.inject({ method: "GET", url: "/health" })).json()).toMatchObject({ status: "ok" });
    expect((await app.inject({ method: "GET", url: "/ready" })).json()).toMatchObject({ status: "ready" });
    await app.close();
  });

  it("refuses calls that don't come through the gateway", async () => {
    const { app, contextHeaders } = await testService(service);
    expect((await app.inject({ method: "GET", url: "/v1/anything" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/v1/anything", headers: contextHeaders() })).statusCode).toBe(404);
    await app.close();
  });
});

describe("contact phone (FR-5.6)", () => {
  it("puts numbers in +international form and rejects what isn't a phone", async () => {
    const { normalisePhone } = await import("../src/branding.js");
    expect(normalisePhone("01711-223344")).toBe("+8801711223344");
    expect(normalisePhone("+880 1711 223344")).toBe("+8801711223344");
    expect(normalisePhone("00447700900123")).toBe("+447700900123");
    expect(normalisePhone("12345")).toBeNull();
    expect(normalisePhone("+0123456789")).toBeNull();
  });
});
