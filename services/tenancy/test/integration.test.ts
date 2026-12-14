import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import { ensureBusTables, migrateWithLock } from "@rally/service-kit";
import { createPool, type DbPool } from "@rally/service-kit/db";
import { testService } from "@rally/service-kit/testing";
import { service } from "../src/service.js";

// Runs against the local Docker Postgres as the superuser, in a throwaway database. Skipped without it.
const ADMIN = process.env.TEST_PG_URL ?? "postgres://rally:rally-root@127.0.0.1:5432/rally";
const DB = "rally_tenancy_test";
let pool: DbPool;
let available = false;

beforeAll(async () => {
  const admin = createPool(ADMIN, { max: 1 });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${DB}`);
  } catch (e) {
    console.warn(`tenancy tests skipped: local Postgres not reachable (${(e as Error).message})`);
    return;
  } finally {
    await admin.end();
  }
  const url = new URL(ADMIN);
  url.pathname = `/${DB}`;
  pool = createPool(url.toString(), { max: 5 });
  await migrateWithLock(pool, { folder: new URL("../drizzle", import.meta.url), service: "tenancy" });
  await ensureBusTables(pool); // the outbox, made at start-up in a real run
  available = true;
});
afterAll(async () => {
  await pool?.end();
});

describe.runIf(() => available)("branding (FR-1.6)", () => {
  it("lets the owner set the colour, logo, sender name and footer, and shows them on public pages", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const userId = ulid();
    const slug = `brand-${ulid().slice(-6).toLowerCase()}`;
    const body = { name: "Brand Events", slug, country: "bd", currency: "bdt", contactEmail: "owner@brand.test" };
    const t = (
      await app.inject({ method: "POST", url: "/v1/tenant", headers: contextHeaders({ userId }), payload: body })
    ).json();
    const tenantId = t.id ?? t.tenantId;
    const owner = contextHeaders({ userId, tenantId, role: "owner" });
    const planner = contextHeaders({ userId: ulid(), tenantId, role: "planner" });
    const call = (h: Record<string, string>, method: "GET" | "PUT", url: string, payload?: object) =>
      app.inject({ method, url: `/v1${url}`, headers: h, ...(payload ? { payload } : {}) });
    const pub = () => app.inject({ method: "GET", url: `/v1/public/branding/${tenantId}`, headers: contextHeaders() });

    expect((await call(owner, "GET", "/tenant/branding")).json()).toEqual({
      color: null,
      logoUrl: null,
      senderName: null,
      footer: null,
      contactPhone: null,
    });
    const brand = {
      color: "#1F4E8C",
      logoUrl: "https://cdn.brand.test/logo.png",
      senderName: "Brand Events Team",
      footer: "Brand Events · Gulshan 2, Dhaka · 01711-000000",
      contactPhone: "01711-223344",
    };
    expect((await call(planner, "PUT", "/tenant/branding", brand)).statusCode).toBe(403);
    expect((await call(owner, "PUT", "/tenant/branding", { ...brand, color: "blue" })).statusCode).toBe(400);
    expect(
      (await call(owner, "PUT", "/tenant/branding", { ...brand, logoUrl: "http://x.test/a.png" })).statusCode,
    ).toBe(400);
    expect((await call(owner, "PUT", "/tenant/branding", { ...brand, contactPhone: "12345" })).statusCode).toBe(400);
    // A local Bangladeshi mobile is stored in +880 form, ready for WhatsApp and the dialler (FR-5.6).
    expect((await call(owner, "PUT", "/tenant/branding", brand)).json()).toEqual({
      ...brand,
      color: "#1f4e8c",
      contactPhone: "+8801711223344",
    });
    // Public pages get the name, colour, logo and footer, never the sender setting.
    expect((await pub()).json()).toEqual({
      name: "Brand Events",
      color: "#1f4e8c",
      logoUrl: "https://cdn.brand.test/logo.png",
      senderName: null,
      footer: "Brand Events · Gulshan 2, Dhaka · 01711-000000",
      contactPhone: "+8801711223344",
    });
    // Clearing a field takes it off.
    await call(owner, "PUT", "/tenant/branding", { ...brand, logoUrl: "" });
    expect((await pub()).json().logoUrl).toBeNull();
    await call(owner, "PUT", "/tenant/branding", { ...brand, contactPhone: "" });
    expect((await pub()).json().contactPhone).toBeNull();
    expect(
      (await app.inject({ method: "GET", url: `/v1/public/branding/${ulid()}`, headers: contextHeaders() })).statusCode,
    ).toBe(404);
    await app.close();
  });
});

describe.runIf(() => available)("agency sign-up (FR-1.1)", () => {
  it("creates the agency on a 14-day Pro trial and announces it with its owner", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const userId = ulid();
    const asUser = contextHeaders({ userId });
    const slug = `alpha-${ulid().slice(-6).toLowerCase()}`;
    const body = { name: "Alpha Events", slug, country: "bd", currency: "bdt", contactEmail: "nadia@alpha.test" };

    expect(
      (await app.inject({ method: "GET", url: `/v1/tenant/slug-available?slug=${slug}`, headers: asUser })).json(),
    ).toEqual({ available: true });
    const res = await app.inject({ method: "POST", url: "/v1/tenant", headers: asUser, payload: body });
    expect(res.statusCode).toBe(201);
    const t = res.json();
    expect(t).toMatchObject({
      slug,
      name: "Alpha Events",
      country: "BD",
      currency: "BDT",
      plan: "pro",
      status: "trialing",
    });
    const days = (Date.parse(t.trialEndsAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThanOrEqual(14);

    const { rows } = await pool.query("SELECT type, envelope FROM outbox WHERE envelope->>'tenantId' = $1", [t.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].type).toBe("tenant.created");
    expect(JSON.stringify(rows[0].envelope)).toContain(userId);

    // Taken, reserved and malformed addresses.
    expect((await app.inject({ method: "POST", url: "/v1/tenant", headers: asUser, payload: body })).statusCode).toBe(
      409,
    );
    expect(
      (await app.inject({ method: "GET", url: `/v1/tenant/slug-available?slug=${slug}`, headers: asUser })).json(),
    ).toMatchObject({ available: false });
    for (const bad of ["ab", "admin", "-alpha", "Alpha Events"]) {
      const r = await app.inject({
        method: "POST",
        url: "/v1/tenant",
        headers: asUser,
        payload: { ...body, slug: bad },
      });
      expect(r.statusCode, bad).toBe(bad === "Alpha Events" ? 400 : 400);
    }

    // Acting in the agency, the owner sees it with its trial end.
    const current = await app.inject({
      method: "GET",
      url: "/v1/tenant",
      headers: contextHeaders({ userId, tenantId: t.id }),
    });
    expect(current.json()).toMatchObject({ id: t.id, trialEndsAt: t.trialEndsAt });
    expect((await app.inject({ method: "GET", url: "/v1/tenant", headers: asUser })).statusCode).toBe(404);

    // The portal finds it by its address, without signing in.
    const pub = await app.inject({ method: "GET", url: `/v1/public/agencies/${slug}`, headers: contextHeaders() });
    expect(pub.json()).toEqual({ tenantId: t.id, slug, name: "Alpha Events", hosts: [] });
    expect(
      (await app.inject({ method: "GET", url: "/v1/public/agencies/nobody-here", headers: contextHeaders() }))
        .statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: "POST", url: "/v1/tenant", headers: contextHeaders(), payload: body })).statusCode,
    ).toBe(401);
    await app.close();
  });
});
