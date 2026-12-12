// Copies docs/design/tokens.json (the design phase's output) into src/tokens.ts as typed constants.
// Run after changing the design tokens: pnpm --filter @rally/ui sync. A test fails when they drift.
import { readFileSync, writeFileSync } from "node:fs";

export function render(json) {
  const t = JSON.parse(json);
  const out = [
    "// Generated from docs/design/tokens.json by scripts/sync.mjs. Do not edit.",
    `// ${t.$description}`,
    "",
    `export const operations = ${JSON.stringify(t.operations, null, 2)} as const;`,
    "",
    `export const celebration = ${JSON.stringify(t.celebration, null, 2)} as const;`,
    "",
    `export const shared = ${JSON.stringify(t.shared, null, 2)} as const;`,
    "",
  ];
  return out.join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const src = new URL("../../../docs/design/tokens.json", import.meta.url);
  writeFileSync(new URL("../src/tokens.ts", import.meta.url), render(readFileSync(src, "utf8")));
  console.log("src/tokens.ts written");
}
