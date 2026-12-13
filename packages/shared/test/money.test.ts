import { describe, expect, it } from "vitest";
import { allocate, convert, divRound, formatMoney, fromMinor, percentOf, sum, toMinor } from "../src/money.js";
import { paymentSchedule, quoteTotals, type QuoteLineInput } from "../src/quote.js";

/** A small seeded generator, so property runs are random but repeatable. */
function rng(seed: number) {
  let s = seed >>> 0;
  return (max: number) => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s % max;
  };
}

describe("toMinor and fromMinor", () => {
  it("reads amounts the way people type them", () => {
    expect(toMinor("12,500.5", "BDT")).toBe(1_250_050);
    expect(toMinor("৳ 1,200", "BDT")).toBe(120_000);
    expect(toMinor("১২০০.৫০", "BDT")).toBe(120_050);
    expect(toMinor("Tk 99", "BDT")).toBe(9_900);
    expect(toMinor("-3.1", "USD")).toBe(-310);
    expect(toMinor(19.99, "USD")).toBe(1_999);
    expect(toMinor("1500", "JPY")).toBe(1_500);
  });

  it("refuses what isn't an amount", () => {
    expect(() => toMinor("12.345", "BDT")).toThrow(/2 decimal places/);
    expect(() => toMinor("abc", "BDT")).toThrow(/not an amount/);
    expect(() => toMinor("1.2.3", "BDT")).toThrow();
  });

  it("round-trips every amount", () => {
    const r = rng(7);
    for (let i = 0; i < 2000; i++) {
      const minor = r(1_000_000_000) - 500_000_000;
      expect(toMinor(fromMinor(minor, "BDT"), "BDT")).toBe(minor);
    }
    expect(fromMinor(5, "BDT")).toBe("0.05");
    expect(fromMinor(-1_250_050, "BDT")).toBe("-12500.50");
  });

  it("formats in English and Bangla", () => {
    expect(formatMoney(1_250_050, "BDT")).toContain("12,500.50");
    expect(formatMoney(1_250_050, "BDT", "bn")).toMatch(/[০-৯]/);
    expect(formatMoney(1_999, "USD")).toContain("19.99");
  });
});

describe("rounding", () => {
  it("rounds half away from zero, on integers", () => {
    expect(divRound(5, 2)).toBe(3);
    expect(divRound(-5, 2)).toBe(-3);
    expect(divRound(4, 3)).toBe(1);
    expect(percentOf(10_005, 1_500)).toBe(1_501); // 1500.75 → 1501
    expect(percentOf(333, 5_000)).toBe(167); // 166.5 → 167
    expect(() => divRound(1, 0)).toThrow();
  });

  it("converts once at a stored rate", () => {
    expect(convert(10_000, 11_950, 100)).toBe(1_195_000); // $100 at 119.50
  });

  it("adds only one currency", () => {
    expect(
      sum(
        [
          { amountMinor: 1, currency: "BDT" },
          { amountMinor: 2, currency: "BDT" },
        ],
        "BDT",
      ).amountMinor,
    ).toBe(3);
    expect(() => sum([{ amountMinor: 1, currency: "USD" }], "BDT")).toThrow();
  });
});

describe("allocate (largest remainder)", () => {
  it("splits so the parts always add up", () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(1_000, [30, 70])).toEqual([300, 700]);
    expect(allocate(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
    expect(allocate(5, [0, 0])).toEqual([3, 2]);
    expect(allocate(7, [])).toEqual([]);
  });

  it("property: sum is exact and no part is off by more than one minor unit", () => {
    const r = rng(42);
    for (let i = 0; i < 3000; i++) {
      const total = r(10_000_000) - (i % 5 === 0 ? 5_000_000 : 0);
      const weights = Array.from({ length: 1 + r(8) }, () => r(1_000));
      const parts = allocate(total, weights);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
      const ws = weights.reduce((a, b) => a + b, 0);
      parts.forEach((p, k) => {
        const exact = ws === 0 ? total / weights.length : (total * weights[k]!) / ws;
        expect(Math.abs(p - exact)).toBeLessThan(1 + 1e-9);
      });
    }
  });

  it("refuses negative weights", () => {
    expect(() => allocate(10, [1, -1])).toThrow();
  });
});

describe("quote totals (FR-4.3)", () => {
  const lines: QuoteLineInput[] = [
    // Dinner per guest: ৳1,250 a head, costs ৳900
    { qtyMilli: 0, unit: "per_guest", unitPriceMinor: 125_000, unitCostMinor: 90_000 },
    // Stage décor: one, ৳80,000, costs ৳55,000, 5% line discount
    { qtyMilli: 1000, unit: "each", unitPriceMinor: 8_000_000, unitCostMinor: 5_500_000, discountBp: 500 },
    // Photographer: 6.5 hours at ৳3,000
    { qtyMilli: 6500, unit: "per_hour", unitPriceMinor: 300_000, unitCostMinor: 200_000 },
  ];

  it("prices per head, discounts, VAT and margin", () => {
    const t = quoteTotals({ lines, guests: 200, discountBp: 1_000, vatBp: 1_500 });
    expect(t.lines[0]!.grossMinor).toBe(25_000_000);
    expect(t.lines[1]!.grossMinor).toBe(8_000_000);
    expect(t.lines[2]!.grossMinor).toBe(1_950_000);
    expect(t.subtotalMinor).toBe(34_950_000);
    // 5% off décor = 400,000; then 10% off (34,550,000) = 3,455,000
    expect(t.discountMinor).toBe(3_855_000);
    expect(t.netMinor).toBe(31_095_000);
    expect(t.vatMinor).toBe(4_664_250);
    expect(t.totalMinor).toBe(35_759_250);
    expect(t.costMinor).toBe(18_000_000 + 5_500_000 + 1_300_000);
    expect(t.marginMinor).toBe(31_095_000 - 24_800_000);
    expect(t.marginBp).toBe(2_024); // 6,295,000 / 31,095,000 = 20.24%
    expect(t.lines.reduce((a, l) => a + l.netMinor, 0)).toBe(t.netMinor);
  });

  it("an empty quote is all zeros", () => {
    const t = quoteTotals({ lines: [], guests: 0, discountBp: 0, vatBp: 1_500 });
    expect(t.totalMinor).toBe(0);
    expect(t.marginBp).toBe(0);
  });

  it("property: line nets always add up to the quote net", () => {
    const r = rng(9);
    for (let i = 0; i < 500; i++) {
      const ls: QuoteLineInput[] = Array.from({ length: 1 + r(10) }, () => ({
        qtyMilli: r(20_000),
        unit: (["each", "per_guest", "per_day", "per_hour"] as const)[r(4)]!,
        unitPriceMinor: r(5_000_000),
        unitCostMinor: r(3_000_000),
        discountBp: r(3) === 0 ? r(5_000) : 0,
      }));
      const t = quoteTotals({ lines: ls, guests: r(800), discountBp: r(2_000), vatBp: 1_500 });
      expect(t.lines.reduce((a, l) => a + l.netMinor, 0)).toBe(t.netMinor);
      expect(t.totalMinor).toBe(t.netMinor + t.vatMinor);
      expect(Number.isSafeInteger(t.totalMinor)).toBe(true);
    }
  });

  it("payment schedules add up to the total", () => {
    expect(paymentSchedule(35_759_250, [30, 70])).toEqual([10_727_775, 25_031_475]);
    expect(paymentSchedule(100_001, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(100_001);
  });
});
