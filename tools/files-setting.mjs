// Turns Neon's new storage key into Rally's file settings (docs/ENVIRONMENTS.md §4.6), checks that the key opens
// the bucket, and puts the settings on the clipboard. It reads the key from the clipboard (Neon's Copy snippet) or,
// failing that, from the .env file saved to Downloads in the last hour (Neon's Download .env). Nothing secret is
// shown, and the clipboard changes only when the key works. macOS only.
//   node tools/files-setting.mjs <bucket>
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const bucket = process.argv[2];
if (!/^[a-z0-9][a-z0-9.-]+$/.test(bucket ?? "")) {
  console.error("Usage: node tools/files-setting.mjs <bucket>");
  process.exit(1);
}
const stop = (why) => {
  console.error(why);
  process.exit(1);
};
/** The newest .env file that the browser saved in the last hour and that holds a storage key. */
function downloaded() {
  const folder = join(homedir(), "Downloads");
  return readdirSync(folder)
    .filter((name) => /env/i.test(name))
    .map((name) => ({ path: join(folder, name), stat: statSync(join(folder, name), { throwIfNoEntry: false }) }))
    .filter(({ stat }) => stat?.isFile() && stat.size < 10_000 && Date.now() - stat.mtimeMs < 3_600_000)
    .sort((x, y) => y.stat.mtimeMs - x.stat.mtimeMs)
    .map(({ path }) => ({ path, text: readFileSync(path, "utf8") }))
    .find((file) => file.text.includes("AWS_SECRET_ACCESS_KEY"));
}
let text = execFileSync("pbpaste", { encoding: "utf8" });
let file;
if (/^S3_SECRET_ACCESS_KEY=/m.test(text)) stop("The file settings are already on your clipboard. Paste them into Render.");
if (!text.includes("AWS_SECRET_ACCESS_KEY")) {
  file = downloaded();
  text = file?.text ?? "";
}
// Text selected by hand comes with Neon's line breaks inside the values, and perhaps more of the page around it.
const joined = text.replace(/["'\s]+/g, "");
const get = (name, value) => new RegExp(`${name}=(${value})`).exec(joined)?.[1];
const endpoint = get("AWS_ENDPOINT_URL_S3", "https://.+?(?=AWS_|export|$)");
const id = get("AWS_ACCESS_KEY_ID", "nak_[\\w-]+?(?=AWS_|export|$)");
const secret = get("AWS_SECRET_ACCESS_KEY", "nsk_[\\w+/=-]+?(?=AWS_|export|$)");
const region = get("AWS_REGION", "[a-z]+-[a-z]+-\\d");
if (!endpoint || !id || !secret || !region) stop("No storage key on the clipboard or in Downloads. Click Download .env in Neon, then run this again.");
if (!/^https:\/\/[\w.-]+\.neon\.tech$/.test(endpoint)) stop("That storage address isn't one of Neon's. Nothing was sent or changed.");

// The key goes to curl through its standard input, so it never shows in the list of running programs.
const config = [`url = "${endpoint}/${bucket}?list-type=2&max-keys=1"`, `user = "${id}:${secret}"`, `aws-sigv4 = "aws:amz:${region}:s3"`].join("\n");
let status = "000";
try {
  status = execFileSync("curl", ["-s", "-m", "30", "-o", "/dev/null", "-w", "%{http_code}", "-K", "-"], { input: config, encoding: "utf8" });
} catch {
  // No answer: reported below.
}
if (status !== "200") stop(`The key didn't open the bucket "${bucket}" (answer ${status}). Your clipboard is unchanged.`);

const settings = { S3_ENDPOINT: endpoint, S3_REGION: region, S3_BUCKET: bucket, S3_ACCESS_KEY_ID: id, S3_SECRET_ACCESS_KEY: secret };
execFileSync("pbcopy", { input: Object.entries(settings).map(([k, v]) => `${k}=${v}\n`).join("") });
console.error("✓ The key works. Five file settings are on your clipboard, ready to paste into Render.");
if (file) console.error(`Now delete the downloaded file, because the key is in it: ${file.path}`);
