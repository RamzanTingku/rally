// Releases main to dev from this computer, for when GitHub Actions can't (docs/ENVIRONMENTS.md §5).
// It follows .github/workflows/deploy.yml: checks, API on Render, admin and portal on Vercel, smoke test.
//   node tools/release-dev.mjs --dry-run   checks everything and releases nothing
//   node tools/release-dev.mjs             releases
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const DRY = process.argv.includes("--dry-run");
const SECRETS = process.env.RALLY_RELEASE_SECRETS ?? join(homedir(), "rally-dev-secrets", "release.env");
const hidden = [];
const hide = (text) => hidden.reduce((out, secret) => out.split(secret).join("•••"), String(text));
const say = (text) => console.log(hide(text));
const fail = (text) => {
  throw new Error(text);
};

function run(command, args, { cwd, env, what } = {}) {
  const r = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  if (r.error || r.status !== 0) {
    const output = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(-30).join("\n");
    fail(`${what ?? command} failed.\n${r.error?.message ?? output}`);
  }
  return r.stdout.trim();
}

function readSecrets() {
  let mode;
  let text;
  try {
    mode = statSync(SECRETS).mode;
    text = readFileSync(SECRETS, "utf8");
  } catch {
    fail(`${SECRETS} is missing. docs/ENVIRONMENTS.md §5 says what goes in it.`);
  }
  if (mode & 0o077) fail(`Other people on this computer can read ${SECRETS}. Run: chmod 600 ${SECRETS}`);
  const values = Object.fromEntries(
    [...text.matchAll(/^([A-Z_]+)=(.*)$/gm)].map((m) => [m[1], m[2].trim().replace(/^(["'])(.*)\1$/, "$2")]),
  );
  hidden.push(...Object.values(values).filter(Boolean));
  if (!/^https:\/\/api\.render\.com\/deploy\/srv-\S+$/.test(values.RENDER_DEPLOY_HOOK ?? ""))
    fail(`RENDER_DEPLOY_HOOK in ${SECRETS} is empty or isn't a Render deploy hook.`);
  if (!values.VERCEL_TOKEN) fail(`VERCEL_TOKEN in ${SECRETS} is empty.`);
  return values;
}

function readSettings() {
  const list = run("gh", ["variable", "list", "--env", "dev", "--json", "name,value"], {
    what: "Reading dev's addresses from GitHub",
  });
  const vars = Object.fromEntries(JSON.parse(list).map((v) => [v.name, v.value]));
  for (const name of [
    "API_URL",
    "ADMIN_URL",
    "PORTAL_URL",
    "VERCEL_ORG_ID",
    "VERCEL_PROJECT_ID_ADMIN",
    "VERCEL_PROJECT_ID_PORTAL",
  ])
    if (!vars[name]) fail(`GitHub's dev environment has no ${name}.`);
  return { ...vars, api: vars.API_URL.replace(/\/$/, "") };
}

async function health(api) {
  try {
    const res = await fetch(`${api}/health`, { signal: AbortSignal.timeout(90_000) });
    return res.ok ? await res.json() : undefined;
  } catch {
    return undefined;
  }
}

// The checks CI runs, except its secret scan, dependency audit and CodeQL.
function check() {
  const steps = [
    ["Format", ["prettier", "--check", "."]],
    ["Build, lint and types", ["turbo", "build", "lint", "typecheck"]],
    ["Module boundaries", ["lint:deps"]],
    ["Database migrations", ["db:check"]],
    ["API description", ["openapi:check"]],
    ["Tests", ["turbo", "test"]],
  ];
  for (const [what, args] of steps) {
    run("pnpm", args, { what });
    say(`  ✓ ${what}`);
  }
}

function deployVercel(folder, project, settings, token, flags) {
  return run("npx", ["--yes", "vercel@latest", "deploy", "--prod", "--yes", "--token", token, ...flags], {
    cwd: folder,
    env: { VERCEL_ORG_ID: settings.VERCEL_ORG_ID, VERCEL_PROJECT_ID: project },
    what: "Vercel",
  });
}

async function main() {
  say(DRY ? "Trial run: nothing will be released." : "Releasing main to dev.");
  const secrets = readSecrets();
  const settings = readSettings();

  run("git", ["fetch", "-q", "origin", "main"], { what: "Fetching main" });
  const sha = run("git", ["rev-parse", "origin/main"]);
  if (run("git", ["status", "--porcelain"])) fail("This folder has uncommitted changes.");
  if (run("git", ["rev-parse", "HEAD^{tree}"]) !== run("git", ["rev-parse", "origin/main^{tree}"]))
    fail("This folder's code isn't the same as main, so checking it would prove nothing. Switch to main first.");

  const before = await health(settings.api);
  if (before && before.environment !== "dev") fail(`${settings.api} says it is ${before.environment}, not dev.`);
  say(`main is ${sha.slice(0, 7)}; dev is on ${before?.version?.slice(0, 7) ?? "an unknown version"}.`);

  say("1. Checks (a few minutes)");
  check();

  // A fresh copy of main, so nothing private in this folder is ever uploaded.
  const temp = mkdtempSync(join(tmpdir(), "rally-release-"));
  try {
    const copy = join(temp, "rally");
    run("git", ["clone", "-q", "--depth", "1", "--branch", "main", run("git", ["remote", "get-url", "origin"]), copy], {
      what: "Copying main",
    });
    if (run("git", ["rev-parse", "HEAD"], { cwd: copy }) !== sha) fail("main moved during the checks. Run this again.");
    const config = join(copy, "apps/admin/vercel.json");
    const pointed = readFileSync(config, "utf8").replaceAll("https://api-url.invalid", settings.api);
    if (!pointed.includes(`"${settings.api}/v1/`)) fail("apps/admin/vercel.json has no API address to fill in.");
    writeFileSync(config, pointed);

    if (DRY) {
      say("Everything is ready. Run it without --dry-run to release.");
      return;
    }

    say("2. API (Render)");
    if (before?.version === sha) say("  ✓ already on this version");
    else {
      const res = await fetch(secrets.RENDER_DEPLOY_HOOK, { method: "POST", signal: AbortSignal.timeout(60_000) });
      if (!res.ok) fail(`Render refused the deploy hook (${res.status}). Check the link in ${SECRETS}.`);
      say("  ✓ started");
    }

    say("3. Admin and portal (Vercel)");
    deployVercel(copy, settings.VERCEL_PROJECT_ID_ADMIN, settings, secrets.VERCEL_TOKEN, [
      "--build-env",
      `VITE_PORTAL_URL=${settings.PORTAL_URL}`,
      "--build-env",
      `VITE_SOCKET_URL=${settings.api}`,
    ]);
    say("  ✓ admin");
    deployVercel(copy, settings.VERCEL_PROJECT_ID_PORTAL, settings, secrets.VERCEL_TOKEN, [
      "--env",
      `RALLY_API_URL=${settings.api}`,
      "--build-env",
      `RALLY_API_URL=${settings.api}`,
    ]);
    say("  ✓ portal");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }

  say("4. Waiting for the new API (up to 30 minutes)");
  const until = Date.now() + 30 * 60_000;
  for (;;) {
    const now = await health(settings.api);
    if (now?.version === sha && now.environment === "dev") break;
    if (Date.now() > until)
      fail("The API didn't report the new version in time. Look at Render → rally-api-dev → Events.");
    await new Promise((r) => setTimeout(r, 15_000));
  }
  for (const url of [`${settings.api}/ready`, settings.ADMIN_URL, settings.PORTAL_URL]) {
    const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
    if (!res.ok) fail(`${url} answered ${res.status}.`);
  }
  say(`Done: dev is up on ${sha.slice(0, 7)}. Demo: ${settings.ADMIN_URL.replace(/\/$/, "")}/demo`);
}

main().catch((error) => {
  console.error(`\nStopped: ${hide(error.message)}`);
  process.exitCode = 1;
});
