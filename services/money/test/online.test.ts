import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import { ensureBusTables, migrateWithLock } from "@rally/service-kit";
import { createPool, type DbPool } from "@rally/service-kit/db";
import { testService } from "@rally/service-kit/testing";
import { moneyService } from "../src/service.js";
import type { CheckoutRequest, SslcommerzClient } from "../src/sslcommerz.js";

// A stand-in for SSLCommerz: remembers checkouts, and validates the val_ids the test marks as paid.
const started: CheckoutRequest[] = [];
const paid = new Map<string, { tranId: string; amountMinor: number; currency: string }>();
const fakeGateway: SslcommerzClient = {
  startCheckout: async (r) => {
    started.push(r);
    return `https://sandbox.sslcommerz.com/EasyCheckOut/${r.tranId}`;
  },
  validate: async (valId) => {
    const p = paid.get(valId);
    return p ? { valid: true, ...p } : { valid: false, tranId: "", amountMinor: 0, currency: "" };
  },
};

// Same throwaway-database setup as integration.test.ts, in a database of its own.
const ADMIN = process.env.TEST_PG_URL ?? "postgres://rally:rally-root@127.0.0.1:5432/rally";
const DB = "rally_money_online_test";
let pool: DbPool;
let available = false;
beforeAll(async () => {
  const admin = createPool(ADMIN, { max: 1 });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${DB}`);
  } catch {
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
afterAll(async () => pool?.end());

describe.runIf(() => available)("online invoice payment through SSLCommerz (FR-10.3)", () => {
  it("opens the payment page, records one payment after validation, and ignores a repeat or a forged return", async () => {
    const { app, contextHeaders } = await testService(moneyService({ gateway: fakeGateway }), { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId, role: "owner" });
    const pub = contextHeaders();
    const inv = (
      await app.inject({
        method: "POST",
        url: "/v1/invoices",
        headers: as,
        payload: {
          clientName: "Farhana Akter",
          clientPhone: "01711223344",
          title: "Wedding deposit",
          dueDate: "2030-01-31",
          lines: [{ description: "Deposit", qtyMilli: 1000, unitPriceMinor: 5_000_000, vatBp: 0 }],
        },
      })
    ).json();
    const quote = ulid();
    await pool.query("UPDATE invoices SET quote_id = $2 WHERE id = $1", [inv.id, quote]);
    const payBody = { quote, number: inv.number };

    // A draft can't be paid; a sent one can.
    expect(
      (await app.inject({ method: "POST", url: "/v1/public/invoices/pay", headers: pub, payload: payBody })).statusCode,
    ).toBe(404);
    await app.inject({ method: "POST", url: `/v1/invoices/${inv.id}/send`, headers: as });
    expect((await app.inject({ method: "GET", url: "/v1/public/payments/online", headers: pub })).json()).toEqual({
      available: true,
      provider: "sslcommerz",
    });
    const start = await app.inject({ method: "POST", url: "/v1/public/invoices/pay", headers: pub, payload: payBody });
    expect(start.json().url).toMatch(/^https:\/\/sandbox\.sslcommerz\.com\//);
    const req = started.at(-1)!;
    expect(req).toMatchObject({ amountMinor: 5_000_000, currency: "BDT", productName: `Invoice ${inv.number}` });
    expect(req.successUrl).toBe("http://localhost:4000/v1/public/payments/sslcommerz/return");

    const back = (fields: Record<string, string>) =>
      app.inject({
        method: "POST",
        url: "/v1/public/payments/sslcommerz/return",
        headers: { ...pub, "content-type": "application/x-www-form-urlencoded" },
        payload: new URLSearchParams(fields).toString(),
      });

    // A forged return with a val_id SSLCommerz doesn't know records nothing.
    const forged = await back({ tran_id: req.tranId, val_id: "made-up", status: "VALID" });
    expect(forged.statusCode).toBe(303);
    expect(forged.headers.location).toBe("http://localhost:3001/pay/done?payment=failed");
    const afterForged = (await app.inject({ method: "GET", url: `/v1/invoices/${inv.id}`, headers: as })).json();
    expect(afterForged.paidMinor).toBe(0);

    // A real payment: start again, SSLCommerz validates it, and the browser and the IPN both come back.
    const again = await app.inject({ method: "POST", url: "/v1/public/invoices/pay", headers: pub, payload: payBody });
    expect(again.statusCode).toBe(200);
    const tranId = started.at(-1)!.tranId;
    paid.set("val-1", { tranId, amountMinor: 5_000_000, currency: "BDT" });
    const ok = await back({ tran_id: tranId, val_id: "val-1", status: "VALID" });
    expect(ok.headers.location).toBe("http://localhost:3001/pay/done?payment=paid");
    const ipn = await back({ tran_id: tranId, val_id: "val-1", status: "VALID" });
    expect(ipn.headers.location).toContain("payment=paid");
    const done = (await app.inject({ method: "GET", url: `/v1/invoices/${inv.id}`, headers: as })).json();
    expect(done).toMatchObject({ status: "paid", paidMinor: 5_000_000 });
    expect(done.payments).toHaveLength(1);
    expect(done.payments[0]).toMatchObject({ method: "sslcommerz" });

    // Paid: nothing left to pay online.
    expect(
      (await app.inject({ method: "POST", url: "/v1/public/invoices/pay", headers: pub, payload: payBody })).statusCode,
    ).toBe(404);
    await app.close();
  });

  it("says online payment is off when SSLCommerz isn't set up", async () => {
    const { app, contextHeaders } = await testService(moneyService({ gateway: null }), { pool });
    expect(
      (await app.inject({ method: "GET", url: "/v1/public/payments/online", headers: contextHeaders() })).json(),
    ).toEqual({
      available: false,
      provider: null,
    });
    await app.close();
  });
});
