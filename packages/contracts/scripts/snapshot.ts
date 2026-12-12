// Writes snapshots/<type>.v<version>.json for every event. Run after adding an event, an optional
// field or a new version; the contract test then holds every snapshot to its schema.
import { writeFileSync } from "node:fs";
import { z } from "zod";
import { EVENTS } from "../src/events.js";

for (const e of EVENTS) {
  const file = new URL(`../snapshots/${e.type}.v${e.version}.json`, import.meta.url);
  writeFileSync(file, JSON.stringify(z.toJSONSchema(e.data), null, 2) + "\n");
}
console.log(`${EVENTS.length} event snapshots written`);
