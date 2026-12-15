import { describe, expect, it } from "vitest";
import { ulid } from "ulid";
import type { Ai } from "@rally/service-kit";
import { testService } from "@rally/service-kit/testing";
import { moneyService } from "../src/service.js";

const image = "data:image/png;base64,iVBORw0KGgo=";
const read = async (answer: object, payload: object = { image }) => {
  const ai = { ask: async () => answer } as unknown as Ai;
  const { app, contextHeaders } = await testService(moneyService({ ai, gateway: null }));
  const r = await app.inject({
    method: "POST",
    url: "/v1/expenses/read-receipt",
    headers: contextHeaders({ userId: ulid(), tenantId: ulid() }),
    payload,
  });
  await app.close();
  return r;
};
const good = {
  isReceipt: true,
  paidTo: "Padma filling station",
  description: "Diesel",
  total: 3500.5,
  currency: "bdt",
  date: "2026-12-01",
  method: "cash",
};

describe("receipt reader (FR-16.3)", () => {
  it("turns a receipt into an expense to check", async () => {
    expect((await read(good)).json()).toEqual({
      found: true,
      paidTo: "Padma filling station",
      description: "Diesel",
      amountMinor: 350_050,
      currency: "BDT",
      paidOn: "2026-12-01",
      method: "cash",
    });
  });

  it("leaves out what can't be right", async () => {
    const r = await read({ ...good, total: -5, date: "2999-01-01", method: "unknown", currency: "taka" });
    expect(r.json()).toMatchObject({ amountMinor: null, paidOn: null, method: null, currency: null });
    expect((await read({ ...good, isReceipt: false })).json()).toMatchObject({ found: false, amountMinor: null });
  });

  it("accepts only pictures", async () => {
    expect((await read(good, { image: "https://example.com/a.png" })).statusCode).toBe(400);
    expect((await read(good, { image: "data:text/html;base64,AAAA" })).statusCode).toBe(400);
  });
});
