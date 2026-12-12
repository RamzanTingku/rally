#!/usr/bin/env node
// Brings the Rally board in TaskFlow in line with the task list (rally-tasks.mjs):
//   - makes the project if it doesn't exist yet
//   - sets each ticket's type (Epic, Feature, User story, Task) and parent, and adds the tickets that are missing
//   - fills the project hub tickets: links, attached documents, and one comment per git commit
// Run it again any time: it only changes what differs. Tickets you added on the board yourself are left alone.
//
//   node tools/taskflow-import/sync.mjs --dry-run     # summary of the task list, no sign-in
//   node tools/taskflow-import/sync.mjs               # live TaskFlow: sign in, show the changes, ask, apply
//   node tools/taskflow-import/sync.mjs --api http://localhost:4000 --web http://localhost:3000 --demo
//
// Options:
//   --api <url>        TaskFlow API (default: live API, or TASKFLOW_API)
//   --web <url>        TaskFlow web app, for links (default: live site, or TASKFLOW_WEB)
//   --org <name>       organisation for a new project (asked if you have several)
//   --name <text>      project name for a new project (default "Rally")
//   --key <KEY>        project key, 2–5 capital letters (default "RLY")
//   --visibility <v>   for a new project: PRIVATE (default) or ORG
//   --refresh          also rewrite description, priority, labels and due date of listed tickets
//   --no-docs          don't upload documents
//   --no-commits       don't post commit comments
//   --demo             sign in to the demo account (local testing only)
//   --yes              don't ask for confirmation
// Your password is typed into this terminal and sent only to the TaskFlow API you chose.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { epics, REPO, tickets } from "./rally-tasks.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = parseArgs(process.argv.slice(2));
const API = String(args.api ?? process.env.TASKFLOW_API ?? "https://taskflow-api-0f7w.onrender.com").replace(/\/+$/, "");
const WEB = String(args.web ?? process.env.TASKFLOW_WEB ?? "https://taskflow-ramzan.vercel.app").replace(/\/+$/, "");
const NAME = String(args.name ?? "Rally");
const KEY = String(args.key ?? "RLY");
const VISIBILITY = String(args.visibility ?? "PRIVATE").toUpperCase();
const PACE_MS = 250; // TaskFlow allows 300 requests a minute
const TYPE_NAME = { EPIC: "epics", FEATURE: "features", STORY: "user stories", TASK: "tasks" };

/** Documents attached to the "docs" hub ticket. */
const DOCS = [
  "docs/PLAN.md",
  "docs/BRD.md",
  "docs/SRS.md",
  "docs/TDD.md",
  "docs/TEST-PLAN.md",
  "docs/setup/meta-whatsapp-facebook.md",
  "docs/setup/monitoring.md",
  "ops/datadog/README.md",
];

/** Commits made before commit messages named their ticket. Later commits use a "TaskFlow: <ticket title>" line. */
const COMMIT_TICKETS = {
  "2268d00": ["Write brief plan, BRD, SRS, TDD, test plan and Meta setup guide", "Push the documents to the private repo RamzanTingku/rally"],
  "03715af": ["Break the build into tickets and load them into TaskFlow"],
};

const list = tickets();
check();
if (args["dry-run"]) {
  printSummary();
  process.exit(0);
}

let tokens;
try {
  await main();
} catch (e) {
  console.error(`\n✗ ${e.message}`);
  process.exitCode = 1;
} finally {
  if (tokens) await call("POST", "/auth/logout", { refreshToken: tokens.refreshToken }, { auth: false }).catch(() => {});
}

async function main() {
  console.log(`TaskFlow API: ${API}`);
  await wake();
  await signIn();

  // ---------- find or plan the project ----------
  const orgs = await call("GET", "/orgs");
  let org = null;
  let project = null;
  for (const o of orgs) {
    const found = (await call("GET", `/orgs/${o.id}/projects`)).find((p) => p.key === KEY);
    if (found) {
      org = o;
      project = await call("GET", `/projects/${found.id}`);
      break;
    }
  }
  if (!project) org = await pickOrg(orgs);

  const tasks = project?.tasks ?? [];
  if (tasks.length && tasks.some((t) => t.type === undefined)) {
    throw new Error("This TaskFlow server doesn't have ticket types yet. Deploy the TaskFlow version with Epic / Feature / User story first.");
  }

  // ---------- work out the changes ----------
  const byTitle = new Map(tasks.map((t) => [t.title, t]));
  const plan = []; // { op: "create" | "update", item, existing?, patch? }
  for (const item of list) {
    const existing = byTitle.get(item.title) ?? (item.formerly ? byTitle.get(item.formerly) : undefined);
    if (!existing) {
      plan.push({ op: "create", item });
      continue;
    }
    const patch = {};
    if (existing.type !== item.type) patch.type = item.type;
    patch.parentTitle = item.parent; // resolved to an id when applying, once every parent exists
    if (existing.title !== item.title || args.refresh) {
      if (existing.title !== item.title) patch.title = item.title;
      if (existing.description !== item.description) patch.description = item.description;
      if (existing.priority !== item.priority) patch.priority = item.priority;
      if (JSON.stringify(existing.labels) !== JSON.stringify(item.labels)) patch.labels = item.labels;
      if ((existing.dueDate ?? null) !== item.dueDate) patch.dueDate = item.dueDate;
    }
    plan.push({ op: "update", item, existing, patch });
  }
  const listed = new Set(plan.filter((p) => p.existing).map((p) => p.existing.id));
  const extra = tasks.filter((t) => !listed.has(t.id));

  const parentIdNow = (p) => p.existing.parentId ?? null;
  const parentWanted = (p) => (p.item.parent ? byTitle.get(p.item.parent)?.id ?? "new" : null);
  const changes = plan.filter((p) => p.op === "create" || Object.keys(p.patch).some((k) => k !== "parentTitle") || parentIdNow(p) !== parentWanted(p));

  // ---------- show and confirm ----------
  console.log(`\n${project ? `Project ${KEY} "${project.name}" in "${org.name}": ${tasks.length} tickets now` : `New project "${NAME}" (${KEY}, ${VISIBILITY === "PRIVATE" ? "private" : "visible to the organisation"}) in "${org.name}"`}`);
  const creates = plan.filter((p) => p.op === "create");
  const counts = (ps) => Object.entries(ps.reduce((m, p) => ({ ...m, [p.item.type]: (m[p.item.type] ?? 0) + 1 }), {})).map(([k, v]) => `${v} ${TYPE_NAME[k]}`).join(", ");
  console.log(`  Add:     ${creates.length} tickets${creates.length ? ` (${counts(creates)})` : ""}`);
  const renamed = plan.filter((p) => p.patch?.title);
  for (const p of renamed) console.log(`  Rename:  "${p.existing.title}" → "${p.item.title}"`);
  const moved = changes.filter((p) => p.op === "update");
  console.log(`  Update:  ${moved.length} tickets (type, parent${args.refresh ? ", details" : ""})`);
  if (extra.length) console.log(`  Leave:   ${extra.length} tickets on the board that aren't in the list`);
  if (!args["no-docs"]) console.log(`  Attach:  documents that are new or changed (${DOCS.length} files checked)`);
  if (!args["no-commits"]) console.log(`  Comment: commits not posted yet`);
  if (!args.yes) {
    const answer = (await ask("\nApply these changes? (y/N) ")).trim().toLowerCase();
    if (answer !== "y" && answer !== "yes") throw new Error("Cancelled. Nothing was changed.");
  }

  // ---------- apply ----------
  if (!project) {
    const created = await call("POST", `/orgs/${org.id}/projects`, { name: NAME, key: KEY, visibility: VISIBILITY });
    project = await call("GET", `/projects/${created.id}`);
  }
  const cols = [...project.columns].sort((a, b) => a.position - b.position);
  const first = cols[0].id;
  const done = cols.at(-1).id;
  const idOf = new Map(tasks.map((t) => [t.title, t.id]));
  for (const p of plan) if (p.existing) idOf.set(p.item.title, p.existing.id);

  let n = 0;
  const total = changes.length;
  const tick = () => process.stdout.write(`\r  Tickets: ${++n}/${total}`);
  for (const p of plan) {
    const parentId = p.item.parent ? idOf.get(p.item.parent) : null;
    if (p.item.parent && !parentId) throw new Error(`Parent "${p.item.parent}" of "${p.item.title}" is missing.`);
    if (p.op === "create") {
      const created = await call("POST", `/projects/${project.id}/tasks`, {
        columnId: p.item.done ? done : first,
        title: p.item.title,
        description: p.item.description,
        priority: p.item.priority,
        labels: p.item.labels,
        dueDate: p.item.dueDate,
        type: p.item.type,
        parentId,
      });
      if (created.type !== p.item.type) throw new Error("This TaskFlow server ignored the ticket type. Deploy the TaskFlow version with Epic / Feature / User story first.");
      idOf.set(p.item.title, created.id);
      tick();
      await sleep(PACE_MS);
      continue;
    }
    const { parentTitle, ...body } = p.patch;
    if ((p.existing.parentId ?? null) !== parentId) body.parentId = parentId;
    if (!Object.keys(body).length) continue;
    await call("PATCH", `/tasks/${p.existing.id}`, body);
    tick();
    await sleep(PACE_MS);
  }
  if (total) console.log("");

  const hub = Object.fromEntries(list.filter((x) => x.kind).map((x) => [x.kind, idOf.get(x.title)]));
  if (hub.links) await syncLinks(hub.links, project);
  if (hub.docs && !args["no-docs"]) await syncDocs(hub.docs);
  if (hub.commits && !args["no-commits"]) await syncCommits(hub.commits, idOf);

  console.log(`\n✓ Done. Board: ${WEB}/p/${project.id}  ·  Hierarchy: ${WEB}/p/${project.id}?view=tree  ·  Dashboard: ${WEB}/p/${project.id}?view=dash`);
}

// ---------- hub tickets ----------

async function syncLinks(taskId, project) {
  const blob = (path) => `${REPO}/blob/main/${path}`;
  const description = [
    "Everything about Rally in one place. The repository is private: sign in to GitHub to open these links.",
    "",
    "Repository",
    `- Code and docs: ${REPO}`,
    `- Commits: ${REPO}/commits/main`,
    "",
    "Documents",
    `- Brief plan: ${blob("docs/PLAN.md")}`,
    `- Business requirements (BRD): ${blob("docs/BRD.md")}`,
    `- Software requirements (SRS): ${blob("docs/SRS.md")}`,
    `- Technical design (TDD): ${blob("docs/TDD.md")}`,
    `- Test plan: ${blob("docs/TEST-PLAN.md")}`,
    `- Meta, WhatsApp and Facebook setup: ${blob("docs/setup/meta-whatsapp-facebook.md")}`,
    `- Monitoring setup: ${blob("docs/setup/monitoring.md")}`,
    "",
    "Monitoring",
    `- Datadog dashboards, monitors and SLOs as code: ${REPO}/tree/main/ops/datadog`,
    "- Live Datadog dashboards, Sentry, Crashlytics and the Better Stack status page are added here when they go live (Phase 12).",
    "",
    "Task list",
    `- Source: ${REPO}/tree/main/tools/taskflow-import`,
    `- This board: ${WEB}/p/${project.id}`,
    `- Hierarchy: ${WEB}/p/${project.id}?view=tree`,
    `- Dashboard: ${WEB}/p/${project.id}?view=dash`,
    "",
    "Live apps",
    "- Admin, portal and API links are added here at launch (Phase 12).",
  ].join("\n");
  const current = await call("GET", `/tasks/${taskId}`);
  if (current.description === description) return;
  await call("PATCH", `/tasks/${taskId}`, { description });
  console.log("  Links ticket updated");
}

async function syncDocs(taskId) {
  const current = await call("GET", `/tasks/${taskId}`);
  const attached = current.attachments ?? [];
  let added = 0;
  for (const path of DOCS) {
    const file = join(ROOT, path);
    let size;
    try {
      size = statSync(file).size;
    } catch {
      console.log(`  Skipped ${path}: not found`);
      continue;
    }
    const name = path.startsWith("docs/") ? basename(path) : path.replaceAll("/", "-"); // ops-datadog-README.md
    const same = attached.filter((a) => a.name === name);
    if (same.some((a) => a.size === size)) continue;
    for (const old of same) await call("DELETE", `/attachments/${old.id}`);
    await upload(taskId, file, name);
    added += 1;
    await sleep(PACE_MS);
  }
  console.log(`  Documents: ${added ? `${added} uploaded` : "all up to date"}`);
}

async function syncCommits(logTaskId, idOf) {
  let log;
  try {
    const ref = git(["rev-parse", "--verify", "--quiet", "origin/main"]) ? "origin/main" : "HEAD";
    log = git(["log", "--reverse", "--format=%H%x1f%aI%x1f%s%x1f%b%x1e", ref]);
  } catch {
    console.log("  Commits: skipped (not a git checkout)");
    return;
  }
  const commits = log
    .split("\x1e")
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [sha, date, subject, body = ""] = r.split("\x1f");
      return { sha, date: date.slice(0, 10), subject, body };
    });
  const commentsOn = new Map();
  const seen = async (taskId) => {
    if (!commentsOn.has(taskId)) commentsOn.set(taskId, (await call("GET", `/tasks/${taskId}`)).comments.map((c) => c.body).join("\n"));
    return commentsOn.get(taskId);
  };
  let posted = 0;
  for (const c of commits) {
    const short = c.sha.slice(0, 7);
    const text = `Commit ${short} (${c.date}): ${c.subject}\n${REPO}/commit/${c.sha}`;
    const targets = new Set([logTaskId]);
    for (const title of COMMIT_TICKETS[short] ?? []) if (idOf.get(title)) targets.add(idOf.get(title));
    for (const m of c.body.matchAll(/^TaskFlow:\s*(.+)$/gm)) if (idOf.get(m[1].trim())) targets.add(idOf.get(m[1].trim()));
    for (const taskId of targets) {
      if ((await seen(taskId)).includes(c.sha)) continue;
      await call("POST", `/tasks/${taskId}/comments`, { body: text });
      commentsOn.set(taskId, commentsOn.get(taskId) + "\n" + text);
      posted += 1;
      await sleep(PACE_MS);
    }
  }
  console.log(`  Commits: ${commits.length} in git, ${posted ? `${posted} comments posted` : "all posted already"}`);
}

// ---------- helpers ----------

async function signIn() {
  if (args.demo) {
    tokens = await call("POST", "/auth/demo", undefined, { auth: false });
  } else {
    const email = process.env.TASKFLOW_EMAIL || (await ask("Email: "));
    const password = await ask("Password (hidden): ", { hidden: true });
    try {
      tokens = await call("POST", "/auth/login", { email: email.trim(), password }, { auth: false });
    } catch (e) {
      if (e.status === 401) throw new Error("Wrong email or password. If you only use Google sign-in, add a password on TaskFlow's Account page first.");
      throw e;
    }
  }
  console.log(`Signed in as ${tokens.user.name}`);
}

async function pickOrg(orgs) {
  const admin = orgs.filter((o) => o.role === "OWNER" || o.role === "ADMIN");
  if (!admin.length) throw new Error(`No project ${KEY} found, and you need to be an Owner or Admin of an organisation to create one.`);
  const named = args.org && admin.find((o) => o.name.toLowerCase() === String(args.org).toLowerCase());
  if (args.org && !named) throw new Error(`No organisation called "${args.org}" where you are Owner or Admin.`);
  if (named) return named;
  if (admin.length === 1) return admin[0];
  admin.forEach((o, i) => console.log(`  ${i + 1}. ${o.name}`));
  const org = admin[Number(await ask(`Organisation for the new project (1–${admin.length}): `)) - 1];
  if (!org) throw new Error("No organisation chosen.");
  return org;
}

async function call(method, path, body, { auth = true, attempt = 1, form } = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(auth && tokens ? { Authorization: `Bearer ${tokens.accessToken}` } : {}),
      },
      body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (e) {
    if (attempt < 4) {
      await sleep(2000 * attempt);
      return call(method, path, body, { auth, attempt: attempt + 1, form });
    }
    throw new Error(`Can't reach ${API} (${e.name === "TimeoutError" ? "timed out" : e.message}).`);
  }
  if (res.status === 401 && auth && tokens && attempt === 1) {
    tokens = { ...tokens, ...(await call("POST", "/auth/refresh", { refreshToken: tokens.refreshToken }, { auth: false })) };
    return call(method, path, body, { auth, attempt: 2, form });
  }
  if ((res.status === 429 || res.status >= 500) && attempt < 5) {
    const wait = Number(res.headers.get("retry-after")) * 1000 || 5000 * attempt;
    await sleep(wait);
    return call(method, path, body, { auth, attempt: attempt + 1, form });
  }
  const text = await res.text();
  const data = text ? safeJson(text) : null;
  if (!res.ok) {
    const msg = Array.isArray(data?.message) ? data.message.join(", ") : data?.message ?? res.statusText;
    const err = new Error(`${method} ${path} failed (${res.status}): ${msg}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function upload(taskId, file, name) {
  const form = new FormData();
  form.append("file", new Blob([readFileSync(file)], { type: "text/markdown" }), name);
  return call("POST", `/tasks/${taskId}/attachments`, undefined, { form });
}

function git(argv) {
  return execFileSync("git", argv, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

async function wake() {
  const started = Date.now();
  let told = false;
  while (Date.now() - started < 150_000) {
    try {
      const r = await fetch(`${API}/health`, { signal: AbortSignal.timeout(10_000) });
      if (r.ok) return;
    } catch {}
    if (!told) {
      console.log("Waking the server (the free tier sleeps when idle; this can take a minute)…");
      told = true;
    }
    await sleep(3000);
  }
  throw new Error(`${API} didn't answer for 2.5 minutes.`);
}

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer);
    });
    if (hidden) rl._writeToOutput = () => {}; // don't echo what is typed
  });
}

function printSummary() {
  const by = (type) => list.filter((x) => x.type === type).length;
  console.log(`\n${list.length} tickets: ${by("EPIC")} epics, ${by("FEATURE")} features, ${by("STORY")} user stories, ${by("TASK")} tasks (${list.filter((x) => x.done).length} done)`);
  for (const ep of epics) {
    const under = list.filter((x) => x.labels[0] === ep.label);
    console.log(`  ${String(under.length).padStart(3)}  ${ep.title}${ep.due ? ` (due ${ep.due})` : ""}`);
  }
  console.log(`\nDocuments attached to the hub ticket: ${DOCS.map((d) => relative(".", d)).join(", ")}`);
  console.log("");
}

function check() {
  if (!/^[A-Z]{2,5}$/.test(KEY)) throw new Error("--key must be 2–5 capital letters");
  if (!["PRIVATE", "ORG"].includes(VISIBILITY)) throw new Error("--visibility must be PRIVATE or ORG");
  const titles = new Set();
  for (const t of list) {
    if (titles.has(t.title)) throw new Error(`Two tickets are called "${t.title}"`);
    titles.add(t.title);
    if (!t.priority) throw new Error(`Bad priority on "${t.title}"`);
    if (t.title.length > 200) throw new Error(`Title too long: "${t.title}"`);
    if (t.description.length > 5000) throw new Error(`Description too long: "${t.title}"`);
    if (t.labels.some((l) => l.length > 24)) throw new Error(`Label too long on "${t.title}"`);
  }
  for (const t of list) if (t.parent && !titles.has(t.parent)) throw new Error(`"${t.title}" points at a missing parent "${t.parent}"`);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[a.slice(2)] = true;
    else out[a.slice(2)] = argv[++i];
  }
  return out;
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 200) };
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
