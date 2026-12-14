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
  it("shows names, amounts and methods, never ids", async () => {
    const { details } = await import("../audit");
    const money = (m: number, c: string) => `${c} ${(m / 100).toFixed(2)}`;
    expect(
      details(
        {
          billId: "b_1",
          vendorName: "Dhaka Kitchen",
          amount: { amountMinor: 1500, currency: "BDT" },
          method: "cash",
          note: "",
        },
        money,
      ),
    ).toBe("Dhaka Kitchen · BDT 15.00 · cash");
    expect(details({ leadId: "l_1" }, money)).toBe("");
  });
});
