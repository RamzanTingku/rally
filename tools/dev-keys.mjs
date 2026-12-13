// Makes the local Ed25519 key pairs and adds any that are missing to .env, for local runs and
// `docker compose --profile services` (TDD §17.1). Local only: production keys live on the host.
//   CONTEXT_*       the gateway signs context tokens; every service checks them
//   ACCESS_TOKEN_*  identity signs access tokens; the gateway and realtime check them
import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, appendFileSync } from "node:fs";

const file = new URL("../.env", import.meta.url);
const b64 = (k, type) => Buffer.from(k.export({ type, format: "pem" })).toString("base64");
const pairs = [
  ["CONTEXT_SIGNING_KEY", "CONTEXT_PUBLIC_KEY", "Context token keys"],
  ["ACCESS_TOKEN_SIGNING_KEY", "ACCESS_TOKEN_PUBLIC_KEY", "Access token keys"],
];
for (const [priv, pub, label] of pairs) {
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (new RegExp(`^${priv}=`, "m").test(current)) {
    console.log(`.env already has ${priv}; nothing changed`);
    continue;
  }
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  appendFileSync(
    file,
    `${current.endsWith("\n") || !current ? "" : "\n"}# ${label} (pnpm keys:dev)\n` +
      `${priv}=${b64(privateKey, "pkcs8")}\n${pub}=${b64(publicKey, "spki")}\n`,
  );
  console.log(`Added ${priv} and ${pub} to .env`);
}
