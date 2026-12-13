import { describe, expect, it } from "vitest";
import { validityRuns } from "../src/validity.js";

describe("quote validity timing (FR-4.8)", () => {
  it("reminds at 10:00 Dhaka two days before the last valid day, and expires at the next midnight", () => {
    const now = new Date("2026-12-13T06:00:00Z");
    const r = validityRuns("2026-12-27", now);
    expect(r.remindAt?.toISOString()).toBe("2026-12-25T04:00:00.000Z");
    expect(r.expireAt.toISOString()).toBe("2026-12-27T18:00:00.000Z");
  });

  it("skips a reminder that is already in the past", () => {
    const r = validityRuns("2026-12-14", new Date("2026-12-13T06:00:00Z"));
    expect(r.remindAt).toBeNull();
    expect(r.expireAt.toISOString()).toBe("2026-12-14T18:00:00.000Z");
  });
});
