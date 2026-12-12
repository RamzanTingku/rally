import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { render } from "../scripts/sync.mjs";
import { celebration, contrastRatio, cssVariables, operations, themeCss } from "../src/index.js";

describe("design tokens", () => {
  it("match docs/design/tokens.json (run pnpm --filter @rally/ui sync after changing it)", () => {
    const json = readFileSync(new URL("../../../docs/design/tokens.json", import.meta.url), "utf8");
    expect(readFileSync(new URL("../src/tokens.ts", import.meta.url), "utf8")).toBe(render(json));
  });

  // The design rule: text contrast at least 4.5:1 (WCAG 2.2 AA). Amber and marigold are fills only.
  const pairs: [string, string, string][] = [
    ["ops ink on paper", operations.color.ink, operations.color.paper],
    ["ops muted on paper", operations.color.muted, operations.color.paper],
    ["ops muted on surface", operations.color.muted, operations.color.surface],
    ["ops blue on surface", operations.color.blue, operations.color.surface],
    ["ops blue on blueBg", operations.color.blue, operations.color.blueBg],
    ["ops green on greenBg", operations.color.green, operations.color.greenBg],
    ["ops red on redBg", operations.color.red, operations.color.redBg],
    ["ops amberText on amberBg", operations.color.amberText, operations.color.amberBg],
    ["ops white on nav", operations.color.surface, operations.color.nav],
    ["ops white on blue button", operations.color.surface, operations.color.blue],
    ["cel ink on ivory", celebration.color.ink, celebration.color.ivory],
    ["cel muted on ivory", celebration.color.muted, celebration.color.ivory],
    ["cel muted on soft", celebration.color.muted, celebration.color.soft],
    ["cel brand on surface", celebration.color.brand, celebration.color.surface],
    ["cel white on brand button", celebration.color.surface, celebration.color.brand],
    ["cel leaf on leafBg", celebration.color.leaf, celebration.color.leafBg],
    ["cel danger on dangerBg", celebration.color.danger, celebration.color.dangerBg],
  ];
  it.each(pairs)("%s is at least 4.5:1", (_name, fg, bg) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("turns a theme into CSS custom properties", () => {
    const v = cssVariables(operations);
    expect(v["--color-amber-text"]).toBe("#8a5a00");
    expect(v["--font-body"]).toBe('"IBM Plex Sans", "Hind Siliguri", system-ui, sans-serif');
    expect(v["--radius-card"]).toBe("12px");
    expect(v["--space-4"]).toBe("16px");
    expect(v["--touch-min"]).toBe("44px");
    expect(themeCss(celebration, ".x")).toMatch(/^\.x \{\n {2}--color-ivory: #fbf6ee;/);
  });
});
