// Checks the architecture rules in .dependency-cruiser.cjs (TDD §5.1, §2.3) over services/.
// Uses dependency-cruiser's API, which unlike its CLI also runs on odd-numbered Node releases.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { cruise } from "dependency-cruiser";
import extractDepcruiseOptions from "dependency-cruiser/config-utl/extract-depcruise-options";
import extractTSConfig from "dependency-cruiser/config-utl/extract-ts-config";

const options = await extractDepcruiseOptions("./.dependency-cruiser.cjs");
const tsConfig = extractTSConfig(options.tsConfig.fileName);
// Each service's own code (src and test), never its build output.
const roots = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync("services").flatMap((s) => ["src", "test"].map((d) => `services/${s}/${d}`).filter(existsSync));
const { output } = await cruise(roots, options, {}, { tsConfig });

const errors = output.summary.violations.filter((v) => v.rule.severity === "error");
for (const v of output.summary.violations) {
  console.log(`${v.rule.severity}: ${v.rule.name}: ${v.from} → ${v.to}`);
}

// Each service migrates in its own schema (ADR-017), so a migration must never name "public":
// drizzle-kit writes REFERENCES "public"."x" for foreign keys, which the service's role may not use.
const migrations = readdirSync("services").flatMap((s) =>
  existsSync(`services/${s}/drizzle`)
    ? readdirSync(`services/${s}/drizzle`)
        .filter((f) => f.endsWith(".sql"))
        .map((f) => `services/${s}/drizzle/${f}`)
    : [],
);
const named = migrations.filter((f) => readFileSync(f, "utf8").includes('"public".'));
for (const f of named) console.log(`error: migration-names-public: ${f} (remove "public". so it runs in the service's schema)`);

console.log(`${output.summary.totalCruised} modules and ${migrations.length} migrations checked, ${errors.length + named.length} errors`);
process.exit(errors.length + named.length ? 1 : 0);
