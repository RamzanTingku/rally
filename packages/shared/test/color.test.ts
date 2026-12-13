import { describe, expect, it } from "vitest";
import { brandContrast, contrastRatio, textOn } from "../src/color.js";

describe("brand colour contrast (FR-1.6)", () => {
  it("matches the WCAG formula", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#ffffff")).toBe(1);
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
  });

  it("warns for light brand colours and picks readable button text", () => {
    expect(brandContrast("#1f4e8c").passes).toBe(true);
    expect(brandContrast("#ffd400").passes).toBe(false); // yellow on white is unreadable
    expect(textOn("#ffd400")).toBe("#111111");
    expect(textOn("#1f4e8c")).toBe("#ffffff");
  });
});
