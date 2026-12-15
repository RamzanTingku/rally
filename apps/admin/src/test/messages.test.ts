import { describe, expect, it } from "vitest";
import { dictionaries } from "../i18n";

/** NFR-10: Bangla has every admin key (typecheck enforces it) with the same placeholders, and none left in English. */
const { en, bn } = dictionaries;
const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]).sort();
const words = (s: string) => s.replace(/\{[^{}]*\}/g, "").replace(/[^A-Za-z]/g, "");
// Names and codes that read the same in Bangla.
const SAME = new Set([
  "Rally",
  "WhatsApp",
  "Facebook",
  "Messenger",
  "Instagram",
  "OK",
  "PDF",
  "CSV",
  "Email",
  "SMS",
  "RSVP",
]);

describe("admin messages (NFR-10)", () => {
  it("keeps the same placeholders in Bangla", () => {
    const keys = Object.keys(en) as (keyof typeof en)[];
    expect(keys.filter((k) => args(en[k]).join() !== args(bn[k]).join())).toEqual([]);
  });

  it("has no Bangla text left in English", () => {
    const keys = Object.keys(en) as (keyof typeof en)[];
    expect(keys.filter((k) => bn[k] === en[k] && words(en[k]).length > 2 && !SAME.has(en[k].trim()))).toEqual([]);
  });
});

describe("audit log details (FR-14.4)", () => {
  const text = {
    money: (m: number, c: string) => `${c} ${(m / 100).toFixed(2)}`,
    date: (d: string) => `day ${d}`,
    time: (d: string) => `time ${d}`,
    t: (k: keyof typeof en) => en[k],
    tn: (k: string, n: number) =>
      n === 1 ? en[`${k}.one` as keyof typeof en] : en[k as keyof typeof en].replace("{n}", String(n)),
  };

  it("shows names, amounts and methods, never ids", async () => {
    const { details } = await import("../audit");
    expect(
      details(
        {
          billId: "b_1",
          vendorName: "Dhaka Kitchen",
          amount: { amountMinor: 1500, currency: "BDT" },
          method: "cash",
          paidOn: "2026-12-15",
          paidBy: "01M9WB791T6R7Q8NV1PG234T1M",
          contact: "Dhaka Kitchen",
          note: "",
        },
        text,
      ),
    ).toBe("Dhaka Kitchen · BDT 15.00 · Cash · day 2026-12-15");
    expect(details({ leadId: "l_1", roleIds: ["r_1"] }, text)).toBe("");
  });

  it("turns codes, flags, dates and numbers into words", async () => {
    const { details } = await import("../audit");
    expect(details({ from: "trialing", to: "read_only", reason: "trial-ended" }, text)).toBe(
      "Trial → Read only · Trial ended",
    );
    expect(details({ deposit: true }, text)).toBe("Deposit");
    expect(details({ deposit: false }, text)).toBe("");
    expect(details({ startsAt: "2026-12-31T12:00:00.000Z" }, text)).toBe("time 2026-12-31T12:00:00.000Z");
    expect(details({ dueOn: "2026-12-18" }, text)).toBe("Due day 2026-12-18");
    expect(details({ number: 1, revision: 3, guests: 1, costMinor: 500000 }, text)).toBe(
      "Q-0001 · Version 3 · 1 guest",
    );
    // A code this screen doesn't know yet is still readable, and typed text is left alone.
    expect(details({ status: "on_the_way", comment: "low-cost menu_please" }, text)).toBe(
      "On the way · low-cost menu_please",
    );
  });

  it("has a name for every event the log records", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("../../../../packages/contracts/src/events.ts", import.meta.url), "utf8");
    const types = [...source.matchAll(/^ {2}type: "([^"]+)"/gm)].map((m) => m[1]);
    expect(types.length).toBeGreaterThan(20);
    expect(types.filter((t) => !(`audit.a.${t}` in en))).toEqual([]);
  });
});
