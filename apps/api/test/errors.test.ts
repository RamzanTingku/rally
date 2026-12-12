import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "../src/core/errors.js";
import { makeApp, type TestApp } from "./helpers/app.js";

let t: TestApp;
afterEach(async () => t?.app.close());

describe("problem+json errors (ADR-011, TDD §7.1)", () => {
  it("returns an RFC 9457 problem for an unknown route", async () => {
    t = await makeApp();
    const res = await t.app.inject({ method: "GET", url: "/v1/nope?token=abc" });

    expect(res.statusCode).toBe(404);
    expect(res.headers["content-type"]).toMatch(/^application\/problem\+json/);
    const body = res.json();
    expect(body).toMatchObject({
      type: "https://rally.dev/problems/not-found",
      title: "Not found",
      status: 404,
      instance: "/v1/nope",
    });
    expect(body.requestId).toMatch(/^req_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(res.headers["x-request-id"]).toBe(body.requestId);
  });

  it("lists invalid fields in a validation problem", async () => {
    t = await makeApp({
      setup: (app) =>
        app
          .withTypeProvider<ZodTypeProvider>()
          .post(
            "/v1/test/quotes",
            { schema: { body: z.object({ guests: z.number().int().positive(), name: z.string().min(1) }) } },
            async () => ({ ok: true }),
          ),
    });
    const res = await t.app.inject({ method: "POST", url: "/v1/test/quotes", payload: { guests: 0, name: "" } });

    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.type).toBe("https://rally.dev/problems/validation");
    expect(body.detail).toBe("2 fields are invalid");
    expect(body.errors.map((e: { path: string }) => e.path).sort()).toEqual(["body.guests", "body.name"]);
  });

  it("maps an AppError to its problem type and status", async () => {
    t = await makeApp({
      setup: (app) =>
        app.get("/v1/test/conflict", async () => {
          throw new AppError("conflict", "The quote changed since you opened it");
        }),
    });
    const res = await t.app.inject({ method: "GET", url: "/v1/test/conflict" });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      type: "https://rally.dev/problems/conflict",
      detail: "The quote changed since you opened it",
    });
  });

  it("hides the message of an unexpected error and logs it with the requestId", async () => {
    t = await makeApp({
      setup: (app) =>
        app.get("/v1/test/boom", async () => {
          throw new Error("db password is hunter2");
        }),
    });
    const res = await t.app.inject({ method: "GET", url: "/v1/test/boom" });

    expect(res.statusCode).toBe(500);
    const body = res.json();
    expect(body).toMatchObject({ type: "https://rally.dev/problems/internal", status: 500 });
    expect(JSON.stringify(body)).not.toContain("hunter2");
    const errLine = t.logs().find((l) => l.msg === "unhandled error");
    expect(errLine?.requestId).toBe(body.requestId);
  });

  it("answers malformed JSON with a 400 problem", async () => {
    t = await makeApp({ setup: (app) => app.post("/v1/test/echo", async () => ({ ok: true })) });
    const res = await t.app.inject({
      method: "POST",
      url: "/v1/test/echo",
      headers: { "content-type": "application/json" },
      payload: "{not json",
    });
    expect(res.statusCode).toBe(400);
    expect(res.headers["content-type"]).toMatch(/^application\/problem\+json/);
  });
});
