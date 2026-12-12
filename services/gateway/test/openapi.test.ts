import { describe, expect, it } from "vitest";
import { openapiDocument } from "@rally/api-client";
import { makeApp } from "./helpers/app.js";

describe("API description (TDD §7.1)", () => {
  it("serves the merged spec at /v1/openapi.json without sign-in", async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: "GET", url: "/v1/openapi.json" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(openapiDocument());
    expect(res.json().info.title).toBe("Rally API");
  });

  it("serves Swagger UI at /docs outside production", async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: "GET", url: "/docs/" });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatch(/swagger/i);
  });
});
