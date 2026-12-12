// Checks the architecture rules in .dependency-cruiser.cjs (TDD §5.1, §2.3) over services/.
// Uses dependency-cruiser's API, which unlike its CLI also runs on odd-numbered Node releases.
import { existsSync, readdirSync } from "node:fs";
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
console.log(`${output.summary.totalCruised} modules checked, ${errors.length} errors`);
process.exit(errors.length ? 1 : 0);
