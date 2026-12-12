import { describe, expect, it } from "vitest";
import { testService } from "@rally/service-kit/testing";
import { service } from "../src/service.js";

describe("marketing service", () => {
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
