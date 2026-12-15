#!/usr/bin/env node
// Brings the Rally board in TaskFlow in line with the task list (rally-tasks.mjs):
//   - makes the project if it doesn't exist yet
//   - sets each ticket's type (Epic, Feature, User story, Task, Human validation), parent, story points and
//     hour estimate, and adds the tickets that are missing
//   - logs time from git: each commit that names tickets ("TaskFlow: <title>") logs the time since the
//     commit before it on those tickets (a rough guide; once per commit, so re-runs add nothing)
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
//   --no-time          don't log time from commits
//   --demo             sign in to the demo account (local testing only)
//   --yes              don't ask for confirmation
// Your password is typed into this terminal and sent only to the TaskFlow API you chose.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { epics, REPO, STORY_POINTS, tickets } from "./rally-tasks.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = parseArgs(process.argv.slice(2));
const API = String(args.api ?? process.env.TASKFLOW_API ?? "https://taskflow-api-l9nr.onrender.com").replace(/\/+$/, "");
const WEB = String(args.web ?? process.env.TASKFLOW_WEB ?? "https://taskflow-ramzan.vercel.app").replace(/\/+$/, "");
const NAME = String(args.name ?? "Rally");
const KEY = String(args.key ?? "RLY");
const VISIBILITY = String(args.visibility ?? "PRIVATE").toUpperCase();
const PACE_MS = 250; // TaskFlow allows 300 requests a minute
const TYPE_NAME = { EPIC: "epics", FEATURE: "features", STORY: "user stories", TASK: "tasks", VALIDATION: "human validations" };
/** Time logged for a commit: the gap since the commit before it, unless that gap is a break between work sessions. */
const TIME = { breakHours: 3, afterBreakHours: 1, minHours: 0.1 };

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

/**
 * Older titles of tickets renamed since, besides each ticket's own `formerly`: used to find the ticket on the
 * board (so it is renamed, not copied) and to read older commit messages.
 */
const RENAMED = {
  "Hosting: Render (Docker), Render Key Value (noeviction), Aiven MySQL, Vercel projects, R2 bucket": "Hosting: Render (Docker), Render Key Value (noeviction), Aiven PostgreSQL, Vercel projects, R2 bucket",
  "Move to paid hosting: separate worker, persistent Redis, managed MySQL backups": "Move to paid hosting: separate worker, persistent Redis, managed PostgreSQL backups",
  "docker-compose: MySQL 8, Redis 7, MinIO, Mailpit, stripe-mock, WireMock": "docker-compose: PostgreSQL 17, Redis 7, MinIO, Mailpit, stripe-mock, WireMock",
  "Drizzle + MySQL: schema folder, migrations at boot with GET_LOCK, drizzle-kit check": "Drizzle + PostgreSQL: schema folder, migrations at boot with an advisory lock, drizzle-kit check",
};

const list = tickets();
for (const t of list) if (t.formerly) RENAMED[t.formerly] ??= t.title;
const currentTitle = (title) => RENAMED[title] ?? title;
/** Every older title of a ticket, newest first. */
const olderTitles = (item) => [...new Set([item.formerly, ...Object.keys(RENAMED).filter((old) => RENAMED[old] === item.title)].filter(Boolean))];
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
  if (tasks.length && tasks.some((t) => t.points === undefined)) {
    throw new Error("This TaskFlow server doesn't have story points yet. Deploy the TaskFlow version with estimates and time logs first.");
  }

  // ---------- work out the changes ----------
  const byTitle = new Map(tasks.map((t) => [t.title, t]));
  const plan = []; // { op: "create" | "update", item, existing?, patch? }
  for (const item of list) {
    const existing = byTitle.get(item.title) ?? olderTitles(item).map((old) => byTitle.get(old)).find(Boolean);
    if (!existing) {
      plan.push({ op: "create", item });
      continue;
    }
    const patch = {};
    if (existing.type !== item.type) patch.type = item.type;
    if ((existing.points ?? null) !== item.points) patch.points = item.points;
    if ((existing.estimateHours ?? null) !== item.estimateHours) patch.estimateHours = item.estimateHours;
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
  console.log(`  Update:  ${moved.length} tickets (type, parent, points, estimate${args.refresh ? ", details" : ""})`);
  if (extra.length) console.log(`  Leave:   ${extra.length} tickets on the board that aren't in the list`);
  if (!args["no-docs"]) console.log(`  Attach:  documents that are new or changed (${DOCS.length} files checked)`);
  if (!args["no-commits"]) console.log(`  Comment: commits not posted yet`);
  if (!args["no-time"]) console.log(`  Time:    log hours from commits not logged yet`);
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
        points: p.item.points,
        estimateHours: p.item.estimateHours,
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
  if (!args["no-time"]) await syncTime(idOf);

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

/** Commits on main, oldest first; null outside a git checkout. */
function readCommits({ merges = true } = {}) {
  let log;
  try {
    const ref = git(["rev-parse", "--verify", "--quiet", "origin/main"]) ? "origin/main" : "HEAD";
    log = git(["log", "--reverse", ...(merges ? [] : ["--no-merges"]), "--format=%H%x1f%aI%x1f%s%x1f%b%x1e", ref]);
  } catch {
    return null;
  }
  return log
    .split("\x1e")
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [sha, at, subject, body = ""] = r.split("\x1f");
      // The author date keeps the author's own offset, so its first ten characters are their local day.
      return { sha, at, date: at.slice(0, 10), subject, body, titles: [...body.matchAll(/^TaskFlow:\s*(.+)$/gm)].map((m) => currentTitle(m[1].trim())) };
    });
}

/**
 * Hours per ticket per commit. A commit's time is the gap since the commit before it (a work session's
 * first commit, after a break, gets a nominal hour), shared equally by the tickets it names.
 */
function timeFromCommits(commits) {
  const out = [];
  let prev = null;
  for (const c of commits) {
    const gap = prev ? (Date.parse(c.at) - Date.parse(prev.at)) / 3_600_000 : Infinity;
    prev = c;
    const titles = [...new Set([...(COMMIT_TICKETS[c.sha.slice(0, 7)] ?? []), ...c.titles])];
    if (!titles.length) continue;
    const hours = gap > TIME.breakHours ? TIME.afterBreakHours : gap;
    const each = Math.max(TIME.minHours, Math.round((hours / titles.length) * 20) / 20); // to 3 minutes
    for (const title of titles) out.push({ title, hours: each, date: c.date, sha: c.sha, subject: c.subject });
  }
  return out;
}

async function syncTime(idOf) {
  const commits = readCommits({ merges: false });
  if (!commits) {
    console.log("  Time: skipped (not a git checkout)");
    return;
  }
  const entries = timeFromCommits(commits).filter((e) => idOf.get(e.title));
  const logsOn = new Map();
  let added = 0;
  let hours = 0;
  for (const e of entries) {
    const taskId = idOf.get(e.title);
    if (!logsOn.has(taskId)) logsOn.set(taskId, ((await call("GET", `/tasks/${taskId}`)).timeLogs ?? []).map((l) => l.note).join("\n"));
    const short = e.sha.slice(0, 7);
    if (logsOn.get(taskId).includes(`commit ${short}`)) continue;
    const note = `From git, commit ${short}: ${e.subject}`.slice(0, 200);
    await call("POST", `/tasks/${taskId}/time`, { hours: e.hours, date: e.date, note });
    logsOn.set(taskId, logsOn.get(taskId) + "\n" + note);
    added += 1;
    hours += e.hours;
    await sleep(PACE_MS);
  }
  console.log(`  Time: ${entries.length} entries from commits, ${added ? `${added} logged (${Math.round(hours * 10) / 10} h)` : "all logged already"}`);
}

async function syncCommits(logTaskId, idOf) {
  const commits = readCommits();
  if (!commits) {
    console.log("  Commits: skipped (not a git checkout)");
    return;
  }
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
    for (const title of c.titles) if (idOf.get(title)) targets.add(idOf.get(title));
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
  const sum = (xs, f) => xs.reduce((s, x) => s + (f(x) ?? 0), 0);
  const leaves = list.filter((x) => x.type === "TASK" || x.type === "VALIDATION");
  console.log(`\n${list.length} tickets: ${by("EPIC")} epics, ${by("FEATURE")} features, ${by("STORY")} user stories, ${by("TASK")} tasks, ${by("VALIDATION")} human validations (${list.filter((x) => x.done).length} done)`);
  console.log(`${sum(leaves, (x) => x.points)} points, ${sum(leaves.filter((x) => x.done), (x) => x.points)} done; ${leaves.filter((x) => x.estimateHours != null).length} tickets with an hour estimate`);
  for (const ep of epics) {
    const under = list.filter((x) => x.labels[0] === ep.label);
    const pts = sum(under, (x) => x.points);
    const left = sum(under.filter((x) => !x.done), (x) => x.points);
    console.log(`  ${String(under.length).padStart(3)}  ${String(pts).padStart(4)} pts (${String(left).padStart(4)} left)  ${ep.title}${ep.due ? ` (due ${ep.due})` : ""}`);
  }
  const time = readCommits({ merges: false });
  if (time) {
    const entries = timeFromCommits(time);
    const known = new Set(list.map((x) => x.title));
    const lost = [...new Set(entries.filter((e) => !known.has(e.title)).map((e) => e.title))];
    console.log(`\nTime from commits: ${Math.round(sum(entries, (e) => e.hours) * 10) / 10} h over ${new Set(entries.map((e) => e.title)).size} tickets${lost.length ? `; ${lost.length} titles named in commits aren't in the list (renamed?): ${lost.join(" · ")}` : ""}`);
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
    if ((t.type === "TASK" || t.type === "VALIDATION") && !STORY_POINTS.includes(t.points)) throw new Error(`"${t.title}" needs story points (${STORY_POINTS.join(", ")})`);
    if (t.type !== "TASK" && t.type !== "VALIDATION" && t.points != null) throw new Error(`Only tasks and validations take points: "${t.title}"`);
    if (t.estimateHours != null && !(t.estimateHours >= 0 && t.estimateHours <= 1000)) throw new Error(`Bad hour estimate on "${t.title}"`);
    if (t.title.length > 200) throw new Error(`Title too long: "${t.title}"`);
    if (t.description.length > 5000) throw new Error(`Description too long: "${t.title}"`);
    if (t.labels.some((l) => l.length > 24)) throw new Error(`Label too long on "${t.title}"`);
  }
  for (const t of list) if (t.parent && !titles.has(t.parent)) throw new Error(`"${t.title}" points at a missing parent "${t.parent}"`);
  const typeOf = new Map(list.map((t) => [t.title, t.type]));
  for (const t of list) if (t.type === "VALIDATION" && !["STORY", "FEATURE"].includes(typeOf.get(t.parent))) throw new Error(`Human validation "${t.title}" must sit under a story or feature`);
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
