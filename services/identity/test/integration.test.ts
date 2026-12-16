import type { KeyObject } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import {
  DEMO_USER_ID,
  defineService,
  demoEnabled,
  generateContextKeys,
  migrateWithLock,
  undeliverable,
  verifyAccessToken,
} from "@rally/service-kit";
import { createPool, type DbPool } from "@rally/service-kit/db";
import { testService } from "@rally/service-kit/testing";
import { authRoutes } from "../src/routes.js";
import { service } from "../src/service.js";
import { sessionStore } from "../src/db/sessions.js";
import { tokenService } from "../src/auth/tokens.js";
import { accounts, SIGN_IN_LIMIT } from "../src/auth/accounts.js";
import { memoryMailer } from "../src/mail.js";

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

describe.runIf(() => available)("the public demo (FR-1.15)", () => {
  const env = { ACCESS_TOKEN_SIGNING_KEY: b64(keys.privateKey, "pkcs8"), BREACHED_PASSWORD_CHECK: "off" };
  const withDemo = async (demoAgency?: () => Promise<string | undefined>) => {
    const store = sessionStore(pool);
    const tokens = tokenService(store, keys.privateKey);
    const demoService = defineService({
      name: "identity",
      port: 4101,
      database: true,
      routes: (v1) => authRoutes(v1, { tokens, store, accounts: {} as never, ...(demoAgency ? { demoAgency } : {}) }),
    });
    return testService(demoService, { pool, env });
  };

  it("gives each visitor a read-only session of their own once the agency is ready", async () => {
    const tenantId = ulid();
    let ready = false;
    const { app, contextHeaders } = await withDemo(async () => (ready ? tenantId : undefined));
    const open = () => app.inject({ method: "POST", url: "/v1/auth/demo", headers: contextHeaders({}) });
    expect((await app.inject({ url: "/v1/auth/demo", headers: contextHeaders({}) })).json()).toEqual({ ready: false });
    expect((await open()).statusCode).toBe(503);
    await pool.query("INSERT INTO memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, 'owner')", [
      ulid(),
      tenantId,
      DEMO_USER_ID,
    ]);
    ready = true;
    const [a, b] = [(await open()).json(), (await open()).json()];
    const claims = verifyAccessToken(a.accessToken, keys.publicKey);
    expect(claims).toMatchObject({ userId: DEMO_USER_ID, tenantId, readOnly: true });
    expect(verifyAccessToken(b.accessToken, keys.publicKey).sessionId).not.toBe(claims.sessionId);
    const refreshed = await tokenService(sessionStore(pool), keys.privateKey).refresh(a.refreshToken);
    expect(verifyAccessToken(refreshed.accessToken, keys.publicKey).readOnly).toBe(true);
    const headers = contextHeaders({ userId: DEMO_USER_ID, tenantId, sessionId: claims.sessionId! });
    const seen = (await app.inject({ url: "/v1/auth/sessions", headers })).json().sessions;
    expect(seen.map((s: { id: string }) => s.id)).toEqual([claims.sessionId]);
    expect((await app.inject({ url: "/v1/auth/me", headers })).json().demo).toBe(true);
  });

  it("doesn't exist where it is off, and never in live", async () => {
    const { app, contextHeaders } = await withDemo();
    expect((await app.inject({ method: "POST", url: "/v1/auth/demo", headers: contextHeaders({}) })).statusCode).toBe(
      404,
    );
    expect(demoEnabled("live", { PUBLIC_DEMO: "on" })).toBe(false);
    expect([demoEnabled("dev", {}), demoEnabled("dev", { PUBLIC_DEMO: "off" })]).toEqual([true, false]);
    expect([demoEnabled("local", {}), demoEnabled("local", { PUBLIC_DEMO: "on" })]).toEqual([false, true]);
    expect(undeliverable("visitor@demo.invalid")).toBe(true);
    expect(undeliverable("a@example.com")).toBe(false);
  });
});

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

  it("recovers when a refresh reply was lost: the old token works once more", async () => {
    const tokens = tokenService(sessionStore(pool), keys.privateKey);
    const s = await tokens.startSession(await newUser());
    await tokens.refresh(s.refreshToken); // the reply never reaches the browser
    const again = await tokens.refresh(s.refreshToken); // the browser retries with the cookie it still has
    expect(again.sessionId).toBe(s.sessionId);
    // The retry's token works; the old one is now spent for good, and replaying it signs the session out.
    const next = await tokens.refresh(again.refreshToken);
    await expect(tokens.refresh(s.refreshToken)).rejects.toThrow(/already used/);
    await expect(tokens.refresh(next.refreshToken)).rejects.toThrow(/not valid/);
  });

  it("keeps the person signed in when the browser closed mid-refresh and comes back days later", async () => {
    const tokens = tokenService(sessionStore(pool), keys.privateKey);
    const s = await tokens.startSession(await newUser());
    const lost = await tokens.refresh(s.refreshToken); // the browser closed before the cookie was saved
    await pool.query(
      "UPDATE refresh_tokens SET used_at = used_at - interval '3 days', created_at = created_at - interval '3 days' WHERE session_id = $1",
      [s.sessionId],
    );
    const back = await tokens.refresh(s.refreshToken);
    expect(back.sessionId).toBe(s.sessionId);
    // The undelivered token is retired, and the new one keeps working.
    await expect(tokens.refresh(lost.refreshToken)).rejects.toThrow(/not valid/);
  });

  it("gives no grace once the newer token has been used", async () => {
    const tokens = tokenService(sessionStore(pool), keys.privateKey);
    const s = await tokens.startSession(await newUser());
    const second = await tokens.refresh(s.refreshToken);
    await tokens.refresh(second.refreshToken); // the real browser moved on
    await expect(tokens.refresh(s.refreshToken)).rejects.toThrow(/already used/);
  });

  it("leaves one live token when two refreshes race with the same token", async () => {
    // Inside the lost-reply window a race looks like a retry, so both may answer; the family still ends
    // with a single token that works. (The admin app never races: refreshes are serialised.)
    const tokens = tokenService(sessionStore(pool), keys.privateKey);
    const s = await tokens.startSession(await newUser());
    await Promise.allSettled([tokens.refresh(s.refreshToken), tokens.refresh(s.refreshToken)]);
    const { rows } = await pool.query(
      "SELECT count(*)::int AS live FROM refresh_tokens WHERE session_id = $1 AND used_at IS NULL",
      [s.sessionId],
    );
    expect(rows[0].live).toBeLessThanOrEqual(1);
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

describe.runIf(() => available)("email and password accounts (FR-2.1)", () => {
  const setup = (now?: () => number) => {
    const store = sessionStore(pool);
    const mail = memoryMailer();
    const acc = accounts({
      store,
      tokens: tokenService(store, keys.privateKey, now),
      mail,
      breached: async (p) => p === "password123",
      appUrl: "http://admin.test",
      ...(now ? { now } : {}),
    });
    const linkToken = () => /token=([\w-]+)/.exec(mail.sent.at(-1)!.text)![1]!;
    return { acc, mail, linkToken };
  };
  const email = () => `${ulid().toLowerCase()}@example.com`;

  it("registers, needs the emailed confirmation before sign-in, then signs in", async () => {
    const { acc, mail, linkToken } = setup();
    const e = email();
    await acc.register({ email: e.toUpperCase(), password: "correct horse battery", name: "Dana" });
    expect(mail.sent.at(-1)).toMatchObject({ to: e, subject: "Confirm your email for Rally" });
    await expect(acc.login({ email: e, password: "correct horse battery" })).rejects.toThrow(/Confirm your email/);
    const token = linkToken();
    await acc.verifyEmail(token);
    await expect(acc.verifyEmail(token)).rejects.toThrow(/not valid/); // single use
    const pair = await acc.login({ email: e, password: "correct horse battery" });
    expect(verifyAccessToken(pair.accessToken, keys.publicKey).userId).toHaveLength(26);
    await expect(acc.login({ email: e, password: "wrong password!" })).rejects.toThrow(/Email or password is wrong/);
    await expect(acc.login({ email: email(), password: "whatever123" })).rejects.toThrow(/Email or password is wrong/);
  });

  it("refuses short and breached passwords, and doesn't reveal existing accounts", async () => {
    const { acc, mail } = setup();
    await expect(acc.register({ email: email(), password: "short", name: "D" })).rejects.toThrow(/at least 8/);
    await expect(acc.register({ email: email(), password: "password123", name: "D" })).rejects.toThrow(/breach/);
    const e = email();
    await acc.register({ email: e, password: "correct horse battery", name: "Dana" });
    await acc.register({ email: e, password: "another good one", name: "Eve" }); // same answer, no error
    expect(mail.sent.at(-1)).toMatchObject({ to: e, subject: "You already have a Rally account" });
  });

  it("resets with a single-use link that expires after 1 hour, and signs out everywhere", async () => {
    let t = Date.now();
    const { acc, linkToken } = setup(() => t);
    const e = email();
    await acc.register({ email: e, password: "correct horse battery", name: "Dana" });
    await acc.verifyEmail(linkToken());
    const before = await acc.login({ email: e, password: "correct horse battery" });

    await acc.forgotPassword(e);
    const reset = linkToken();
    await acc.resetPassword(reset, "brand new secret phrase");
    await expect(acc.resetPassword(reset, "and another one!")).rejects.toThrow(/not valid/);
    await expect(tokenService(sessionStore(pool), keys.privateKey).refresh(before.refreshToken)).rejects.toThrow();
    await expect(acc.login({ email: e, password: "correct horse battery" })).rejects.toThrow(/wrong/);
    await acc.login({ email: e, password: "brand new secret phrase" });

    // A link older than an hour no longer works (the database clock decides).
    await acc.forgotPassword(e);
    const late = linkToken();
    await pool.query("UPDATE email_tokens SET expires_at = now() - interval '1 second' WHERE used_at IS NULL");
    await expect(acc.resetPassword(late, "too late for this")).rejects.toThrow(/expired/);
    t += 0;
    await acc.forgotPassword(email()); // unknown email: no error
  });
});

describe.runIf(() => available)("my account: profile, password and devices (FR-2.6, FR-2.7)", () => {
  it("changes name and language, and signs out every other device on request", async () => {
    const env = { ACCESS_TOKEN_SIGNING_KEY: b64(keys.privateKey, "pkcs8") };
    const { app, contextHeaders } = await testService(service, { env, pool });
    const tokens = tokenService(sessionStore(pool), keys.privateKey);
    const userId = await newUser();
    const laptop = await tokens.startSession(userId, { userAgent: "Chrome" });
    const phone = await tokens.startSession(userId, { userAgent: "Rally iPhone" });
    const tablet = await tokens.startSession(userId, { userAgent: "Safari" });
    const asLaptop = contextHeaders({ userId, sessionId: laptop.sessionId });

    const me = await app.inject({ method: "GET", url: "/v1/auth/me", headers: asLaptop });
    expect(me.json()).toMatchObject({ name: "Dana", language: "en" });
    const saved = await app.inject({
      method: "PATCH",
      url: "/v1/auth/me",
      headers: asLaptop,
      payload: { name: "  Dana Rahman ", language: "bn" },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ name: "Dana Rahman", language: "bn" });
    const bad = await app.inject({
      method: "PATCH",
      url: "/v1/auth/me",
      headers: asLaptop,
      payload: { language: "fr" },
    });
    expect(bad.statusCode).toBe(400);
    expect(
      (await app.inject({ method: "PATCH", url: "/v1/auth/me", headers: contextHeaders(), payload: { name: "X" } }))
        .statusCode,
    ).toBe(401);

    const out = await app.inject({ method: "POST", url: "/v1/auth/sessions/sign-out-others", headers: asLaptop });
    expect(out.json()).toEqual({ signedOut: 2 });
    await expect(tokens.refresh(phone.refreshToken)).rejects.toThrow(/not valid/);
    await expect(tokens.refresh(tablet.refreshToken)).rejects.toThrow(/not valid/);
    const left = (await app.inject({ method: "GET", url: "/v1/auth/sessions", headers: asLaptop })).json().sessions;
    expect(left.map((s: { id: string }) => s.id)).toEqual([laptop.sessionId]);
    await app.close();
  });

  it("changes the password only with the current one, keeps this device and signs out the others", async () => {
    const store = sessionStore(pool);
    const tokens = tokenService(store, keys.privateKey);
    const mail = memoryMailer();
    const acc = accounts({
      store,
      tokens,
      mail,
      breached: async (p) => p === "password123",
      appUrl: "http://admin.test",
    });
    const e = `${ulid().toLowerCase()}@example.com`;
    await acc.register({ email: e, password: "correct horse battery", name: "Dana" });
    await acc.verifyEmail(/token=([\w-]+)/.exec(mail.sent.at(-1)!.text)![1]!);
    const here = await acc.login({ email: e, password: "correct horse battery" });
    const there = await acc.login({ email: e, password: "correct horse battery" });
    const userId = verifyAccessToken(here.accessToken, keys.publicKey).userId!;
    const change = (current: string, next: string) =>
      acc.changePassword({ userId, sessionId: here.sessionId, current, next });

    await expect(change("not my password", "a brand new phrase")).rejects.toThrow(/current password is wrong/);
    await expect(change("correct horse battery", "password123")).rejects.toThrow(/breach/);
    await change("correct horse battery", "a brand new phrase");
    await expect(tokens.refresh(there.refreshToken)).rejects.toThrow(/not valid/);
    await tokens.refresh(here.refreshToken); // this device stays signed in
    await expect(acc.login({ email: e, password: "correct horse battery" })).rejects.toThrow(/wrong/);
    await acc.login({ email: e, password: "a brand new phrase" });
  });
});

describe.runIf(() => available)("sign-in lockout (FR-2.9)", () => {
  it("pauses an account or an IP after 10 wrong passwords in 15 minutes, and tells the account holder once", async () => {
    const store = sessionStore(pool);
    const mail = memoryMailer();
    const acc = accounts({
      store,
      tokens: tokenService(store, keys.privateKey),
      mail,
      breached: async () => false,
      appUrl: "http://admin.test",
    });
    const e = `${ulid().toLowerCase()}@example.com`;
    await acc.register({ email: e, password: "correct horse battery", name: "Dana" });
    await acc.verifyEmail(/token=([\w-]+)/.exec(mail.sent.at(-1)!.text)![1]!);
    const ip = `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    const login = (password: string, from = ip, email = e) => acc.login({ email, password, ip: from });

    // A right password clears earlier mistakes.
    for (let i = 0; i < 5; i++) await expect(login("nope")).rejects.toThrow(/wrong/);
    await login("correct horse battery");
    const sentBefore = mail.sent.length;
    for (let i = 0; i < SIGN_IN_LIMIT; i++) await expect(login("nope", `10.8.0.${i}`)).rejects.toThrow(/wrong/);
    expect(mail.sent.length).toBe(sentBefore + 1);
    expect(mail.sent.at(-1)).toMatchObject({ to: e, subject: "Someone kept trying to sign in to your Rally account" });
    // Now even the right password waits, from any IP, and no more emails go out.
    await expect(login("correct horse battery", "10.7.0.1")).rejects.toMatchObject({ type: "rate-limited" });
    await expect(login("nope", "10.7.0.2")).rejects.toThrow(/Too many sign-in attempts/);
    expect(mail.sent.length).toBe(sentBefore + 1);
    // After 15 minutes it works again.
    await pool.query("UPDATE sign_in_failures SET at = at - interval '16 minutes' WHERE email = $1", [e]);
    await login("correct horse battery", "10.7.0.3");

    // One IP trying many accounts is paused too, but other IPs aren't.
    for (let i = 0; i < SIGN_IN_LIMIT; i++)
      await expect(login("nope", ip, `nobody${i}-${ulid().toLowerCase()}@example.com`)).rejects.toThrow(/wrong/);
    await expect(login("correct horse battery", ip)).rejects.toMatchObject({ type: "rate-limited" });
    await login("correct horse battery", "10.7.0.4");
  });
});

describe.runIf(() => available)("web sign-in with an HTTP-only refresh cookie (TDD §17.1)", () => {
  it("sets the cookie instead of returning the refresh token, refreshes from it, and clears it on logout", async () => {
    const env = { ACCESS_TOKEN_SIGNING_KEY: b64(keys.privateKey, "pkcs8"), BREACHED_PASSWORD_CHECK: "off" };
    const { app, contextHeaders } = await testService(service, { env, pool });
    const e = `${ulid().toLowerCase()}@example.com`;
    const userId = ulid();
    const { hashPassword } = await import("../src/auth/passwords.js");
    await sessionStore(pool).createUser({
      id: userId,
      email: e,
      name: "Nadia",
      passwordHash: await hashPassword("correct horse battery"),
    });
    await sessionStore(pool).markEmailVerified(userId);
    const web = { ...contextHeaders(), "x-rally-client": "web" };

    const login = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      headers: web,
      payload: { email: e, password: "correct horse battery" },
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().refreshToken).toBeUndefined();
    const cookie = String(login.headers["set-cookie"]);
    expect(cookie).toMatch(/^rally_refresh=[\w-]{40,}; Max-Age=2592000; Path=\/v1\/auth; HttpOnly; SameSite=Strict$/);
    const jar = cookie.split(";")[0]!;

    const refreshed = await app.inject({
      method: "POST",
      url: "/v1/auth/refresh",
      headers: { ...web, cookie: jar },
      payload: {},
    });
    expect(refreshed.statusCode).toBe(200);
    const jar2 = String(refreshed.headers["set-cookie"]).split(";")[0]!;
    expect(jar2).not.toBe(jar);

    const signedIn = {
      ...contextHeaders({
        userId,
        sessionId: verifyAccessToken(refreshed.json().accessToken, keys.publicKey).sessionId!,
      }),
      "x-rally-client": "web",
    };
    expect((await app.inject({ method: "GET", url: "/v1/auth/me", headers: signedIn })).json()).toEqual({
      id: userId,
      email: e,
      name: "Nadia",
      demo: false,
      language: "en",
      memberships: [],
    });
    const out = await app.inject({
      method: "POST",
      url: "/v1/auth/logout",
      headers: { ...signedIn, cookie: jar2 },
      payload: {},
    });
    expect(out.statusCode).toBe(204);
    expect(String(out.headers["set-cookie"])).toMatch(/^rally_refresh=; Max-Age=0/);
    expect((await app.inject({ method: "POST", url: "/v1/auth/refresh", headers: web, payload: {} })).statusCode).toBe(
      401,
    );
    await app.close();
  });
});

describe.runIf(() => available)("agency ownership and switching (FR-1.1)", () => {
  it("makes the signing-up user the owner on tenant.created, then lets them act in that agency only", async () => {
    const env = { ACCESS_TOKEN_SIGNING_KEY: b64(keys.privateKey, "pkcs8"), BREACHED_PASSWORD_CHECK: "off" };
    const { app, contextHeaders } = await testService(service, { env, pool });
    const userId = await newUser();
    const s = await tokenService(sessionStore(pool), keys.privateKey).startSession(userId);
    const asUser = contextHeaders({ userId, sessionId: s.sessionId });
    const tenantId = ulid();
    const switchTo = (id: string) =>
      app.inject({ method: "POST", url: "/v1/auth/switch-agency", headers: asUser, payload: { tenantId: id } });

    expect((await switchTo(tenantId)).statusCode).toBe(403); // not a member yet

    const handler = service.handlers![0]!;
    const event = {
      data: {
        tenantId,
        slug: "alpha",
        ownerEmail: "o@x.test",
        businessType: "events",
        plan: "pro",
        ownerUserId: userId,
      },
    };
    const client = await pool.connect();
    try {
      await handler.handle(event as never, client);
      await handler.handle(event as never, client); // delivered twice: still one membership
    } finally {
      client.release();
    }
    const me = await app.inject({ method: "GET", url: "/v1/auth/me", headers: asUser });
    expect(me.json().memberships).toEqual([{ tenantId, role: "owner" }]);

    const switched = await switchTo(tenantId);
    expect(switched.statusCode).toBe(200);
    expect(verifyAccessToken(switched.json().accessToken, keys.publicKey)).toMatchObject({ userId, tenantId });
    // The next refresh keeps acting in the agency.
    const next = await tokenService(sessionStore(pool), keys.privateKey).refresh(s.refreshToken);
    expect(verifyAccessToken(next.accessToken, keys.publicKey).tenantId).toBe(tenantId);
    await app.close();
  });
});

describe.runIf(() => available)("team and invitations (FR-2.4)", () => {
  it("an owner invites by email; the link creates the account and the membership once; roles guard the team", async () => {
    const { defineService } = await import("@rally/service-kit");
    const { teamRoutes } = await import("../src/team.js");
    const { noBreachCheck } = await import("../src/auth/passwords.js");
    const mail = memoryMailer();
    const team = defineService({
      name: "identity",
      port: 4101,
      database: true,
      routes: (v1, { pool: p }) =>
        teamRoutes(v1, { pool: p!, mail, appUrl: "http://app.test", breached: noBreachCheck }),
    });
    const { app, contextHeaders } = await testService(team, { pool });
    const tenantId = ulid();
    const ownerId = await newUser();
    await pool.query("INSERT INTO memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, 'owner')", [
      ulid(),
      tenantId,
      ownerId,
    ]);
    const asOwner = contextHeaders({ userId: ownerId, tenantId });
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, headers = asOwner, payload?: object) =>
      app.inject({ method, url: `/v1${url}`, headers, ...(payload ? { payload } : {}) });

    const sent = await call("POST", "/team/invites", asOwner, { email: "Rina@Example.test", role: "planner" });
    expect(sent.statusCode).toBe(201);
    const link = /join\?token=(\S+)/.exec(mail.sent.at(-1)!.text)![1]!;
    expect(mail.sent.at(-1)!.to).toBe("rina@example.test");
    expect((await call("GET", "/team")).json().invites).toHaveLength(1);

    const view = await call("GET", `/public/invites/${link}`, contextHeaders());
    expect(view.json()).toEqual({ email: "rina@example.test", role: "planner", hasAccount: false });
    const joined = await call("POST", `/public/invites/${link}/accept`, contextHeaders(), {
      name: "Rina",
      password: "a-long-password-9",
    });
    expect(joined.statusCode).toBe(200);
    expect((await call("POST", `/public/invites/${link}/accept`, contextHeaders(), { password: "x" })).statusCode).toBe(
      404,
    );

    const list = (await call("GET", "/team")).json();
    expect(list.invites).toHaveLength(0);
    const rina = list.members.find((m: { email: string }) => m.email === "rina@example.test");
    expect(rina).toMatchObject({ name: "Rina", role: "planner", you: false });

    // A planner can see the team but not change it; the last owner can't be demoted.
    const asRina = contextHeaders({ userId: rina.userId, tenantId });
    expect((await call("GET", "/team", asRina)).json().myRole).toBe("planner");
    expect((await call("POST", "/team/invites", asRina, { email: "x@example.test", role: "owner" })).statusCode).toBe(
      403,
    );
    expect((await call("PUT", `/team/members/${ownerId}`, asOwner, { role: "finance" })).statusCode).toBe(409);
    expect((await call("PUT", `/team/members/${rina.userId}`, asOwner, { role: "finance" })).statusCode).toBe(204);

    // Suspend: Rina is shut out until resumed; owners can't suspend themselves or the last owner.
    expect((await call("POST", `/team/members/${ownerId}/suspend`, asOwner)).statusCode).toBe(409);
    expect((await call("POST", `/team/members/${rina.userId}/suspend`, asRina)).statusCode).toBe(403);
    expect((await call("POST", `/team/members/${rina.userId}/suspend`, asOwner)).statusCode).toBe(204);
    expect((await call("GET", "/team", asRina)).statusCode).toBe(403);
    expect((await call("GET", "/team")).json().members).toContainEqual(
      expect.objectContaining({ userId: rina.userId, suspended: true }),
    );
    expect((await call("POST", `/team/members/${rina.userId}/resume`, asOwner)).statusCode).toBe(204);
    expect((await call("GET", "/team", asRina)).statusCode).toBe(200);

    expect((await call("DELETE", `/team/members/${rina.userId}`)).statusCode).toBe(204);
    expect((await call("GET", "/team", asRina)).statusCode).toBe(403);
    await app.close();
  });
});

describe.runIf(() => available)("role in the access token (FR-2.10)", () => {
  it("carries the member's role in the agency, and none without an agency", async () => {
    const tokens = tokenService(sessionStore(pool), keys.privateKey);
    const userId = await newUser();
    const tenantId = ulid();
    await pool.query("INSERT INTO memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, 'finance')", [
      ulid(),
      tenantId,
      userId,
    ]);
    const s = await tokens.startSession(userId);
    expect(verifyAccessToken(s.accessToken, keys.publicKey).role).toBeUndefined();
    const switched = await tokens.switchTenant(userId, s.sessionId, tenantId);
    expect(verifyAccessToken(switched.accessToken, keys.publicKey)).toMatchObject({ tenantId, role: "finance" });
  });
});

describe.runIf(() => available)("plan limit: users (FR-1.2)", () => {
  it("counts members and open invitations against the plan, and refuses one more with a 402", async () => {
    const { defineService } = await import("@rally/service-kit");
    const { teamRoutes } = await import("../src/team.js");
    const { noBreachCheck } = await import("../src/auth/passwords.js");
    const mail = memoryMailer();
    const team = defineService({
      name: "identity",
      port: 4101,
      database: true,
      routes: (v1, { pool: p }) =>
        teamRoutes(v1, { pool: p!, mail, appUrl: "http://app.test", breached: noBreachCheck }),
    });
    const { app, contextHeaders } = await testService(team, { pool });
    const tenantId = ulid();
    const ownerId = await newUser();
    await pool.query("INSERT INTO memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, 'owner')", [
      ulid(),
      tenantId,
      ownerId,
    ]);
    await pool.query("INSERT INTO tenant_plans (tenant_id, plan) VALUES ($1, 'starter')", [tenantId]);
    const invite = (email: string) =>
      app.inject({
        method: "POST",
        url: "/v1/team/invites",
        headers: contextHeaders({ userId: ownerId, tenantId }),
        payload: { email, role: "planner" },
      });
    // Starter has room for 3: the owner and two invitations.
    expect((await invite("a@example.test")).statusCode).toBe(201);
    expect((await invite("b@example.test")).statusCode).toBe(201);
    const refused = await invite("c@example.test");
    expect(refused.statusCode).toBe(402);
    expect(refused.json().detail).toMatch(/room for 3 people/);
    // Sending an invitation again to someone already invited replaces it, so it still fits.
    expect((await invite("b@example.test")).statusCode).toBe(201);
    await app.close();
  });
});

describe.runIf(() => available)("trial reminders and read-only mode (FR-1.4)", () => {
  it("emails each owner before the trial ends, and makes access tokens read-only once it has ended", async () => {
    const { identityRuntime } = await import("../src/service.js");
    const mail = memoryMailer();
    identityRuntime.mail = mail;
    identityRuntime.appUrl = "http://app.test";
    const tokens = tokenService(sessionStore(pool), keys.privateKey);
    const ownerId = await newUser();
    const plannerId = await newUser();
    const tenantId = ulid();
    for (const [userId, role] of [
      [ownerId, "owner"],
      [plannerId, "planner"],
    ]) {
      await pool.query("INSERT INTO memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)", [
        ulid(),
        tenantId,
        userId,
        role,
      ]);
    }
    const handler = (type: string) => service.handlers!.find((h) => h.event.type === type)!;
    const deliver = async (type: string, data: object) => {
      const c = await pool.connect();
      try {
        await handler(type).handle({ id: ulid(), type, tenantId, data } as never, c);
      } finally {
        c.release();
      }
    };
    await deliver("tenant.trial-ending", { tenantId, daysLeft: 3, trialEndsAt: "2027-01-15T09:30:00.000Z" });
    expect(mail.sent).toHaveLength(1); // the owner only
    expect(mail.sent[0]).toMatchObject({
      to: `${ownerId.toLowerCase()}@example.com`,
      subject: "Your Rally trial ends in 3 days",
    });
    expect(mail.sent[0]!.text).toMatch(/15 January 2027/);

    // A new enquiry given to the planner by the agency's rule (FR-3.15) reaches them by email.
    const leadId = ulid();
    await deliver("lead.assigned", { leadId, assigneeUserId: plannerId, rule: "round-robin" });
    expect(mail.sent).toHaveLength(2);
    expect(mail.sent[1]).toMatchObject({
      to: `${plannerId.toLowerCase()}@example.com`,
      subject: "A new enquiry is yours in Rally",
    });
    expect(mail.sent[1]!.text).toContain(`http://app.test/pipeline?lead=${leadId}`);
    // Someone suspended since then gets nothing.
    await pool.query("UPDATE memberships SET suspended_at = now() WHERE tenant_id = $1 AND user_id = $2", [
      tenantId,
      plannerId,
    ]);
    await deliver("lead.assigned", { leadId: ulid(), assigneeUserId: plannerId, rule: "form" });
    expect(mail.sent).toHaveLength(2);
    await pool.query("UPDATE memberships SET suspended_at = NULL WHERE tenant_id = $1 AND user_id = $2", [
      tenantId,
      plannerId,
    ]);

    const s = await tokens.startSession(plannerId);
    const before = await tokens.switchTenant(plannerId, s.sessionId, tenantId);
    expect(verifyAccessToken(before.accessToken, keys.publicKey).readOnly).toBeUndefined();
    await deliver("tenant.status-changed", { tenantId, from: "trialing", to: "read_only", reason: "trial-ended" });
    const after = await tokens.switchTenant(plannerId, s.sessionId, tenantId);
    expect(verifyAccessToken(after.accessToken, keys.publicKey)).toMatchObject({ tenantId, readOnly: true });
    // Paying brings it back.
    await deliver("tenant.status-changed", { tenantId, from: "read_only", to: "active", reason: "paid" });
    const paid = await tokens.switchTenant(plannerId, s.sessionId, tenantId);
    expect(verifyAccessToken(paid.accessToken, keys.publicKey).readOnly).toBeUndefined();
  });
});

describe.runIf(() => available)("several roles per member (FR-2.4, FR-2.10)", () => {
  it("an owner gives planner and finance together; the token carries both; owner can't be combined", async () => {
    const { defineService } = await import("@rally/service-kit");
    const { teamRoutes } = await import("../src/team.js");
    const { noBreachCheck } = await import("../src/auth/passwords.js");
    const changed: string[] = [];
    const team = defineService({
      name: "identity",
      port: 4101,
      database: true,
      routes: (v1, { pool: p }) =>
        teamRoutes(v1, {
          pool: p!,
          mail: memoryMailer(),
          appUrl: "http://app.test",
          breached: noBreachCheck,
          accessChanged: async (t, u) => void changed.push(`${t}:${u}`),
        }),
    });
    const { app, contextHeaders } = await testService(team, { pool });
    const tenantId = ulid();
    const ownerId = await newUser();
    const memberId = await newUser();
    for (const [userId, role] of [
      [ownerId, "owner"],
      [memberId, "planner"],
    ]) {
      await pool.query("INSERT INTO memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)", [
        ulid(),
        tenantId,
        userId,
        role,
      ]);
    }
    const asOwner = contextHeaders({ userId: ownerId, tenantId });
    const put = (payload: object) =>
      app.inject({ method: "PUT", url: `/v1/team/members/${memberId}`, headers: asOwner, payload });

    expect((await put({ roles: ["planner", "finance"] })).statusCode).toBe(204);
    // The member's older tokens stop working on their next request (FR-2.10).
    expect(changed).toEqual([`${tenantId}:${memberId}`]);
    const list = await app.inject({ method: "GET", url: "/v1/team", headers: asOwner });
    expect(list.json().members.find((m: { userId: string }) => m.userId === memberId)).toMatchObject({
      role: "planner",
      roles: ["planner", "finance"],
    });
    const tokens = tokenService(sessionStore(pool), keys.privateKey);
    const s = await tokens.startSession(memberId);
    const t = await tokens.switchTenant(memberId, s.sessionId, tenantId);
    expect(verifyAccessToken(t.accessToken, keys.publicKey)).toMatchObject({
      role: "planner",
      roles: ["planner", "finance"],
    });

    expect((await put({ roles: ["owner", "finance"] })).statusCode).toBe(400);
    // Back to one role: the token has just the main role again.
    expect((await put({ role: "finance" })).statusCode).toBe(204);
    const one = await tokens.switchTenant(memberId, s.sessionId, tenantId);
    const claims = verifyAccessToken(one.accessToken, keys.publicKey);
    expect(claims.role).toBe("finance");
    expect(claims.roles).toBeUndefined();
    await app.close();
  });
});
