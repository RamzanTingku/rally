// Makes the Ed25519 key pair the gateway signs context tokens with (TDD §17.1) and adds it to .env,
// for local runs and `docker compose --profile services`. Local only: production keys live on the host.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, appendFileSync } from "node:fs";

const file = new URL("../.env", import.meta.url);
const current = existsSync(file) ? readFileSync(file, "utf8") : "";
if (/^CONTEXT_SIGNING_KEY=/m.test(current)) {
  console.log(".env already has CONTEXT_SIGNING_KEY; nothing changed");
} else {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const b64 = (k, type) => Buffer.from(k.export({ type, format: "pem" })).toString("base64");
  appendFileSync(
    file,
    `${current.endsWith("\n") || !current ? "" : "\n"}# Context token keys (pnpm keys:dev)\n` +
      `CONTEXT_SIGNING_KEY=${b64(privateKey, "pkcs8")}\nCONTEXT_PUBLIC_KEY=${b64(publicKey, "spki")}\n`,
  );
  console.log("Added CONTEXT_SIGNING_KEY and CONTEXT_PUBLIC_KEY to .env");
}
