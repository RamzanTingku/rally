import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import { ensureBusTables, migrateWithLock } from "@rally/service-kit";
import { createPool, type DbPool } from "@rally/service-kit/db";
import type { Ai, AiRequest, AiSpeech } from "@rally/service-kit";
import { testService } from "@rally/service-kit/testing";
import { salesService } from "../src/service.js";
import { memoryMailer } from "../src/mail.js";
import { runValidity } from "../src/validity.js";
import { LINK_DAYS_AFTER_EVENT } from "../src/db/quotes.js";

const mailer = memoryMailer();
const service = salesService({ mailer });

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

describe.runIf(() => available)("sending a quote (FR-4.5)", () => {
  it("resets the client's link on request and stops links 90 days after the event (FR-2.8)", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const pub = contextHeaders();
    const id = (
      await app.inject({
        method: "POST",
        url: "/v1/quotes",
        headers: as,
        payload: { clientName: "Link Test", title: "Mehendi", guests: 50 },
      })
    ).json().id;
    const reset = () => app.inject({ method: "POST", url: `/v1/quotes/${id}/link/reset`, headers: as });
    // No link before the quote is sent.
    expect((await reset()).statusCode).toBe(404);
    const q = (await app.inject({ method: "GET", url: `/v1/quotes/${id}`, headers: as })).json();
    await app.inject({
      method: "PUT",
      url: `/v1/quotes/${id}`,
      headers: as,
      payload: {
        ...q,
        lines: [
          { name: "Stage", unit: "each", qtyMilli: 1000, unitPriceMinor: 50_000, unitCostMinor: 0, discountBp: 0 },
        ],
      },
    });
    const first = (
      await app.inject({ method: "POST", url: `/v1/quotes/${id}/send`, headers: as, payload: { via: "link" } })
    ).json().link as string;
    const open = (link: string) =>
      app.inject({ method: "GET", url: `/v1/public/quotes/${link.split("/q/")[1]}`, headers: pub });
    expect((await open(first)).statusCode).toBe(200);

    const r = await reset();
    expect(r.statusCode).toBe(200);
    const second = r.json().link as string;
    expect(second).not.toBe(first);
    expect(r.json().quote.link).toBe(second);
    expect((await open(first)).statusCode).toBe(404);
    expect((await open(second)).statusCode).toBe(200);

    // 90 days after the event the link still works; the day after, it doesn't.
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    await pool.query("UPDATE quotes SET event_date = $2 WHERE id = $1", [id, daysAgo(LINK_DAYS_AFTER_EVENT)]);
    expect((await open(second)).statusCode).toBe(200);
    await pool.query("UPDATE quotes SET event_date = $2 WHERE id = $1", [id, daysAgo(LINK_DAYS_AFTER_EVENT + 1)]);
    expect((await open(second)).statusCode).toBe(404);
    await app.close();
  });

  it("sends by email or WhatsApp with a private link, counts opens, and never shows cost to the client", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const leadId = ulid();
    const id = (
      await app.inject({
        method: "POST",
        url: "/v1/quotes",
        headers: as,
        payload: { clientName: "Sadia Islam", title: "Two-day wedding", guests: 100, leadId },
      })
    ).json().id;
    const send = (payload: object) =>
      app.inject({ method: "POST", url: `/v1/quotes/${id}/send`, headers: as, payload });

    // No email on file, then no lines: refused.
    expect((await send({ via: "email" })).json().errors).toEqual([
      { path: "clientEmail", message: "Add the client's email first" },
    ]);
    expect((await send({ via: "link" })).statusCode).toBe(400);

    const q = (await app.inject({ method: "GET", url: `/v1/quotes/${id}`, headers: as })).json();
    await app.inject({
      method: "PUT",
      url: `/v1/quotes/${id}`,
      headers: as,
      payload: {
        ...q,
        clientEmail: "sadia@example.test",
        clientPhone: "+8801678990011",
        lines: [
          {
            name: "Dinner",
            unit: "per_guest",
            qtyMilli: 1000,
            unitPriceMinor: 100_000,
            unitCostMinor: 70_000,
            discountBp: 1000,
          },
        ],
      },
    });

    const sent = await send({ via: "email", message: "Lovely to meet you!" });
    expect(sent.statusCode).toBe(200);
    const { link, quote } = sent.json();
    expect(link).toMatch(/^http:\/\/localhost:3001\/q\/[\w-]{32}$/);
    expect(quote).toMatchObject({ status: "sent", sentVia: "email", openCount: 0, link });
    expect(mailer.sent.at(-1)).toMatchObject({ to: "sadia@example.test", subject: "Quote Q-0001: Two-day wedding" });
    expect(mailer.sent.at(-1)!.text).toContain("Lovely to meet you!");
    expect(mailer.sent.at(-1)!.text).toContain(link);
    expect(mailer.sent.at(-1)!.text).toContain("103,500.00"); // 100 × 1,000 − 10% = 90,000 + 15% VAT

    // WhatsApp again: same link, a wa.me link with the message ready.
    const wa = (await send({ via: "whatsapp" })).json();
    expect(wa.link).toBe(link);
    expect(wa.whatsappUrl).toMatch(/^https:\/\/wa\.me\/8801678990011\?text=/);
    expect(decodeURIComponent(wa.whatsappUrl)).toContain(link);
    // Sent quotes can't be edited in place.
    const edit = await app.inject({
      method: "PUT",
      url: `/v1/quotes/${id}`,
      headers: as,
      payload: { ...q, version: wa.quote.version },
    });
    expect(edit.statusCode).toBe(409);

    // The client opens it, twice: no cost, no margin, opens counted.
    const token = link.split("/q/")[1];
    const pub = contextHeaders();
    const view = await app.inject({ method: "GET", url: `/v1/public/quotes/${token}`, headers: pub });
    expect(view.statusCode).toBe(200);
    expect(view.json()).toMatchObject({
      tenantId,
      number: 1,
      status: "sent",
      expired: false,
      subtotalMinor: 9_000_000,
      discountMinor: 0,
      vatMinor: 1_350_000,
      totalMinor: 10_350_000,
      lines: [{ name: "Dinner", qtyMilli: 100_000, unitPriceMinor: 100_000, amountMinor: 9_000_000 }],
    });
    expect(JSON.stringify(view.json())).not.toMatch(/cost|margin/i);
    await app.inject({ method: "GET", url: `/v1/public/quotes/${token}`, headers: pub });
    const after = (await app.inject({ method: "GET", url: `/v1/quotes/${id}`, headers: as })).json();
    expect(after.openCount).toBe(2);
    expect(after.firstOpenedAt).not.toBeNull();
    expect(
      (await app.inject({ method: "GET", url: `/v1/public/quotes/${"x".repeat(32)}`, headers: pub })).statusCode,
    ).toBe(404);

    // Leads hears about it, once per send.
    const { rows } = await pool.query(
      "SELECT envelope FROM outbox WHERE type = 'quote.sent' AND envelope->>'tenantId' = $1 ORDER BY created_at",
      [tenantId],
    );
    expect(rows.map((r) => r.envelope.data)).toEqual([
      { quoteId: id, number: 1, via: "email", leadId },
      { quoteId: id, number: 1, via: "whatsapp", leadId },
    ]);
    await app.close();
  });
});

describe.runIf(() => available)("low-margin quote approval (FR-4.4)", () => {
  it("a planner can't send below the minimum margin until the owner approves, and the decision is kept", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const planner = contextHeaders({ userId: ulid(), tenantId, role: "planner" });
    const owner = contextHeaders({ userId: ulid(), tenantId, role: "owner" });
    const call = (h: Record<string, string>, method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
      app.inject({ method, url: `/v1${url}`, headers: h, ...(payload ? { payload } : {}) });
    const quote = async (unitCostMinor: number) => {
      const id = (
        await call(planner, "POST", "/quotes", { clientName: "Nadia", title: "Office party", guests: 50 })
      ).json().id;
      const q = (await call(planner, "GET", `/quotes/${id}`)).json();
      const line = {
        name: "Dinner",
        unit: "per_guest",
        qtyMilli: 1000,
        unitPriceMinor: 100_000,
        unitCostMinor,
        discountBp: 0,
      };
      expect((await call(planner, "PUT", `/quotes/${id}`, { ...q, lines: [line] })).statusCode).toBe(200);
      return id as string;
    };
    const margin = async (id: string, h = planner) => (await call(h, "GET", `/quotes/${id}/margin`)).json();
    const send = (id: string, h = planner) => call(h, "POST", `/quotes/${id}/send`, { via: "link" });

    expect((await margin(await quote(70_000))).state).toBe("not-needed"); // 30%
    const low = await quote(90_000); // 10%
    expect(await margin(low)).toMatchObject({ state: "needed", minMarginBp: 1500, canDecide: false });
    const refused = await send(low);
    expect([refused.statusCode, refused.json().detail]).toEqual([
      403,
      "This quote's margin is 10%, below your agency's 15%. Ask the owner to approve it first.",
    ]);
    expect((await call(planner, "POST", `/quotes/${low}/margin/decide`, { approve: true })).statusCode).toBe(403);

    // The planner asks; the owner sees it waiting, rejects with a note, then approves the second ask.
    expect((await call(planner, "POST", `/quotes/${low}/margin/request`)).json().state).toBe("requested");
    expect((await call(planner, "GET", "/quote-approvals")).json().quotes).toEqual([]);
    expect((await call(owner, "GET", "/quote-approvals")).json().quotes).toMatchObject([
      { id: low, title: "Office party" },
    ]);
    expect((await margin(low, owner)).canDecide).toBe(true);
    const no = await call(owner, "POST", `/quotes/${low}/margin/decide`, {
      approve: false,
      note: "Raise the dinner price",
    });
    expect(no.json()).toMatchObject({ state: "rejected", note: "Raise the dinner price" });
    expect((await call(owner, "GET", "/quote-approvals")).json().quotes).toEqual([]);
    expect((await send(low)).statusCode).toBe(403);
    await call(planner, "POST", `/quotes/${low}/margin/request`);
    expect((await call(owner, "POST", `/quotes/${low}/margin/decide`, { approve: true })).json().state).toBe(
      "approved",
    );
    expect((await send(low)).statusCode).toBe(200);

    // An edit after approval needs a new one; the owner may send a low-margin quote themselves, which is recorded.
    const edited = await quote(90_000);
    await call(planner, "POST", `/quotes/${edited}/margin/request`);
    await call(owner, "POST", `/quotes/${edited}/margin/decide`, { approve: true });
    const q = (await call(planner, "GET", `/quotes/${edited}`)).json();
    await call(planner, "PUT", `/quotes/${edited}`, { ...q, guests: 60 });
    expect((await margin(edited)).state).toBe("needed");
    expect((await send(edited, owner)).statusCode).toBe(200);
    expect(
      (await pool.query("SELECT margin_decision, margin_decision_note FROM quotes WHERE id = $1", [edited])).rows[0],
    ).toEqual({ margin_decision: "approved", margin_decision_note: "Sent by the owner" });

    // The owner can lower the minimum.
    expect((await call(planner, "PUT", "/quote-settings", { minMarginBp: 500 })).statusCode).toBe(403);
    expect((await call(owner, "PUT", "/quote-settings", { minMarginBp: 500 })).statusCode).toBe(204);
    expect((await margin(await quote(90_000))).state).toBe("not-needed");
    await app.close();
  });
});

describe.runIf(() => available)("quote expiry and reminder (FR-4.8)", () => {
  it("reminds the client once while the quote is out, then expires it after its last day", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const id = (
      await app.inject({
        method: "POST",
        url: "/v1/quotes",
        headers: as,
        payload: {
          clientName: "Rafiq Chowdhury",
          clientEmail: "rafiq@example.test",
          title: "50th birthday",
          lines: [{ name: "Cake", unit: "each", qtyMilli: 1000, unitPriceMinor: 500_000, unitCostMinor: 300_000 }],
        },
      })
    ).json().id;
    const deps = { pool, mailer, portalUrl: "http://portal.test" };
    const job = (kind: "remind" | "expire") => ({ kind, quoteId: id, tenantId });
    const q = (await app.inject({ method: "GET", url: `/v1/quotes/${id}`, headers: as })).json();
    const lastDay = new Date(`${q.validUntil}T00:00:00Z`);
    const dhakaNoon = (d: Date, days: number) => new Date(d.getTime() + days * 86_400_000 + 6 * 3_600_000);

    // A draft gets neither.
    expect(await runValidity(deps, job("remind"), dhakaNoon(lastDay, -2))).toBe("skipped");
    await app.inject({ method: "POST", url: `/v1/quotes/${id}/send`, headers: as, payload: { via: "link" } });

    const before = mailer.sent.length;
    expect(await runValidity(deps, job("remind"), dhakaNoon(lastDay, -2))).toBe("reminded");
    expect(await runValidity(deps, job("remind"), dhakaNoon(lastDay, -2))).toBe("skipped"); // once only
    expect(mailer.sent.length).toBe(before + 1);
    expect(mailer.sent.at(-1)).toMatchObject({ to: "rafiq@example.test" });
    expect(mailer.sent.at(-1)!.text).toMatch(/http:\/\/portal\.test\/q\/[\w-]{32}/);

    // On its last day it is still valid; the day after, it expires.
    expect(await runValidity(deps, job("expire"), dhakaNoon(lastDay, 0))).toBe("skipped");
    expect(await runValidity(deps, job("expire"), dhakaNoon(lastDay, 1))).toBe("expired");
    const after = (await app.inject({ method: "GET", url: `/v1/quotes/${id}`, headers: as })).json();
    expect(after.status).toBe("expired");
    // An expired quote can't be sent again (a new version is needed, BRL-03).
    expect(
      (await app.inject({ method: "POST", url: `/v1/quotes/${id}/send`, headers: as, payload: { via: "link" } }))
        .statusCode,
    ).toBe(409);
    await app.close();
  });
});

describe.runIf(() => available)("the client accepts or asks for changes (FR-4.6, FR-5.2)", () => {
  it("lets the agency fix a sent quote on the same link, and refuses impossible or long-past dates", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const pub = contextHeaders();
    const lines = [{ name: "Stage", unit: "each", qtyMilli: 1000, unitPriceMinor: 50_000, unitCostMinor: 100 }];
    const payload = { clientName: "Date Test", title: "Wedding", guests: 100, lines };
    const create = (eventDate: string) =>
      app.inject({ method: "POST", url: "/v1/quotes", headers: as, payload: { ...payload, eventDate } });

    // A year typed as 545 is refused with a message people understand.
    const bad = await create("0545-06-30");
    expect(bad.statusCode).toBe(400);
    expect(bad.json().detail).toBe("Check the year of the date");

    const in30 = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const v1 = (await create(in30)).json().id as string;
    const post = (id: string, what: string, body: object = {}, headers = as) =>
      app.inject({ method: "POST", url: `/v1/quotes/${id}/${what}`, headers, payload: body });
    // Drafts are edited directly; only a quote that is out gets a new version.
    expect((await post(v1, "revise")).statusCode).toBe(409);

    const link = (await post(v1, "send", { via: "link" })).json().link as string;
    // A quote saved before the check, with the wrong year: its link is dead, and it can't be sent again as it is.
    await pool.query("UPDATE quotes SET event_date = '0545-06-30' WHERE id = $1", [v1]);
    const open = () => app.inject({ method: "GET", url: `/v1/public/quotes/${link.split("/q/")[1]}`, headers: pub });
    expect((await open()).statusCode).toBe(404);
    const again = await post(v1, "send", { via: "link" });
    expect(again.statusCode).toBe(400);
    expect(again.json().detail).toContain("Correct the date first");

    // Another agency can't touch it.
    expect((await post(v1, "revise", {}, contextHeaders({ userId: ulid(), tenantId: ulid() }))).statusCode).toBe(404);
    const v2 = (await post(v1, "revise")).json().id as string;
    expect((await post(v1, "revise")).json().id).toBe(v2); // a double click opens the same draft
    const get = async (id: string) =>
      (await app.inject({ method: "GET", url: `/v1/quotes/${id}`, headers: as })).json();
    expect(await get(v1)).toMatchObject({ status: "revised", nextId: v2 });
    const draft = await get(v2);
    expect(draft).toMatchObject({ status: "draft", revision: 2, changeNote: null, lines: [{ name: "Stage" }] });

    const saved = await app.inject({
      method: "PUT",
      url: `/v1/quotes/${v2}`,
      headers: as,
      payload: { ...draft, eventDate: in30 },
    });
    expect(saved.statusCode).toBe(200);
    expect((await post(v2, "send", { via: "link" })).json().link).toBe(link);
    const seen = await open();
    expect(seen.statusCode).toBe(200);
    expect(seen.json()).toMatchObject({ revision: 2, eventDate: in30, canRespond: true });
    await app.close();
  });

  it("asks for changes on version 1, accepts version 2 on the same link, and locks it", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const pub = contextHeaders();
    const leadId = ulid();
    const line = (name: string, unitPriceMinor: number) => ({
      name,
      unit: "each",
      qtyMilli: 1000,
      unitPriceMinor,
      unitCostMinor: 100,
    });
    const v1 = (
      await app.inject({
        method: "POST",
        url: "/v1/quotes",
        headers: as,
        payload: { clientName: "Nusrat Jahan", title: "Holud night", leadId, lines: [line("Stage", 50_000)] },
      })
    ).json().id;
    const { link } = (
      await app.inject({ method: "POST", url: `/v1/quotes/${v1}/send`, headers: as, payload: { via: "link" } })
    ).json();
    const token = link.split("/q/")[1];
    const view = async () =>
      (await app.inject({ method: "GET", url: `/v1/public/quotes/${token}`, headers: pub })).json();
    const post = (what: string, payload: object) =>
      app.inject({ method: "POST", url: `/v1/public/quotes/${token}/${what}`, headers: pub, payload });

    expect(await view()).toMatchObject({ revision: 1, canRespond: true, lines: [{ name: "Stage", change: null }] });
    expect((await post("accept", { name: "Nusrat Jahan", agree: false })).statusCode).toBe(400);
    expect((await post("changes", { comment: "Please add mehendi artists" })).statusCode).toBe(200);
    expect(await view()).toMatchObject({ revision: 1, status: "revised", canRespond: false });
    expect((await post("accept", { name: "Nusrat Jahan", agree: true })).statusCode).toBe(409);

    // The planner gets version 2 as a draft with the note, edits it and sends it: the same link shows it.
    const old = (await app.inject({ method: "GET", url: `/v1/quotes/${v1}`, headers: as })).json();
    expect(old).toMatchObject({ status: "revised", link }); // until version 2 is sent
    const v2 = old.nextId;
    const draft = (await app.inject({ method: "GET", url: `/v1/quotes/${v2}`, headers: as })).json();
    expect(draft).toMatchObject({
      number: 1,
      revision: 2,
      status: "draft",
      previousId: v1,
      changeNote: "Please add mehendi artists",
      lines: [{ name: "Stage" }],
    });
    const { id: _i, number: _n, leadId: _l, currency: _c, status: _s, totals: _t, ...rest } = draft;
    await app.inject({
      method: "PUT",
      url: `/v1/quotes/${v2}`,
      headers: as,
      payload: {
        clientName: rest.clientName,
        clientPhone: rest.clientPhone,
        clientEmail: rest.clientEmail,
        title: rest.title,
        eventDate: rest.eventDate,
        guests: rest.guests,
        discountBp: rest.discountBp,
        vatBp: rest.vatBp,
        notes: rest.notes,
        terms: rest.terms,
        validUntil: rest.validUntil,
        version: rest.version,
        lines: [line("Stage", 45_000), line("Mehendi artists", 20_000)],
      },
    });
    const resent = (
      await app.inject({ method: "POST", url: `/v1/quotes/${v2}/send`, headers: as, payload: { via: "link" } })
    ).json();
    expect(resent.link).toBe(link);
    expect(await view()).toMatchObject({
      revision: 2,
      canRespond: true,
      lines: [
        { name: "Stage", change: "changed" },
        { name: "Mehendi artists", change: "new" },
      ],
    });

    // Accepting records who, when and from where, and locks the quote; a second click is fine.
    expect((await post("accept", { name: "Nusrat Jahan", agree: true })).statusCode).toBe(200);
    expect((await post("accept", { name: "Nusrat Jahan", agree: true })).statusCode).toBe(200);
    expect(await view()).toMatchObject({ status: "accepted", canRespond: false, acceptedName: "Nusrat Jahan" });
    expect((await post("changes", { comment: "One more thing" })).statusCode).toBe(409);
    const { rows } = await pool.query("SELECT accepted_ip FROM quotes WHERE id = $1", [v2]);
    expect(rows[0].accepted_ip).toBeTruthy();
    const accepted = (await app.inject({ method: "GET", url: `/v1/quotes/${v2}`, headers: as })).json();
    expect(accepted).toMatchObject({ status: "accepted", acceptedName: "Nusrat Jahan" });
    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/v1/quotes/${v2}`,
          headers: as,
          payload: { ...rest, version: accepted.version, lines: [] },
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (await app.inject({ method: "GET", url: "/v1/quotes", headers: as }))
        .json()
        .quotes.map((q: { revision: number; status: string }) => [q.revision, q.status]),
    ).toEqual(
      expect.arrayContaining([
        [1, "revised"],
        [2, "accepted"],
      ]),
    );

    const events = await pool.query(
      "SELECT type, envelope FROM outbox WHERE envelope->>'tenantId' = $1 AND type IN ('quote.accepted', 'quote.changes-requested') ORDER BY created_at",
      [tenantId],
    );
    expect(events.rows.map((r) => [r.type, r.envelope.data])).toEqual([
      [
        "quote.changes-requested",
        { quoteId: v2, previousId: v1, number: 1, revision: 2, comment: "Please add mehendi artists", leadId },
      ],
      [
        "quote.accepted",
        {
          quoteId: v2,
          number: 1,
          revision: 2,
          acceptedName: "Nusrat Jahan",
          total: { amountMinor: 74_750, currency: "BDT" },
          leadId,
          title: "Holud night",
          guests: 0,
          clientName: "Nusrat Jahan",
          costMinor: 200,
          vatMinor: 9_750,
        },
      ],
    ]);
    await app.close();
  });

  it("can't accept a quote past its date", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const as = contextHeaders({ userId: ulid(), tenantId: ulid() });
    const id = (
      await app.inject({
        method: "POST",
        url: "/v1/quotes",
        headers: as,
        payload: {
          clientName: "Arif",
          title: "Picnic",
          lines: [{ name: "Bus", unit: "each", qtyMilli: 1000, unitPriceMinor: 1000, unitCostMinor: 0 }],
        },
      })
    ).json().id;
    const { link } = (
      await app.inject({ method: "POST", url: `/v1/quotes/${id}/send`, headers: as, payload: { via: "link" } })
    ).json();
    await pool.query("UPDATE quotes SET valid_until = '2020-01-01' WHERE id = $1", [id]);
    const token = link.split("/q/")[1];
    const pub = contextHeaders();
    expect((await app.inject({ method: "GET", url: `/v1/public/quotes/${token}`, headers: pub })).json()).toMatchObject(
      {
        expired: true,
        canRespond: false,
      },
    );
    const r = await app.inject({
      method: "POST",
      url: `/v1/public/quotes/${token}/accept`,
      headers: pub,
      payload: { name: "Arif Hossain", agree: true },
    });
    expect(r.statusCode).toBe(409);
    await app.close();
  });
});

describe.runIf(() => available)("a quote from a pasted message (FR-16.1)", () => {
  const answer = {
    clientName: "Tania Hossain",
    phone: "01712345678",
    email: "not an email",
    eventType: "wedding",
    title: "Wedding reception",
    eventDate: "2027-02-12",
    guests: 300,
    budget: 500_000,
    lines: [] as { ref: string; quantity: number; reason: string }[],
    notInCatalogue: ["Fireworks"],
  };

  it("writes down a spoken request, and refuses anything that isn't a recording (FR-16.6)", async () => {
    const heard: AiSpeech[] = [];
    const ai = { transcribe: async (r: AiSpeech) => (heard.push(r), "Wedding for 200 guests") } as unknown as Ai;
    const { app, contextHeaders } = await testService(salesService({ mailer, ai }), { pool });
    const tenantId = ulid();
    const headers = contextHeaders({ userId: ulid(), tenantId });
    const listen = (audio: string, h: Record<string, string> = headers) =>
      app.inject({
        method: "POST",
        url: "/v1/quotes/ai-listen",
        headers: h,
        payload: { audio, language: "bn" },
      });
    const sound = Buffer.from("sound").toString("base64");
    const r = await listen(`data:audio/webm;codecs=opus;base64,${sound}`);
    expect([r.statusCode, r.json()]).toEqual([200, { text: "Wedding for 200 guests" }]);
    expect(heard).toEqual([{ tenantId, audio: Buffer.from("sound"), type: "audio/webm", language: "bn" }]);
    expect((await listen(`data:audio/mp4;codecs=mp4a.40.2;base64,${sound}`)).statusCode).toBe(200);
    expect((await listen(`data:audio/webm;base64,${"A".repeat(2_000_000)}`)).statusCode).toBe(200);
    for (const bad of [`data:text/html;base64,${sound}`, "https://example.test/a.webm", "data:audio/webm;base64,"])
      expect((await listen(bad)).statusCode).toBe(400);
    expect((await listen(`data:audio/webm;base64,${sound}`, {})).statusCode).toBeGreaterThanOrEqual(400);
    expect(heard).toHaveLength(3);
    const off = await testService(salesService({ mailer, ai: null }), { pool });
    const refused = await off.app.inject({
      method: "POST",
      url: "/v1/quotes/ai-listen",
      headers: off.contextHeaders({ userId: ulid(), tenantId }),
      payload: { audio: `data:audio/webm;base64,${sound}`, language: "en" },
    });
    expect(refused.statusCode).toBe(503);
  });

  it("uses only this agency's items at catalogue prices, saves nothing, and keeps costs from the AI", async () => {
    const asked: AiRequest<never>[] = [];
    const ai = {
      ask: async (r: AiRequest<never>) => {
        asked.push(r);
        const refs = (r.data.catalogue as { ref: string; name: string }[]).map((c) => c.ref);
        // The model repeats a line, makes one up and asks for a silly quantity.
        return {
          ...answer,
          lines: [...refs, refs[0]!, "i99"].map((ref) => ({ ref, quantity: 2, reason: "asked for it" })),
        };
      },
    } as unknown as Ai;
    const { app, contextHeaders } = await testService(salesService({ mailer, ai }), { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    const item = (headers: Record<string, string>, payload: object) =>
      app.inject({ method: "POST", url: "/v1/catalog/items", headers, payload });
    await item(as, { name: "Kacchi dinner", unit: "per_guest", costMinor: 90_000, priceMinor: 125_000 });
    await item(as, { name: "Stage", unit: "each", costMinor: 4_000_000, priceMinor: 5_500_000 });
    await item(other, { name: "Someone else's secret item", unit: "each", costMinor: 1, priceMinor: 2 });

    const r = await app.inject({
      method: "POST",
      url: "/v1/quotes/ai-draft",
      headers: as,
      payload: { message: "Apu, 12 Feb e 300 joner biye, stage ar kacchi lagbe" },
    });
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d.lines.map((l: { name: string; qtyMilli: number }) => [l.name, l.qtyMilli])).toEqual([
      ["Kacchi dinner", 1000],
      ["Stage", 2000],
    ]);
    // (300 x 1,250 + 2 x 55,000) + 15% VAT
    expect(d.totalMinor).toBe(55_775_000);
    expect(d).toMatchObject({ guests: 300, budgetMinor: 50_000_000, clientEmail: null, notInCatalogue: ["Fireworks"] });
    const sent = JSON.stringify(asked[0]!.data);
    expect(sent).not.toContain("secret");
    expect(sent).not.toMatch(/cost|9_?0_?000|4000000/i);
    expect((await app.inject({ method: "GET", url: "/v1/quotes", headers: as })).json().quotes).toEqual([]);
    await app.close();
  });

  it("says so when AI is off", async () => {
    const { app, contextHeaders } = await testService(salesService({ mailer, ai: null }), { pool });
    const headers = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect((await app.inject({ method: "GET", url: "/v1/ai", headers })).json()).toEqual({ enabled: false });
    const r = await app.inject({
      method: "POST",
      url: "/v1/quotes/ai-draft",
      headers,
      payload: { message: "A wedding" },
    });
    expect(r.statusCode).toBe(503);
    await app.close();
  });
});
