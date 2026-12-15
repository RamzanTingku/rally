// Turns a Brevo SMTP key into Rally's two email settings (docs/ENVIRONMENTS.md §4.5). The key comes in on
// stdin and the settings go out on stdout, so nothing is shown on screen:
//   pbpaste | node tools/mail-setting.mjs <Brevo login> <sender address> | pbcopy
import { readFileSync } from "node:fs";

const [login, from] = process.argv.slice(2);
const key = readFileSync(0, "utf8").trim();
if (!login || !from) {
  console.error("Usage: pbpaste | node tools/mail-setting.mjs <Brevo login> <sender address> | pbcopy");
  process.exit(1);
}
if (!/^xsmtpsib-[\w-]{20,}$/.test(key)) {
  console.error("That doesn't look like a Brevo SMTP key (it starts with xsmtpsib-). Copy it again.");
  process.exit(1);
}
// Port 2525: Render's free plan blocks the usual email ports.
process.stdout.write(`SMTP_URL=smtp://${encodeURIComponent(login)}:${encodeURIComponent(key)}@smtp-relay.brevo.com:2525?requireTLS=true\nMAIL_FROM=Rally Dev <${from}>\n`);
console.error("Done. The email settings are on your clipboard, ready to paste into Render.");
