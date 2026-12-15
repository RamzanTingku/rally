import { describe, expect, it } from "vitest";
import { runAsk, type AskPlan, type AskRow } from "../src/index.js";

const plan: AskPlan = {
  understood: true,
  title: "",
  about: "events",
  from: null,
  to: null,
  status: null,
  type: null,
  name: null,
  direction: null,
  lossOnly: false,
  measure: "profit",
  groupBy: "none",
  order: "highest",
  limit: 20,
};
const row = (id: string, date: string | null, profitMinor: number, more: Partial<AskRow> = {}): AskRow => ({
  id,
  date,
  name: `Client ${id}`,
  label: "Wedding",
  type: "wedding",
  status: "completed",
  currency: "BDT",
  valueMinor: 1000,
  costMinor: 1000 - profitMinor,
  profitMinor,
  ...more,
});
const rows = [
  row("a", "2026-11-05", 300),
  row("b", "2026-12-01", -200),
  row("c", "2026-12-20", 500, { type: "corporate" }),
  row("d", "2026-12-24", -900, { status: "cancelled" }),
  row("e", null, 100, { currency: "USD" }),
];

describe("ask your business", () => {
  it("finds losses and leaves cancelled events out unless asked", () => {
    expect(runAsk({ ...plan, lossOnly: true }, rows).rows.map((r) => r.id)).toEqual(["b"]);
    expect(runAsk({ ...plan, status: "cancelled" }, rows).rows.map((r) => r.id)).toEqual(["d"]);
  });

  it("orders, limits and never adds two currencies together", () => {
    const a = runAsk({ ...plan, limit: 2 }, rows);
    expect(a.rows.map((r) => r.id)).toEqual(["c", "a"]);
    expect(a.count).toBe(4);
    expect(a.totals).toEqual([
      { currency: "BDT", minor: 600 },
      { currency: "USD", minor: 100 },
    ]);
  });

  it("keeps to the dates, which leaves undated rows out", () => {
    const a = runAsk({ ...plan, from: "2026-12-01", to: "2026-12-31", measure: "count" }, rows);
    expect(a.count).toBe(2);
    expect(a.totals).toEqual([]);
  });

  it("groups by month in time order and by type in size order", () => {
    expect(runAsk({ ...plan, groupBy: "month", to: "2026-12-31" }, rows).groups.map((g) => [g.key, g.minor])).toEqual([
      ["2026-11", 300],
      ["2026-12", 300],
    ]);
    expect(
      runAsk({ ...plan, groupBy: "type", measure: "count", to: "2026-12-31" }, rows).groups.map((g) => [
        g.key,
        g.count,
      ]),
    ).toEqual([
      ["wedding", 2],
      ["corporate", 1],
    ]);
  });

  it("matches names in any case", () => {
    expect(runAsk({ ...plan, name: "client A" }, rows).count).toBe(1);
  });
});
