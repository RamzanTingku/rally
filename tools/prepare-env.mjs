// Makes the secrets for a hosted environment (docs/ENVIRONMENTS.md §4) so nobody has to invent or copy them
// one by one: random database passwords, fresh signing keys, the database script and the settings block for
// Render. Files go to a private folder outside the repository; nothing secret is printed.
//
//   node tools/prepare-env.mjs dev --db-host <host> --db-name <database>
//
// Safe to run again: existing passwords and keys are kept, so the database and Render stay in step.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { "db-host": { type: "string" }, "db-name": { type: "string" }, out: { type: "string" } },
});
const target = positionals[0];
const host = values["db-host"];
const db = values["db-name"];
if (!["dev", "live"].includes(target) || !host || !db) {
  console.error("Usage: node tools/prepare-env.mjs <dev|live> --db-host <host> --db-name <database>");
  process.exit(1);
}

const out = values.out ?? join(homedir(), `rally-${target}-secrets`);
mkdirSync(out, { recursive: true, mode: 0o700 });
chmodSync(out, 0o700);
const save = (name, text) => {
  writeFileSync(join(out, name), text, { mode: 0o600 });
  console.log(`Wrote ${join(out, name)}`);
};

const template = readFileSync(new URL("../ops/postgres/init/10-service-schemas.sql", import.meta.url), "utf8");
const services = [...template.matchAll(/CREATE ROLE rally_(\w+) LOGIN/g)].map((m) => m[1]);

const keptFile = join(out, "secrets.json");
const secrets = existsSync(keptFile) ? JSON.parse(readFileSync(keptFile, "utf8")) : { passwords: {}, keys: {} };
for (const s of services) secrets.passwords[s] ??= randomBytes(24).toString("hex");
const b64 = (k, type) => Buffer.from(k.export({ type, format: "pem" })).toString("base64");
for (const name of ["ACCESS_TOKEN", "CONTEXT"]) {
  if (secrets.keys[`${name}_SIGNING_KEY`]) continue;
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  secrets.keys[`${name}_SIGNING_KEY`] = b64(privateKey, "pkcs8");
  secrets.keys[`${name}_PUBLIC_KEY`] = b64(publicKey, "spki");
}
save("secrets.json", JSON.stringify(secrets, null, 2) + "\n");

let sql = template;
for (const s of services) {
  const dev = `'rally-${s}-dev'`;
  if (!sql.includes(dev)) throw new Error(`No development password found for rally_${s} in the template`);
  sql = sql.replaceAll(dev, `'${secrets.passwords[s]}'`);
  // Hosted databases have no superuser: the owner must belong to a role before giving it a schema.
  sql = sql.replace(`CREATE SCHEMA IF NOT EXISTS rally_${s} `, `GRANT rally_${s} TO CURRENT_USER;\n$&`);
}
save("1-database.sql", sql);

const env = [
  ...services.map(
    (s) =>
      `DATABASE_URL_${s.toUpperCase()}=postgres://rally_${s}:${secrets.passwords[s]}@${host}/${db}?sslmode=require`,
  ),
  ...Object.entries(secrets.keys).map(([k, v]) => `${k}=${v}`),
];
save("2-render.env", env.join("\n") + "\n");
