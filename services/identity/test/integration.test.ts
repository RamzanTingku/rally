import type { KeyObject } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import { generateContextKeys, migrateWithLock, verifyAccessToken } from "@rally/service-kit";
import { createPool, type DbPool } from "@rally/service-kit/db";
import { testService } from "@rally/service-kit/testing";
import { service } from "../src/service.js";
import { sessionStore } from "../src/db/sessions.js";
import { tokenService } from "../src/auth/tokens.js";

// Runs against the local Docker Postgres as the superuser, in a throwaway database. Skipped without it.
const ADMIN = process.env.TEST_PG_URL ?? "postgres://rally:rally-root@127.0.0.1:5432/rally";
const DB = "rally_identity_test";
const keys = generateContextKeys();
const b64 = (k: KeyObject, type: "pkcs8" | "spki") =>
  Buffer.from(k.export({ format: "pem", type }) as string).toString("base64");

let pool: DbPool;
let available = false;

beforeAll(async () => {
  const admin = createPool(ADMIN, { max: 1 });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${DB}`);
  } catch (e) {
    console.warn(`identity tests skipped: local Postgres not reachable (${(e as Error).message})`);
    return;
  } finally {
    await admin.end();
  }
  const url = new URL(ADMIN);
  url.pathname = `/${DB}`;
  pool = createPool(url.toString(), { max: 5 });
  await migrateWithLock(pool, { folder: new URL("../drizzle", import.meta.url), service: "identity" });
  available = true;
});
afterAll(async () => {
  await pool?.end();
});

async function newUser() {
  const id = ulid();
  await sessionStore(pool).createUser({ id, email: `${id.toLowerCase()}@example.com`, name: "Dana" });
  return id;
}

describe.runIf(() => available)("tokens and sessions (FR-2.7, TDD §17.1)", () => {
  it("rotates refresh tokens, and reusing an old one revokes the whole family", async () => {
    const tokens = tokenService(sessionStore(pool), keys.privateKey);
    const userId = await newUser();
    const first = await tokens.startSession(userId, { userAgent: "test" });
    expect(verifyAccessToken(first.accessToken, keys.publicKey)).toMatchObject({ userId, sessionId: first.sessionId });

    const second = await tokens.refresh(first.refreshToken);
    const third = await tokens.refresh(second.refreshToken);
    expect(third.sessionId).toBe(first.sessionId);

    // The first token is replayed (stolen copy): refused, and the session is gone…
    await expect(tokens.refresh(first.refreshToken)).rejects.toThrow(/already used/);
    // …so even the newest token of the family no longer works.
    await expect(tokens.refresh(third.refreshToken)).rejects.toThrow(/not valid/);
    expect(await sessionStore(pool).listSessions(userId)).toEqual([]);
  });

  it("lets only one of two simultaneous refreshes with the same token win", async () => {
    const tokens = tokenService(sessionStore(pool), keys.privateKey);
    const s = await tokens.startSession(await newUser());
    const results = await Promise.allSettled([tokens.refresh(s.refreshToken), tokens.refresh(s.refreshToken)]);
    expect(results.filter((r) => r.status === "fulfilled").length).toBeLessThanOrEqual(1);
  });

  it("refuses unknown and expired refresh tokens", async () => {
    let now = Date.now();
    const tokens = tokenService(sessionStore(pool), keys.privateKey, () => now);
    await expect(tokens.refresh("x".repeat(43))).rejects.toThrow(/not valid/);
    const s = await tokens.startSession(await newUser());
    now += 31 * 24 * 60 * 60 * 1000;
    await expect(tokens.refresh(s.refreshToken)).rejects.toThrow(/not valid/);
  });

  it("serves refresh, sessions list, sign-out of one device and logout over HTTP", async () => {
    const env = { ACCESS_TOKEN_SIGNING_KEY: b64(keys.privateKey, "pkcs8") };
    const { app, contextHeaders } = await testService(service, { env, pool });
    const tokens = tokenService(sessionStore(pool), keys.privateKey);
    const userId = await newUser();
    const phone = await tokens.startSession(userId, { userAgent: "Rally Android" });
    const laptop = await tokens.startSession(userId, { userAgent: "Firefox" });
    const asLaptop = contextHeaders({ userId, sessionId: laptop.sessionId });

    const refreshed = await app.inject({
      method: "POST",
      url: "/v1/auth/refresh",
      headers: contextHeaders(),
      payload: { refreshToken: laptop.refreshToken },
    });
    expect(refreshed.statusCode).toBe(200);
    expect(refreshed.json()).toMatchObject({ expiresIn: 900 });

    const list = await app.inject({ method: "GET", url: "/v1/auth/sessions", headers: asLaptop });
    const sessions = list.json().sessions as { id: string; current: boolean; userAgent: string }[];
    expect(sessions.map((s) => s.userAgent).sort()).toEqual(["Firefox", "Rally Android"]);
    expect(sessions.find((s) => s.current)?.id).toBe(laptop.sessionId);

    // Sign the phone out from the laptop; another user can't.
    const stranger = contextHeaders({ userId: ulid() });
    expect(
      (await app.inject({ method: "DELETE", url: `/v1/auth/sessions/${phone.sessionId}`, headers: stranger }))
        .statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: "DELETE", url: `/v1/auth/sessions/${phone.sessionId}`, headers: asLaptop }))
        .statusCode,
    ).toBe(204);
    await expect(tokens.refresh(phone.refreshToken)).rejects.toThrow(/not valid/);

    // Log out the laptop with its current refresh token.
    const current = refreshed.json().refreshToken as string;
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/auth/logout",
          headers: asLaptop,
          payload: { refreshToken: current },
        })
      ).statusCode,
    ).toBe(204);
    expect((await app.inject({ method: "GET", url: "/v1/auth/sessions", headers: asLaptop })).json().sessions).toEqual(
      [],
    );

    // Not signed in: no session list.
    expect((await app.inject({ method: "GET", url: "/v1/auth/sessions", headers: contextHeaders() })).statusCode).toBe(
      401,
    );
    await app.close();
  });
});
