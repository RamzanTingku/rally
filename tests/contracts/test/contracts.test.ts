import { describe, expect, it } from "vitest";
import { z } from "zod";
import { unmetReads } from "../src/check.js";
import { EXPECTATIONS } from "../src/expectations.js";

describe("every consumer still gets what it reads", () => {
  it.each(EXPECTATIONS.map((e) => [`${e.consumer} ← ${e.provider}: ${e.message}`, e] as const))("%s", (_name, e) => {
    expect(unmetReads(e), `${e.provider} changed fields ${e.consumer} reads`).toEqual([]);
  });

  it("never lists a consumer reading its own events", () => {
    expect(EXPECTATIONS.filter((e) => e.consumer === e.provider)).toEqual([]);
  });
});

describe("the check itself", () => {
  const v1 = z.object({
    bookingId: z.string(),
    total: z.object({ amountMinor: z.number() }),
    note: z.string().optional(),
  });
  const reads = ["bookingId", "total.amountMinor", "note?"];

  it("passes when the provider only adds fields", () => {
    expect(unmetReads({ schema: v1.extend({ extra: z.string() }), reads })).toEqual([]);
  });

  it("fails when the provider renames, drops or makes optional a field a consumer reads", () => {
    const changed = z.object({
      bookingRef: z.string(),
      total: z.object({ amountMinor: z.number().optional() }),
    });
    expect(unmetReads({ schema: changed, reads })).toEqual([
      "bookingId is gone",
      "total.amountMinor is no longer always there",
      "note is gone",
    ]);
  });
});
