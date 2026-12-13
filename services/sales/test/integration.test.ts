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

describe.runIf(() => available)("quotes (FR-4.3)", () => {
  it("numbers drafts per agency, prices per head, keeps copied prices, and refuses a stale save", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const item = (
      await app.inject({
        method: "POST",
        url: "/v1/catalog/items",
        headers: as,
        payload: { name: "Kacchi dinner", unit: "per_guest", costMinor: 90_000, priceMinor: 125_000 },
      })
    ).json().id;

    const dinner = {
      section: "Catering",
      catalogItemId: item,
      name: "Kacchi dinner",
      unit: "per_guest",
      qtyMilli: 1000,
      unitPriceMinor: 125_000,
      unitCostMinor: 90_000,
    };
    const create = (payload: object) => app.inject({ method: "POST", url: "/v1/quotes", headers: as, payload });
    const first = await create({
      clientName: "Farhana Akter",
      title: "Wedding reception",
      guests: 200,
      lines: [dinner],
    });
    expect(first.statusCode).toBe(201);
    const leadId = ulid();
    const second = await create({ clientName: "Tanvir Hasan", title: "Sales conference", eventDate: "", leadId });
    // From an enquiry: the leads service hears about it and links it on the timeline (FR-3.16).
    const { rows: drafted } = await pool.query(
      "SELECT envelope FROM outbox WHERE type = 'quote.drafted' AND envelope->>'tenantId' = $1 ORDER BY created_at",
      [tenantId],
    );
    expect(drafted.map((r) => r.envelope.data)).toEqual([
      { quoteId: first.json().id, number: 1 },
      { quoteId: second.json().id, number: 2, leadId },
    ]);
    const otherAgency = contextHeaders({ userId: ulid(), tenantId: ulid() });
    await app.inject({
      method: "POST",
      url: "/v1/quotes",
      headers: otherAgency,
      payload: { clientName: "X", title: "Y" },
    });

    const q = (await app.inject({ method: "GET", url: `/v1/quotes/${first.json().id}`, headers: as })).json();
    expect(q).toMatchObject({ number: 1, status: "draft", version: 1, vatBp: 1500, currency: "BDT", guests: 200 });
    expect(q.totals).toMatchObject({
      netMinor: 25_000_000,
      vatMinor: 3_750_000,
      totalMinor: 28_750_000,
      marginBp: 2800,
    });
    expect(Date.parse(q.validUntil) - Date.parse(new Date().toISOString().slice(0, 10))).toBe(14 * 86_400_000);
    expect(
      (await app.inject({ method: "GET", url: `/v1/quotes/${second.json().id}`, headers: as })).json().number,
    ).toBe(2);

    // A later catalogue price change leaves the quote alone.
    await app.inject({
      method: "PUT",
      url: `/v1/catalog/items/${item}`,
      headers: as,
      payload: { name: "Kacchi dinner", unit: "per_guest", costMinor: 99_000, priceMinor: 150_000 },
    });
    const again = (await app.inject({ method: "GET", url: `/v1/quotes/${q.id}`, headers: as })).json();
    expect(again.lines[0].unitPriceMinor).toBe(125_000);

    // Save: more guests, a décor line with a line discount, 10% off, VAT stays.
    const save = (version: number, guests: number) =>
      app.inject({
        method: "PUT",
        url: `/v1/quotes/${q.id}`,
        headers: as,
        payload: {
          clientName: "Farhana Akter",
          clientPhone: "+8801712345678",
          clientEmail: "",
          title: "Wedding reception",
          eventDate: "2027-02-14",
          guests,
          discountBp: 1000,
          vatBp: 1500,
          notes: "Menu tasting included",
          terms: null,
          validUntil: "2027-01-10",
          version,
          lines: [
            dinner,
            {
              section: "Décor",
              name: "Stage décor",
              unit: "each",
              qtyMilli: 1000,
              unitPriceMinor: 8_000_000,
              unitCostMinor: 5_500_000,
              discountBp: 500,
            },
          ],
        },
      });
    const saved = await save(1, 250);
    expect(saved.json()).toEqual({ id: q.id, version: 2 });
    const stale = await save(1, 300);
    expect(stale.statusCode).toBe(409);
    const now = (await app.inject({ method: "GET", url: `/v1/quotes/${q.id}`, headers: as })).json();
    expect(now).toMatchObject({ guests: 250, version: 2, clientEmail: null, eventDate: "2027-02-14" });
    // 250 × 1,250 = 312,500; décor 80,000 − 5% = 76,000; 10% off 388,500 = 38,850; net 349,650; VAT 52,447.50
    expect(now.totals).toMatchObject({ netMinor: 34_965_000, vatMinor: 5_244_750, totalMinor: 40_209_750 });
    expect(now.lines.map((l: { section: string }) => l.section)).toEqual(["Catering", "Décor"]);

    const list = (await app.inject({ method: "GET", url: "/v1/quotes", headers: as })).json().quotes;
    expect(list.map((x: { number: number }) => x.number)).toEqual([1, 2]);
    expect(list[0]).toMatchObject({ totalMinor: 40_209_750, marginMinor: 34_965_000 - (250 * 90_000 + 5_500_000) });
    expect(
      (await app.inject({ method: "GET", url: "/v1/quotes?q=conference", headers: as })).json().quotes,
    ).toHaveLength(1);
    // Other agencies can neither see nor change it.
    expect((await app.inject({ method: "GET", url: `/v1/quotes/${q.id}`, headers: otherAgency })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/v1/quotes", headers: otherAgency })).json().quotes).toHaveLength(
      1,
    );
    await app.close();
  });
});
