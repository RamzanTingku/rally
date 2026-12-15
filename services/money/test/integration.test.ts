import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import { ensureBusTables, migrateWithLock } from "@rally/service-kit";
import { createPool, type DbPool } from "@rally/service-kit/db";
import { testService } from "@rally/service-kit/testing";
import { moneyService } from "../src/service.js";
import { memoryMailer } from "../src/mail.js";

const mailer = memoryMailer();
const service = moneyService({ mailer });

// Runs against the local Docker Postgres as the superuser, in a throwaway database. Skipped without it.
const ADMIN = process.env.TEST_PG_URL ?? "postgres://rally:rally-root@127.0.0.1:5432/rally";
const DB = "rally_money_test";
let pool: DbPool;
let available = false;

beforeAll(async () => {
  const admin = createPool(ADMIN, { max: 1 });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${DB}`);
  } catch (e) {
    console.warn(`money tests skipped: local Postgres not reachable (${(e as Error).message})`);
    return;
  } finally {
    await admin.end();
  }
  const url = new URL(ADMIN);
  url.pathname = `/${DB}`;
  pool = createPool(url.toString(), { max: 5 });
  await migrateWithLock(pool, { folder: new URL("../drizzle", import.meta.url), service: "money" });
  await ensureBusTables(pool);
  available = true;
});
afterAll(async () => {
  await pool?.end();
});

describe.runIf(() => available)("invoices (FR-10.2, BRL-09, BRL-10)", () => {
  it("numbers per agency per year, VAT per line, part payments, paid, void keeps its number", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const call = (method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
      app.inject({ method, url: `/v1${url}`, headers: as, ...(payload ? { payload } : {}) });
    const draft = {
      clientName: "Farhana Akter",
      clientPhone: "01711223344",
      title: "Wedding deposit",
      dueDate: "2020-01-31",
      lines: [
        { description: "Deposit 30%", qtyMilli: 1000, unitPriceMinor: 10_000_000, vatBp: 1500 },
        { description: "Service charge", qtyMilli: 2500, unitPriceMinor: 1_000, vatBp: 0 },
      ],
    };
    const ra = await call("POST", "/invoices", draft);
    const a = ra.json();
    const b = (await call("POST", "/invoices", { ...draft, title: "Second" })).json();
    const year = new Date(Date.now() + 6 * 3_600_000).getUTCFullYear();
    expect([a.number, b.number]).toEqual([`INV-${year}-0001`, `INV-${year}-0002`]);
    expect(a).toMatchObject({
      status: "draft",
      subtotalMinor: 10_002_500,
      vatMinor: 1_500_000,
      totalMinor: 11_502_500,
    });
    // Another agency starts at 0001.
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect(
      (await app.inject({ method: "POST", url: "/v1/invoices", headers: other, payload: draft })).json().number,
    ).toBe(`INV-${year}-0001`);
    expect((await app.inject({ method: "GET", url: `/v1/invoices/${a.id}`, headers: other })).statusCode).toBe(404);

    // Can't pay a draft; send it; it is overdue (due 2020); pay in two parts; more than the balance is refused.
    expect(
      (await call("POST", `/invoices/${a.id}/payments`, { amountMinor: 100, method: "cash", paidOn: "2026-12-13" }))
        .statusCode,
    ).toBe(409);
    expect((await call("POST", `/invoices/${a.id}/send`)).json()).toMatchObject({ status: "sent", overdue: true });
    expect((await call("PUT", `/invoices/${a.id}`, { ...draft, version: 1 })).statusCode).toBe(409);
    expect((await call("GET", "/invoices?status=overdue")).json().invoices.map((i: { id: string }) => i.id)).toEqual([
      a.id,
    ]);
    const part = (
      await call("POST", `/invoices/${a.id}/payments`, {
        amountMinor: 5_000_000,
        method: "bkash",
        paidOn: "2026-12-13",
        reference: "TX123",
      })
    ).json();
    expect(part).toMatchObject({ status: "partially_paid", paidMinor: 5_000_000, balanceMinor: 6_502_500 });
    expect(
      (
        await call("POST", `/invoices/${a.id}/payments`, {
          amountMinor: 6_502_501,
          method: "cash",
          paidOn: "2026-12-13",
        })
      ).statusCode,
    ).toBe(400);
    const paid = (
      await call("POST", `/invoices/${a.id}/payments`, { amountMinor: 6_502_500, method: "bank", paidOn: "2026-12-14" })
    ).json();
    expect(paid).toMatchObject({ status: "paid", overdue: false, balanceMinor: 0 });
    expect(paid.payments).toHaveLength(2);
    expect((await call("POST", `/invoices/${a.id}/void`, { reason: "Mistake" })).statusCode).toBe(409);

    // Void keeps the number, can't be paid or sent; the next invoice gets the next number.
    const v = (await call("POST", `/invoices/${b.id}/void`, { reason: "Raised twice" })).json();
    expect(v).toMatchObject({ status: "void", number: b.number, balanceMinor: 0 });
    expect((await call("POST", `/invoices/${b.id}/send`)).statusCode).toBe(409);
    expect((await call("POST", "/invoices", draft)).json().number).toBe(`INV-${year}-0003`);
    // A client's invoices by phone, written either way (FR-4.1).
    expect((await call("GET", "/invoices?phone=%2B8801711223344")).json().invoices).toHaveLength(3);
    expect((await call("GET", "/invoices?phone=01811223344")).json().invoices).toHaveLength(0);

    const { rows } = await pool.query("SELECT type FROM outbox WHERE envelope->>'tenantId' = $1 ORDER BY created_at", [
      tenantId,
    ]);
    expect(rows.map((r) => r.type)).toEqual([
      "invoice.issued",
      "payment.succeeded",
      "payment.succeeded",
      "invoice.paid",
    ]);
    await app.close();
  });
});

describe.runIf(() => available)("an accepted quote gets its invoices (FR-4.7, BRL-04)", () => {
  it("issues a 30% deposit, drafts 50% and 20%, once; paying the deposit publishes invoice.paid", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const quoteId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const handler = service.handlers![0]!;
    const event = {
      tenantId,
      data: {
        quoteId,
        number: 4,
        revision: 2,
        acceptedName: "Farhana Akter",
        total: { amountMinor: 1_000_001, currency: "BDT" },
        title: "Wedding reception",
        eventDate: "2099-02-14",
        clientName: "Farhana Akter",
      },
    };
    const c = await pool.connect();
    try {
      await handler.handle(event as never, c);
      await handler.handle(event as never, c); // delivered twice: still three invoices
    } finally {
      c.release();
    }
    const list = (await app.inject({ method: "GET", url: `/v1/invoices?quoteId=${quoteId}`, headers: as })).json()
      .invoices;
    const byDue = [...list].sort((a: { dueDate: string }, b: { dueDate: string }) =>
      a.dueDate.localeCompare(b.dueDate),
    );
    expect(
      byDue.map((i: { totalMinor: number; status: string; dueDate: string }) => [
        i.totalMinor,
        i.status,
        i.dueDate.slice(0, 4),
      ]),
    ).toEqual([
      [300_000, "sent", String(new Date().getUTCFullYear())],
      [500_001, "draft", "2099"],
      [200_000, "draft", "2099"],
    ]);
    expect(byDue[1].dueDate).toBe("2099-01-31");
    expect(byDue[2].dueDate).toBe("2099-02-21");
    const deposit = byDue[0];
    expect(deposit.title).toBe("Deposit (30%): Wedding reception");
    await app.inject({
      method: "POST",
      url: `/v1/invoices/${deposit.id}/payments`,
      headers: as,
      payload: { amountMinor: 300_000, method: "bkash", paidOn: "2026-12-13" },
    });
    const { rows } = await pool.query(
      "SELECT envelope FROM outbox WHERE type = 'invoice.paid' AND envelope->>'tenantId' = $1",
      [tenantId],
    );
    expect(rows.map((r) => r.envelope.data)).toEqual([
      { invoiceId: deposit.id, quoteId, deposit: true, total: { amountMinor: 300_000, currency: "BDT" } },
    ]);
    // The client's page sees only issued invoices, with no internal fields.
    const pub = (
      await app.inject({ method: "GET", url: `/v1/public/invoices?quote=${quoteId}`, headers: contextHeaders() })
    ).json();
    expect(pub.invoices).toEqual([
      {
        number: deposit.number,
        title: "Deposit (30%): Wedding reception",
        dueDate: deposit.dueDate,
        status: "paid",
        overdue: false,
        currency: "BDT",
        totalMinor: 300_000,
        paidMinor: 300_000,
        balanceMinor: 0,
      },
    ]);
    await app.close();
  });
});

describe("VAT on instalments (BRL-10)", () => {
  it("always adds up to the instalment, whatever the rounding", async () => {
    const { instalmentLines } = await import("../src/schedule.js");
    const { invoiceTotals } = await import("../src/db/invoices.js");
    expect(invoiceTotals(instalmentLines("Deposit", 13_800_000, 1500))).toMatchObject({
      subtotalMinor: 12_000_000,
      vatMinor: 1_800_000,
      totalMinor: 13_800_000,
    });
    for (const vatBp of [0, 500, 750, 1500, 10_000])
      for (let amount = 0; amount < 3000; amount++)
        expect(invoiceTotals(instalmentLines("Deposit", amount, vatBp)).totalMinor).toBe(amount);
  });
});

describe.runIf(() => available)("a quote with VAT (FR-4.7, BRL-10)", () => {
  it("shows each invoice's share of the VAT, adding up to the quote", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const quoteId = ulid();
    const c = await pool.connect();
    try {
      await service.handlers![0]!.handle(
        {
          tenantId,
          data: {
            quoteId,
            number: 5,
            revision: 1,
            acceptedName: "Tania Hossain",
            total: { amountMinor: 46_000_000, currency: "BDT" },
            vatMinor: 6_000_000,
          },
        } as never,
        c,
      );
    } finally {
      c.release();
    }
    const { invoices } = (
      await app.inject({
        method: "GET",
        url: `/v1/invoices?quoteId=${quoteId}`,
        headers: contextHeaders({ userId: ulid(), tenantId }),
      })
    ).json();
    expect(
      invoices
        .map((i: { vatMinor: number; totalMinor: number }) => [i.totalMinor, i.vatMinor])
        .sort((a: number[], b: number[]) => a[0]! - b[0]!),
    ).toEqual([
      [9_200_000, 1_200_000],
      [13_800_000, 1_800_000],
      [23_000_000, 3_000_000],
    ]);
    await app.close();
  });
});

describe.runIf(() => available)("overdue reminders (FR-10.10)", () => {
  it("emails the client while unpaid, at 1, 3 and 7 days after due; stops once paid", async () => {
    const { runOverdue, overdueAt } = await import("../src/overdue.js");
    expect(overdueAt("2027-01-10", 0).toISOString()).toBe("2027-01-11T04:00:00.000Z");
    expect(overdueAt("2027-01-10", 2).toISOString()).toBe("2027-01-17T04:00:00.000Z");
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const inv = (
      await app.inject({
        method: "POST",
        url: "/v1/invoices",
        headers: as,
        payload: {
          clientName: "Rafiq",
          clientEmail: "rafiq@example.test",
          title: "Deposit (30%): Birthday",
          dueDate: "2020-01-01",
          lines: [{ description: "Deposit", qtyMilli: 1000, unitPriceMinor: 500_000, vatBp: 0 }],
        },
      })
    ).json();
    const job = { invoiceId: inv.id, tenantId, step: 0 };
    expect(await runOverdue({ pool, mailer }, job)).toBe("stopped"); // a draft isn't chased
    const before = mailer.sent.length;
    await app.inject({ method: "POST", url: `/v1/invoices/${inv.id}/send`, headers: as });
    // Issuing it emails the invoice; sending again doesn't.
    expect(mailer.sent.at(-1)).toMatchObject({
      to: "rafiq@example.test",
      subject: `Invoice ${inv.number}: Deposit (30%): Birthday`,
    });
    await app.inject({ method: "POST", url: `/v1/invoices/${inv.id}/send`, headers: as });
    expect(mailer.sent.length).toBe(before + 1);
    expect(await runOverdue({ pool, mailer }, job)).toBe("reminded");
    expect(mailer.sent.at(-1)).toMatchObject({
      to: "rafiq@example.test",
      subject: `Reminder: invoice ${inv.number} was due on 2020-01-01`,
    });
    expect(mailer.sent.at(-1)!.text).toContain("5,000.00");
    await app.inject({
      method: "POST",
      url: `/v1/invoices/${inv.id}/payments`,
      headers: as,
      payload: { amountMinor: 500_000, method: "cash", paidOn: "2026-12-13" },
    });
    expect(await runOverdue({ pool, mailer }, { ...job, step: 1 })).toBe("stopped");
    expect(mailer.sent.length).toBe(before + 2);
    await app.close();
  });
});

describe.runIf(() => available)("payments reported by the client (FR-10.4)", () => {
  it("the client reports a bKash payment; verifying records it, rejecting doesn't", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const inv = (
      await app.inject({
        method: "POST",
        url: "/v1/invoices",
        headers: as,
        payload: {
          clientName: "Nusrat",
          title: "Deposit (30%): Holud",
          dueDate: "2027-01-10",
          lines: [{ description: "Deposit", qtyMilli: 1000, unitPriceMinor: 3_000_000, vatBp: 0 }],
        },
      })
    ).json();
    const quote = ulid();
    await pool.query("UPDATE invoices SET quote_id = $2 WHERE id = $1", [inv.id, quote]);
    const report = (body: object) =>
      app.inject({ method: "POST", url: "/v1/public/invoices/claims", headers: contextHeaders(), payload: body });
    const claim = {
      quote,
      number: inv.number,
      method: "bkash",
      reference: "TXN8K2J9Q",
      amountMinor: 1_000_000,
      paidOn: "2026-12-13",
    };
    expect((await report(claim)).statusCode).toBe(404); // a draft can't be paid yet
    await app.inject({ method: "POST", url: `/v1/invoices/${inv.id}/send`, headers: as });
    expect((await report({ ...claim, quote: ulid() })).statusCode).toBe(404); // another quote's link
    expect((await report({ ...claim, amountMinor: 9_000_000 })).statusCode).toBe(400);
    const first = (await report(claim)).json().id;
    const second = (await report({ ...claim, reference: "WRONG123" })).json().id;

    const pending = (await app.inject({ method: "GET", url: "/v1/invoices/claims?status=pending", headers: as })).json()
      .claims;
    expect(pending).toHaveLength(2);
    expect(pending[1]).toMatchObject({
      invoiceNumber: inv.number,
      clientName: "Nusrat",
      method: "bkash",
      reference: "TXN8K2J9Q",
      paidOn: "2026-12-13",
    });

    expect(
      (await app.inject({ method: "POST", url: `/v1/invoices/claims/${first}/verify`, headers: as })).statusCode,
    ).toBe(204);
    expect(
      (await app.inject({ method: "POST", url: `/v1/invoices/claims/${first}/verify`, headers: as })).statusCode,
    ).toBe(409);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/v1/invoices/claims/${second}/reject`,
          headers: as,
          payload: { note: "Not in our bKash statement" },
        })
      ).statusCode,
    ).toBe(204);
    const after = (await app.inject({ method: "GET", url: `/v1/invoices/${inv.id}`, headers: as })).json();
    expect(after).toMatchObject({ status: "partially_paid", paidMinor: 1_000_000 });
    expect(after.payments[0]).toMatchObject({ method: "bkash", reference: "TXN8K2J9Q" });
    await app.close();
  });
});

describe.runIf(() => available)("event expenses (FR-11.1)", () => {
  it("records expenses for an event, totals them, and deletes a mistake", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const eventId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId, role: "owner" });
    const add = (body: object) =>
      app.inject({
        method: "POST",
        url: "/v1/expenses",
        headers: as,
        payload: { eventId, method: "bkash", paidOn: "2026-12-13", ...body },
      });
    const a = (await add({ description: "Catering advance", paidTo: "Dhaka Kitchen", amountMinor: 8_000_000 })).json();
    await add({ description: "Stage lights", amountMinor: 1_500_000, method: "cash" });
    expect((await add({ description: "", amountMinor: 1 })).statusCode).toBe(400);
    const list = async () =>
      (await app.inject({ method: "GET", url: `/v1/expenses?eventId=${eventId}`, headers: as })).json();
    expect((await list()).totalMinor).toBe(9_500_000);
    // Each expense tells the events service the event's running total, for budget alerts (FR-11.3).
    const { rows: sent } = await pool.query(
      `SELECT envelope->'data'->'spent'->>'amountMinor' AS spent FROM outbox
       WHERE type = 'expense.recorded' AND envelope->>'tenantId' = $1 ORDER BY created_at`,
      [tenantId],
    );
    expect(sent.map((r) => Number(r.spent))).toEqual([8_000_000, 9_500_000]);
    expect((await list()).expenses[1]).toMatchObject({
      description: "Catering advance",
      paidTo: "Dhaka Kitchen",
      currency: "BDT",
    });
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect(
      (await app.inject({ method: "GET", url: `/v1/expenses?eventId=${eventId}`, headers: other })).json().totalMinor,
    ).toBe(0);
    expect((await app.inject({ method: "DELETE", url: `/v1/expenses/${a.id}`, headers: as })).statusCode).toBe(204);
    expect((await list()).totalMinor).toBe(1_500_000);
    await app.close();
  });
});

describe.runIf(() => available)("expense approval by role limits (FR-11.2, BRL-07)", () => {
  it("approves within the limit, waits above it, and nobody approves their own above their limit", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const [planner, finance, owner] = [ulid(), ulid(), ulid()];
    const as = (userId: string, role: string) => contextHeaders({ userId, tenantId, role });
    const call = (h: Record<string, string>, method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
      app.inject({ method, url: `/v1${url}`, headers: h, ...(payload ? { payload } : {}) });
    const eventId = ulid();
    const spend = (h: Record<string, string>, amountMinor: number, description = "Taxi") =>
      call(h, "POST", "/expenses", { eventId, description, amountMinor, method: "cash", paidOn: "2026-12-13" });
    const list = async (h = as(finance, "finance")) => (await call(h, "GET", `/expenses?eventId=${eventId}`)).json();
    const events = async () =>
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM outbox WHERE type = 'expense.recorded' AND envelope->>'tenantId' = $1",
          [tenantId],
        )
      ).rows[0].n;

    // A planner's ৳15,000 is within ৳20,000: approved at once. ৳25,000 waits.
    expect((await spend(as(planner, "planner"), 1_500_000)).json().status).toBe("approved");
    const big = (await spend(as(planner, "planner"), 2_500_000, "Generator")).json();
    expect(big.status).toBe("submitted");
    expect(await events()).toBe(1);
    let l = await list();
    expect([l.totalMinor, l.waitingMinor]).toEqual([1_500_000, 2_500_000]);
    expect(l.expenses.find((e: { id: string }) => e.id === big.id).canReview).toBe(true);
    expect((await list(as(planner, "planner"))).expenses.find((e: { id: string }) => e.id === big.id)).toMatchObject({
      mine: true,
      canReview: false,
    });

    // Planners can't approve; finance rejects with a comment; the planner fixes it and it waits again.
    expect((await call(as(planner, "planner"), "POST", `/expenses/${big.id}/approve`)).statusCode).toBe(403);
    expect((await call(as(finance, "finance"), "POST", `/expenses/${big.id}/reject`, { comment: "" })).statusCode).toBe(
      400,
    );
    expect(
      (await call(as(finance, "finance"), "POST", `/expenses/${big.id}/reject`, { comment: "Need the receipt" }))
        .statusCode,
    ).toBe(204);
    expect((await list()).expenses.find((e: { id: string }) => e.id === big.id)).toMatchObject({
      status: "rejected",
      reviewComment: "Need the receipt",
    });
    const fix = {
      description: "Generator (receipt attached)",
      amountMinor: 2_400_000,
      method: "cash",
      paidOn: "2026-12-13",
    };
    expect((await call(as(finance, "finance"), "PUT", `/expenses/${big.id}`, fix)).statusCode).toBe(409); // not theirs
    expect((await call(as(planner, "planner"), "PUT", `/expenses/${big.id}`, fix)).json()).toEqual({
      status: "submitted",
    });
    expect((await call(as(finance, "finance"), "POST", `/expenses/${big.id}/approve`)).statusCode).toBe(204);
    expect((await call(as(finance, "finance"), "POST", `/expenses/${big.id}/approve`)).statusCode).toBe(409);
    l = await list();
    expect([l.totalMinor, l.waitingMinor]).toEqual([3_900_000, 0]);
    expect(await events()).toBe(2);

    // The owner gives finance a ৳50,000 limit: finance's own ৳60,000 needs someone else.
    expect(
      (await call(as(finance, "finance"), "PUT", "/expense-limits/finance", { limitMinor: 5_000_000 })).statusCode,
    ).toBe(403);
    expect(
      (await call(as(owner, "owner"), "PUT", "/expense-limits/finance", { limitMinor: 5_000_000 })).statusCode,
    ).toBe(204);
    expect((await call(as(owner, "owner"), "GET", "/expense-limits")).json().limits).toMatchObject({
      planner: 2_000_000,
      finance: 5_000_000,
      owner: null,
    });
    const own = (await spend(as(finance, "finance"), 6_000_000, "Sound system")).json();
    expect(own.status).toBe("submitted");
    expect((await list()).expenses.find((e: { id: string }) => e.id === own.id).canReview).toBe(false);
    const self = await call(as(finance, "finance"), "POST", `/expenses/${own.id}/approve`);
    expect([self.statusCode, self.json().detail]).toEqual([
      403,
      "You can't approve your own expense above your limit: ask someone else",
    ]);
    expect((await call(as(owner, "owner"), "POST", `/expenses/${own.id}/approve`)).statusCode).toBe(204);
    // Someone with no role in the agency gets nothing approved by themselves.
    expect((await spend(contextHeaders({ userId: ulid(), tenantId }), 100)).json().status).toBe("submitted");
    await app.close();
  });
});

describe.runIf(() => available)("reimbursements and settle-up (FR-11.4)", () => {
  it("owes staff their own-money expenses once approved, and settles every balance to zero", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const [rahim, karim, finance] = [ulid(), ulid(), ulid()];
    const as = (userId: string, role: string) => contextHeaders({ userId, tenantId, role });
    const fin = as(finance, "finance");
    const call = (h: Record<string, string>, method: "GET" | "POST", url: string, payload?: object) =>
      app.inject({ method, url: `/v1${url}`, headers: h, ...(payload ? { payload } : {}) });
    const eventId = ulid();
    const spend = (userId: string, amountMinor: number, paidPersonally = true) =>
      call(as(userId, "planner"), "POST", "/expenses", {
        eventId,
        description: "Rickshaw and tea",
        amountMinor,
        method: "cash",
        paidOn: "2026-12-13",
        paidPersonally,
      });
    const state = async () => (await call(fin, "GET", "/reimbursements")).json();

    expect((await spend(rahim, 300_000)).json()).toMatchObject({ status: "approved", paidPersonally: true });
    await spend(karim, 200_000);
    await spend(karim, 100_000, false); // the agency's own cash: nobody is owed it
    const waiting = (await spend(karim, 2_500_000)).json(); // over the planner limit: not owed until approved
    expect(waiting.status).toBe("submitted");
    // The agency gave Rahim a ৳5,000 cash advance before the event.
    const advance = { from: "agency", to: rahim, amountMinor: 500_000, note: "Cash advance", paidOn: "2026-12-12" };
    expect((await call(as(rahim, "planner"), "POST", "/reimbursements", advance)).statusCode).toBe(403);
    expect((await call(fin, "POST", "/reimbursements", advance)).statusCode).toBe(201);
    expect((await call(fin, "POST", "/reimbursements", { ...advance, to: "agency" })).statusCode).toBe(400);

    let s = await state();
    // Rahim kept ৳2,000 of his advance and Karim is owed ৳2,000: the agency is square, so one transfer settles it.
    expect(s.balances).toEqual([
      { party: karim, balanceMinor: 200_000 },
      { party: rahim, balanceMinor: -200_000 },
    ]);
    expect(s.suggested).toEqual([{ from: rahim, to: karim, amountMinor: 200_000 }]);
    for (const t of s.suggested)
      expect((await call(fin, "POST", "/reimbursements", { ...t, paidOn: "2026-12-14" })).statusCode).toBe(201);
    s = await state();
    expect([s.balances, s.suggested, s.history.length]).toEqual([[], [], 2]);

    // Once approved, Karim's big expense is owed to him.
    expect((await call(fin, "POST", `/expenses/${waiting.id}/approve`)).statusCode).toBe(204);
    expect((await state()).suggested).toEqual([{ from: "agency", to: karim, amountMinor: 2_500_000 }]);
    const other = contextHeaders({ userId: ulid(), tenantId: ulid(), role: "owner" });
    expect((await call(other, "GET", "/reimbursements")).json().balances).toEqual([]);
    await app.close();
  });
});

describe.runIf(() => available)("payments ledger (FR-10.8)", () => {
  it("lists money in and out with filters, and money in equals the invoice payments", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const eventId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId, role: "owner" });
    const call = (method: "GET" | "POST", url: string, payload?: object) =>
      app.inject({ method, url: `/v1${url}`, headers: as, ...(payload ? { payload } : {}) });
    const invoice = async (clientName: string) => {
      const inv = (
        await call("POST", "/invoices", {
          clientName,
          title: "Wedding deposit",
          dueDate: "2027-01-31",
          lines: [{ description: "Deposit", qtyMilli: 1000, unitPriceMinor: 10_000_000, vatBp: 0 }],
        })
      ).json();
      await call("POST", `/invoices/${inv.id}/send`);
      return inv.id as string;
    };
    const farhana = await invoice("Farhana Akter");
    const acme = await invoice("Acme Ltd");
    const pay = (id: string, amountMinor: number, method: string, paidOn: string) =>
      call("POST", `/invoices/${id}/payments`, { amountMinor, method, paidOn, reference: "TX1" });
    await pay(farhana, 3_000_000, "bkash", "2026-12-01");
    await pay(farhana, 2_000_000, "bank", "2026-12-10");
    await pay(acme, 4_000_000, "cash", "2026-12-05");
    await call("POST", "/expenses", {
      eventId,
      description: "Stage lights",
      paidTo: "Light House",
      amountMinor: 1_500_000,
      method: "cash",
      paidOn: "2026-12-06",
    });

    const ledger = async (q = "") => (await call("GET", `/ledger${q}`)).json();
    const all = await ledger();
    expect(
      all.entries.map((e: { direction: string; date: string; amountMinor: number }) => [
        e.direction,
        e.date,
        e.amountMinor,
      ]),
    ).toEqual([
      ["in", "2026-12-10", 2_000_000],
      ["out", "2026-12-06", 1_500_000],
      ["in", "2026-12-05", 4_000_000],
      ["in", "2026-12-01", 3_000_000],
    ]);
    expect(all.entries[0]).toMatchObject({ party: "Farhana Akter", method: "bank", reference: "TX1" });
    expect(all.entries[0].detail).toMatch(/^INV-\d{4}-0001 · Wedding deposit$/);
    expect(all.entries[1]).toMatchObject({ party: "Light House", detail: "Stage lights", eventId });
    // Money in is exactly what the invoices say was paid.
    const { rows } = await pool.query("SELECT sum(paid_minor)::int AS paid FROM invoices WHERE tenant_id = $1", [
      tenantId,
    ]);
    expect(all.totals).toEqual([
      { currency: "BDT", inMinor: rows[0].paid, outMinor: 1_500_000, netMinor: rows[0].paid - 1_500_000 },
    ]);

    expect((await ledger("?client=farhana")).totals[0]).toMatchObject({ inMinor: 5_000_000, outMinor: 0 });
    expect((await ledger("?method=cash")).totals[0]).toMatchObject({ inMinor: 4_000_000, outMinor: 1_500_000 });
    expect((await ledger("?from=2026-12-05&to=2026-12-06")).entries).toHaveLength(2);
    expect((await ledger(`?eventId=${eventId}`)).entries.map((e: { direction: string }) => e.direction)).toEqual([
      "out",
    ]);
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect((await app.inject({ method: "GET", url: "/v1/ledger", headers: other })).json()).toEqual({
      entries: [],
      totals: [],
    });
    await app.close();
  });
});

describe.runIf(() => available)("refunds (FR-10.7)", () => {
  it("gives money back per payment, never too much, and only asks for it again when told to", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId, role: "owner" });
    const call = (method: "GET" | "POST", url: string, payload?: object, headers = as) =>
      app.inject({ method, url: `/v1${url}`, headers, ...(payload ? { payload } : {}) });
    const invoice = async (amounts: number[]) => {
      const { id } = (
        await call("POST", "/invoices", {
          clientName: "Farhana Akter",
          clientEmail: "farhana@example.test",
          title: "Wedding deposit",
          dueDate: "2027-01-31",
          lines: [{ description: "Deposit", qtyMilli: 1000, unitPriceMinor: 10_000_000, vatBp: 0 }],
        })
      ).json();
      await call("POST", `/invoices/${id}/send`);
      for (const amountMinor of amounts)
        await call("POST", `/invoices/${id}/payments`, { amountMinor, method: "bkash", paidOn: "2026-12-10" });
      return (await call("GET", `/invoices/${id}`)).json();
    };
    const back = (inv: { id: string }, paymentId: string, amountMinor: number, more: object = {}) =>
      call("POST", `/invoices/${inv.id}/refunds`, {
        paymentId,
        amountMinor,
        method: "bkash",
        refundedOn: "2026-12-12",
        reason: "Client cancelled",
        ...more,
      });

    // Cancelled: part comes back, the agency keeps the rest, and the client isn't asked for it again.
    const a = await invoice([6_000_000, 4_000_000]);
    const [first, second] = a.payments;
    mailer.sent.length = 0;
    const part = await back(a, first.id, 5_000_000, { reference: "TX-B1" });
    expect(part.statusCode).toBe(200);
    expect(part.json()).toMatchObject({
      status: "paid",
      paidMinor: 5_000_000,
      creditedMinor: 5_000_000,
      balanceMinor: 0,
    });
    expect(part.json().payments[0]).toMatchObject({ refundedMinor: 5_000_000 });
    expect(part.json().refunds).toEqual([
      expect.objectContaining({ paymentId: first.id, amountMinor: 5_000_000, reason: "Client cancelled" }),
    ]);
    expect(mailer.sent[0]).toMatchObject({ to: "farhana@example.test" });
    expect(mailer.sent[0]!.text).toContain("Reference: TX-B1");
    expect(mailer.sent[0]!.text).not.toContain("Still to pay");

    // Never more than is left of that payment, nor dated before it or in the future, nor someone else's.
    expect((await back(a, first.id, 1_000_001)).statusCode).toBe(400);
    expect((await back(a, second.id, 1, { refundedOn: "2026-12-09" })).statusCode).toBe(400);
    expect((await back(a, second.id, 1, { refundedOn: "2099-01-01" })).statusCode).toBe(400);
    expect((await back(a, ulid(), 1)).statusCode).toBe(404);
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    const theirs = await call(
      "POST",
      `/invoices/${a.id}/refunds`,
      { paymentId: second.id, amountMinor: 1, method: "cash", refundedOn: "2026-12-12", reason: "Not mine" },
      other,
    );
    expect(theirs.statusCode).toBe(404);

    // Two refunds at the same moment can't both take the last of a payment.
    const twice = await Promise.all([back(a, first.id, 1_000_000), back(a, first.id, 1_000_000)]);
    expect(twice.map((r) => r.statusCode).sort()).toEqual([200, 400]);

    // Once everything is back, nothing is left of the invoice: it is void and keeps the reason.
    expect((await back(a, second.id, 4_000_000)).json()).toMatchObject({
      status: "void",
      paidMinor: 0,
      balanceMinor: 0,
      voidReason: "Client cancelled",
    });

    // Paid from the wrong number: the client owes it again, and can pay again.
    const b = await invoice([10_000_000]);
    expect((await back(b, b.payments[0].id, 10_000_000, { owedAgain: true })).json()).toMatchObject({
      status: "sent",
      paidMinor: 0,
      balanceMinor: 10_000_000,
    });
    const again = { amountMinor: 10_000_000, method: "bank", paidOn: "2026-12-13" };
    expect((await call("POST", `/invoices/${b.id}/payments`, again)).json()).toMatchObject({ status: "paid" });

    // After a refund for good on a part-paid invoice, only the rest can be paid.
    const c = await invoice([3_000_000]);
    expect((await back(c, c.payments[0].id, 3_000_000)).json()).toMatchObject({
      status: "sent",
      balanceMinor: 7_000_000,
    });
    const pay = (amountMinor: number) =>
      call("POST", `/invoices/${c.id}/payments`, { amountMinor, method: "cash", paidOn: "2026-12-13" });
    expect((await pay(7_000_001)).statusCode).toBe(400);
    expect((await pay(7_000_000)).json()).toMatchObject({ status: "paid", balanceMinor: 0 });

    // The ledger shows each refund, and money in still equals what the invoices say was paid.
    const ledger = (await call("GET", "/ledger")).json();
    expect(ledger.entries.filter((e: { refund: boolean }) => e.refund)).toHaveLength(5);
    expect(ledger.entries.find((e: { refund: boolean }) => e.refund)).toMatchObject({ direction: "in" });
    const { rows } = await pool.query("SELECT sum(paid_minor)::int AS paid FROM invoices WHERE tenant_id = $1", [
      tenantId,
    ]);
    expect(ledger.totals).toEqual([{ currency: "BDT", inMinor: rows[0].paid, outMinor: 0, netMinor: rows[0].paid }]);
    const { rows: out } = await pool.query(
      "SELECT count(*)::int AS n FROM outbox WHERE type = 'payment.refunded' AND envelope->>'tenantId' = $1",
      [tenantId],
    );
    expect(out[0].n).toBe(5);
    await app.close();
  });
});

describe.runIf(() => available)("vendor bill payments (FR-7.5)", () => {
  it("records each bill payment once as the event's expense, which can't be deleted here", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const eventId = ulid();
    const paymentId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId, role: "owner" });
    const handler = service.handlers!.find((h) => h.event.type === "bill.paid")!;
    const paid = {
      tenantId,
      data: {
        billId: ulid(),
        paymentId,
        eventId,
        vendorName: "Dhaka Kitchen",
        description: "Dinner for 80 (bill DK-17)",
        amount: { amountMinor: 3_000_000, currency: "BDT" },
        method: "bank",
        paidOn: "2026-12-13",
        paidBy: ulid(),
      },
    };
    const c = await pool.connect();
    try {
      await handler.handle(paid as never, c);
    } finally {
      c.release();
    }
    const list = (await app.inject({ method: "GET", url: `/v1/expenses?eventId=${eventId}`, headers: as })).json();
    expect(list.totalMinor).toBe(3_000_000);
    expect(list.expenses[0]).toMatchObject({
      description: "Dinner for 80 (bill DK-17)",
      paidTo: "Dhaka Kitchen",
      method: "bank",
      fromBill: true,
    });
    // It still feeds the budget alerts.
    const { rows } = await pool.query(
      "SELECT 1 FROM outbox WHERE type = 'expense.recorded' AND envelope->>'tenantId' = $1",
      [tenantId],
    );
    expect(rows).toHaveLength(1);
    const del = await app.inject({ method: "DELETE", url: `/v1/expenses/${list.expenses[0].id}`, headers: as });
    expect(del.statusCode).toBe(409);
    await app.close();
  });
});

describe.runIf(() => available)("split and rebillable expenses (FR-11.5)", () => {
  it("splits so the parts add up exactly, approves a split as one, and charges rebillable costs on the next invoice", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const [planner, finance] = [ulid(), ulid()];
    const as = (userId: string, role: string) => contextHeaders({ userId, tenantId, role });
    const call = (h: Record<string, string>, method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
      app.inject({ method, url: `/v1${url}`, headers: h, ...(payload ? { payload } : {}) });
    const [a, b, c] = [ulid(), ulid(), ulid()];
    const listOf = async (eventId: string) =>
      (await call(as(finance, "finance"), "GET", `/expenses?eventId=${eventId}`)).json();

    // ৳100.00 across three events: 33.34 + 33.33 + 33.33, the remainder on the first.
    const split = await call(as(finance, "finance"), "POST", "/expenses", {
      eventId: a,
      description: "Shared generator",
      amountMinor: 10_000,
      method: "cash",
      paidOn: "2026-12-13",
      splitWith: [b, c, a],
    });
    expect(split.statusCode).toBe(201);
    expect(split.json().parts).toEqual([
      { eventId: a, amountMinor: 3_334 },
      { eventId: b, amountMinor: 3_333 },
      { eventId: c, amountMinor: 3_333 },
    ]);
    expect((await listOf(b)).expenses[0]).toMatchObject({ amountMinor: 3_333, splitGroup: split.json().splitGroup });

    // A planner's split is judged on its whole amount: ৳30,000 split two ways still waits for approval.
    const big = (
      await call(as(planner, "planner"), "POST", "/expenses", {
        eventId: a,
        description: "Two venues' deposits",
        amountMinor: 3_000_000,
        method: "bank",
        paidOn: "2026-12-13",
        splitWith: [b],
      })
    ).json();
    expect(big.status).toBe("submitted");
    expect((await call(as(finance, "finance"), "POST", `/expenses/${big.id}/approve`)).statusCode).toBe(204);
    const bParts = (await listOf(b)).expenses.filter((x: { splitGroup: string }) => x.splitGroup === big.splitGroup);
    expect(bParts[0].status).toBe("approved");

    // Deleting one part removes the whole split from every event.
    expect((await call(as(finance, "finance"), "DELETE", `/expenses/${split.json().id}`)).statusCode).toBe(204);
    expect((await listOf(c)).expenses).toHaveLength(0);

    // Rebillable: lands on the event's next invoice once, and comes back if that invoice is voided.
    await call(as(finance, "finance"), "POST", "/expenses", {
      eventId: c,
      description: "Extra chairs the client asked for",
      amountMinor: 450_000,
      method: "cash",
      paidOn: "2026-12-13",
      rebillable: true,
    });
    const draft = { clientName: "Rina", title: "Costs charged on", dueDate: "2027-01-10", eventId: c, lines: [] };
    const inv = (await call(as(finance, "finance"), "POST", "/invoices", draft)).json();
    expect(inv.status).toBe("draft");
    expect(inv.lines).toEqual([
      expect.objectContaining({ description: "Extra chairs the client asked for", unitPriceMinor: 450_000, vatBp: 0 }),
    ]);
    expect(inv.totalMinor).toBe(450_000);
    expect((await listOf(c)).expenses[0].rebilledInvoiceId).toBe(inv.id);
    expect((await call(as(finance, "finance"), "GET", `/invoices?eventId=${c}`)).json().invoices).toHaveLength(1);
    // Not twice, and it can't be deleted while it is on an invoice.
    expect((await call(as(finance, "finance"), "POST", "/invoices", draft)).json().lines).toEqual([]);
    const rebilled = (await listOf(c)).expenses[0].id;
    expect((await call(as(finance, "finance"), "DELETE", `/expenses/${rebilled}`)).statusCode).toBe(409);
    expect(
      (await call(as(finance, "finance"), "POST", `/invoices/${inv.id}/void`, { reason: "Wrong client" })).statusCode,
    ).toBe(200);
    expect((await listOf(c)).expenses[0].rebilledInvoiceId).toBeNull();
    await app.close();
  });
});
