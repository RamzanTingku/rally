import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import { ensureBusTables, migrateWithLock } from "@rally/service-kit";
import { createPool, type DbPool } from "@rally/service-kit/db";
import { testService } from "@rally/service-kit/testing";
import { service } from "../src/service.js";

// Runs against the local Docker Postgres as the superuser, in a throwaway database. Skipped without it.
const ADMIN = process.env.TEST_PG_URL ?? "postgres://rally:rally-root@127.0.0.1:5432/rally";
const DB = "rally_sales_test";
let pool: DbPool;
let available = false;

beforeAll(async () => {
  const admin = createPool(ADMIN, { max: 1 });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${DB}`);
  } catch (e) {
    console.warn(`sales tests skipped: local Postgres not reachable (${(e as Error).message})`);
    return;
  } finally {
    await admin.end();
  }
  const url = new URL(ADMIN);
  url.pathname = `/${DB}`;
  pool = createPool(url.toString(), { max: 5 });
  await migrateWithLock(pool, { folder: new URL("../drizzle", import.meta.url), service: "sales" });
  await ensureBusTables(pool);
  available = true;
});
afterAll(async () => {
  await pool?.end();
});

describe.runIf(() => available)("catalogue (FR-4.2)", () => {
  it("keeps items and packages per agency, with markup, package totals and archiving", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const post = (url: string, payload: object) => app.inject({ method: "POST", url, headers: as, payload });

    const dinner = await post("/v1/catalog/items", {
      name: "Kacchi dinner",
      category: "Catering",
      unit: "per_guest",
      costMinor: 90_000,
      priceMinor: 125_000,
      vendorName: "Star Caterers",
    });
    expect(dinner.statusCode).toBe(201);
    // A 25% markup on ৳55,000 cost → ৳68,750.
    const stage = await post("/v1/catalog/items", {
      name: "Stage décor",
      category: "Décor",
      unit: "each",
      costMinor: 5_500_000,
      markupBp: 2_500,
    });
    const photo = await post("/v1/catalog/items", {
      name: "Photographer",
      unit: "per_hour",
      costMinor: 200_000,
      priceMinor: 300_000,
    });
    expect((await post("/v1/catalog/items", { name: "No price", unit: "each", costMinor: 1 })).json().errors).toEqual([
      expect.objectContaining({ path: "body.priceMinor" }),
    ]);

    const pkg = await post("/v1/catalog/packages", {
      name: "Wedding essentials",
      parts: [
        { itemId: dinner.json().id, qtyMilli: 1000 },
        { itemId: stage.json().id, qtyMilli: 1000 },
        { itemId: photo.json().id, qtyMilli: 6000 },
      ],
    });
    expect(pkg.statusCode).toBe(201);
    const badPkg = await post("/v1/catalog/packages", { name: "Bad", parts: [{ itemId: ulid(), qtyMilli: 1000 }] });
    expect(badPkg.statusCode).toBe(400);
    expect(badPkg.json().errors).toEqual([{ path: "parts.0.itemId", message: "Pick an item from your catalogue" }]);

    const list = (await app.inject({ method: "GET", url: "/v1/catalog", headers: as })).json();
    expect(list.items.map((i: { name: string }) => i.name)).toEqual(["Photographer", "Kacchi dinner", "Stage décor"]);
    expect(list.items.find((i: { name: string }) => i.name === "Stage décor").priceMinor).toBe(6_875_000);
    expect(list.packages[0]).toMatchObject({
      name: "Wedding essentials",
      currency: "BDT",
      fixedPriceMinor: 6_875_000 + 1_800_000,
      fixedCostMinor: 5_500_000 + 1_200_000,
      perGuestPriceMinor: 125_000,
      perGuestCostMinor: 90_000,
    });
    expect(list.packages[0].parts.map((p: { name: string }) => p.name)).toEqual([
      "Kacchi dinner",
      "Stage décor",
      "Photographer",
    ]);

    // Search by name or category.
    const find = async (q: string) =>
      (await app.inject({ method: "GET", url: `/v1/catalog?q=${encodeURIComponent(q)}`, headers: as })).json().items
        .length;
    expect(await find("cater")).toBe(1);
    expect(await find("100%")).toBe(0);

    // Price change: the package follows; archiving hides it from the list until asked for.
    const upd = await app.inject({
      method: "PUT",
      url: `/v1/catalog/items/${dinner.json().id}`,
      headers: as,
      payload: { name: "Kacchi dinner", unit: "per_guest", costMinor: 95_000, priceMinor: 130_000 },
    });
    expect(upd.statusCode).toBe(200);
    const after = (await app.inject({ method: "GET", url: "/v1/catalog", headers: as })).json();
    expect(after.packages[0].perGuestPriceMinor).toBe(130_000);
    await app.inject({
      method: "PUT",
      url: `/v1/catalog/${photo.json().id}/archived`,
      headers: as,
      payload: { archived: true },
    });
    expect((await app.inject({ method: "GET", url: "/v1/catalog", headers: as })).json().items).toHaveLength(2);
    expect(
      (await app.inject({ method: "GET", url: "/v1/catalog?archived=true", headers: as })).json().items,
    ).toHaveLength(3);
    // An archived item can't go into a new package.
    expect(
      (await post("/v1/catalog/packages", { name: "Old", parts: [{ itemId: photo.json().id, qtyMilli: 1000 }] }))
        .statusCode,
    ).toBe(400);

    // Another agency sees none of it and can't change it.
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect((await app.inject({ method: "GET", url: "/v1/catalog", headers: other })).json()).toEqual({
      items: [],
      packages: [],
    });
    const steal = await app.inject({
      method: "PUT",
      url: `/v1/catalog/items/${dinner.json().id}`,
      headers: other,
      payload: { name: "x", unit: "each", costMinor: 0, priceMinor: 0 },
    });
    expect(steal.statusCode).toBe(404);
    expect(
      (await app.inject({ method: "GET", url: "/v1/catalog", headers: contextHeaders({ userId: ulid() }) })).statusCode,
    ).toBe(403);
    await app.close();
  });
});
