import { celebration, operations, shared } from "./tokens.js";

export type Theme = typeof operations | typeof celebration;
export const themes = { operations, celebration } as const;
export type ThemeName = keyof typeof themes;

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** Each family falls back to Hind Siliguri for Bangla, then to the system font. */
const stack = (family: string, bangla: string, generic: string) => `"${family}", "${bangla}", ${generic}`;

/**
 * The theme as CSS custom properties: --color-ink, --font-body, --radius-card, --space-3,
 * --touch-min… Admin uses `operations`, the portal `celebration` (docs/design/README.md).
 */
export function cssVariables(theme: Theme): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(theme.color)) vars[`--color-${kebab(k)}`] = v;
  vars["--font-heading"] = stack(theme.font.heading, theme.font.bangla, "system-ui, sans-serif");
  vars["--font-body"] = stack(theme.font.body, theme.font.bangla, "system-ui, sans-serif");
  vars["--font-mono"] = `"${theme.font.mono}", ui-monospace, monospace`;
  vars["--font-bangla"] = `"${theme.font.bangla}", system-ui, sans-serif`;
  for (const [k, v] of Object.entries(theme.radius)) vars[`--radius-${kebab(k)}`] = `${v}px`;
  shared.space.forEach((v, i) => (vars[`--space-${i + 1}`] = `${v}px`));
  vars["--touch-min"] = `${shared.touchTarget.min}px`;
  vars["--touch-phone-primary"] = `${shared.touchTarget.phonePrimary}px`;
  return vars;
}

/** A CSS rule setting the theme's variables on `selector`. */
export function themeCss(theme: Theme, selector = ":root"): string {
  const body = Object.entries(cssVariables(theme))
    .map(([k, v]) => `  ${k}: ${v};`)
    .join("\n");
  return `${selector} {\n${body}\n}\n`;
}
