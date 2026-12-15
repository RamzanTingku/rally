// Turns the Brevo SMTP key on the clipboard into Rally's two email settings (docs/ENVIRONMENTS.md §4.5), and
// puts those on the clipboard. Nothing secret is shown. If the clipboard holds something else, it says what
// kind of thing that is and leaves it alone. macOS only.
//   node tools/mail-setting.mjs <Brevo login> <sender address>
import { execFileSync } from "node:child_process";

const [login, from] = process.argv.slice(2);
if (!login || !from) {
  console.error("Usage: node tools/mail-setting.mjs <Brevo login> <sender address>");
  process.exit(1);
}
const key = execFileSync("pbpaste", { encoding: "utf8" }).trim();
/** Also works as `… | pbcopy`: what goes to the pipe is always what belongs on the clipboard. */
const toPipe = (text) => process.stdout.isTTY || process.stdout.write(text);

function problem() {
  if (!key) return "The clipboard is empty.";
  if (/[*•]/.test(key)) return "That's the hidden version of the key, with stars in it. Brevo shows the full key only once, when you create it.";
  if (/^SMTP_URL=/.test(key)) return "The email settings are already on your clipboard. Paste them into Render.";
  if (/^xkeysib-/.test(key)) return "That's an API key. Rally needs an SMTP key, from the SMTP tab.";
  if (/\s/.test(key)) return "That's ordinary text or a command, not a key.";
  if (key.length < 16) return `That's only ${key.length} characters long, so it's probably the key's name.`;
  return undefined;
}
const why = problem();
if (why) {
  console.error(`${why} Copy the key from Brevo, then run this again.`);
  toPipe(key);
  process.exitCode = 1;
} else {
  if (!key.startsWith("xsmtpsib-")) console.error(`Note: this ${key.length}-character key doesn't start with xsmtpsib-, as Brevo's usually do. Using it anyway.`);

  // Port 2525: Render's free plan blocks the usual email ports.
  const settings = `SMTP_URL=smtp://${encodeURIComponent(login)}:${encodeURIComponent(key)}@smtp-relay.brevo.com:2525?requireTLS=true\nMAIL_FROM=Rally Dev <${from}>\n`;
  execFileSync("pbcopy", { input: settings });
  toPipe(settings);
  console.error("Done. The email settings are on your clipboard, ready to paste into Render.");
}
