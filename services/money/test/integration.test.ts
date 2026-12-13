import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import { ensureBusTables, migrateWithLock } from "@rally/service-kit";
import { createPool, type DbPool } from "@rally/service-kit/db";
import { testService } from "@rally/service-kit/testing";
import { service } from "../src/service.js";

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

    const { rows } = await pool.query("SELECT type FROM outbox WHERE envelope->>'tenantId' = $1 ORDER BY created_at", [
      tenantId,
    ]);
    expect(rows.map((r) => r.type)).toEqual(["invoice.issued", "payment.succeeded", "payment.succeeded"]);
    await app.close();
  });
});
