import { describe, expect, it } from "vitest";
import { assertLowCardinality, count, isFast } from "../src/index.js";

describe("metrics helper (TDD §23.4)", () => {
  it("refuses tags that would make a series per agency, user or URL", () => {
    for (const k of ["tenantId", "tenant_id", "userId", "url"]) {
      expect(() => assertLowCardinality({ [k]: "x" })).toThrow(/not allowed/);
    }
    expect(() => count("rally.webhook.received", { provider: "stripe" })).not.toThrow();
  });

  it("marks reads within 300 ms and writes within 600 ms as fast (NFR-02)", () => {
    expect(isFast("GET", 300)).toBe(true);
    expect(isFast("GET", 301)).toBe(false);
    expect(isFast("POST", 600)).toBe(true);
    expect(isFast("POST", 601)).toBe(false);
  });
});
