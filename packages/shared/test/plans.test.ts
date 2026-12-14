import { describe, expect, it } from "vitest";
import { planLimit } from "../src/plans.js";

describe("plans (BRD §5.4, FR-1.2)", () => {
  it("gives each plan's limits, null for unlimited, and treats an unknown plan as Pro", () => {
    expect(planLimit("starter", "users")).toBe(3);
    expect(planLimit("pro", "leadsPerMonth")).toBe(2000);
    expect(planLimit("business", "activeEvents")).toBeNull();
    expect(planLimit("mystery", "activeEvents")).toBe(25);
  });
});
