import { describe, expect, it } from "vitest";
import { MIN_FILL_MS, sentByBot } from "../lib/forms";

describe("form time trap (FR-3.6)", () => {
  const now = 1_800_000_000_000;
  it("catches forms sent faster than a person can fill them", () => {
    expect(sentByBot(String(now - 300), now)).toBe(true);
    expect(sentByBot(String(now - MIN_FILL_MS + 1), now)).toBe(true);
  });

  it("lets people through, and never blocks on a missing or odd value", () => {
    expect(sentByBot(String(now - 20_000), now)).toBe(false);
    expect(sentByBot(null, now)).toBe(false);
    expect(sentByBot("", now)).toBe(false);
    expect(sentByBot("soon", now)).toBe(false);
    expect(sentByBot(String(now + 60_000), now)).toBe(false);
  });
});
