import { describe, expect, it } from "vitest";
import { settleUp } from "../src/settle.js";

describe("settle-up (FR-11.4)", () => {
  it("pays the agency's staff back in as few transfers as needed", () => {
    expect(settleUp({ agency: -500_000, rahim: 300_000, karim: 200_000 })).toEqual([
      { from: "agency", to: "rahim", amountMinor: 300_000 },
      { from: "agency", to: "karim", amountMinor: 200_000 },
    ]);
    expect(settleUp({ agency: 0, rahim: 0 })).toEqual([]);
    expect(() => settleUp({ agency: -1, rahim: 2 })).toThrow(/add up to zero/);
  });

  it("settles any balances to zero with at most n − 1 transfers", () => {
    let seed = 7;
    const rand = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    for (let run = 0; run < 500; run++) {
      const n = 2 + Math.floor(rand() * 9);
      const balances: Record<string, number> = {};
      let total = 0;
      for (let i = 1; i < n; i++) {
        const v = Math.round((rand() - 0.5) * 2_000_000);
        balances[`p${i}`] = v;
        total += v;
      }
      balances.agency = -total;
      const transfers = settleUp(balances);
      expect(transfers.length).toBeLessThanOrEqual(n - 1);
      const after = { ...balances };
      for (const t of transfers) {
        expect(t.amountMinor).toBeGreaterThan(0);
        after[t.from]! += t.amountMinor;
        after[t.to]! -= t.amountMinor;
      }
      expect(Object.values(after).every((v) => v === 0)).toBe(true);
    }
  });
});
