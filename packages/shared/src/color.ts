/** Brand colour helpers (FR-1.6): WCAG 2.x contrast, so a brand colour that is hard to read gets a warning. */

export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** Relative luminance of a #rrggbb colour (WCAG 2.x). */
export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio between two colours, from 1 to 21. AA needs 4.5 for normal text. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Black or white, whichever reads better on the colour: for text on brand buttons. */
export function textOn(hex: string): "#ffffff" | "#111111" {
  return contrastRatio(hex, "#ffffff") >= contrastRatio(hex, "#111111") ? "#ffffff" : "#111111";
}

/** Whether the brand colour passes WCAG AA (4.5:1) as text on white and behind its button text. */
export function brandContrast(hex: string): { onWhite: number; button: number; passes: boolean } {
  const onWhite = contrastRatio(hex, "#ffffff");
  const button = contrastRatio(hex, textOn(hex));
  return { onWhite, button, passes: onWhite >= 4.5 && button >= 4.5 };
}
