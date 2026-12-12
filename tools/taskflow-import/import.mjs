#!/usr/bin/env node
// Imports the Rally task list (rally-tasks.mjs) into TaskFlow as a project with tickets.
//
//   node tools/taskflow-import/import.mjs                 # live TaskFlow, asks for email and password
//   node tools/taskflow-import/import.mjs --dry-run       # show what would be created
//   node tools/taskflow-import/import.mjs --api http://localhost:4000 --web http://localhost:3000 --demo
//
// Options:
//   --api <url>        TaskFlow API (default: live API, or TASKFLOW_API)
//   --web <url>        TaskFlow web app, for the final link (default: live site, or TASKFLOW_WEB)
//   --org <name>       organisation to create the project in (asked if you have several)
//   --name <text>      project name (default "Rally")
//   --key <KEY>        project key, 2–5 capital letters (default "RLY")
//   --visibility <v>   PRIVATE (default, only you and people you add) or ORG (whole organisation)
//   --demo             sign in to the demo account (local testing only)
//   --yes              don't ask for confirmation
//   --dry-run          print the plan and exit
// Your password is typed into this terminal and sent only to the TaskFlow API you chose.
import { createInterface } from "node:readline";
import { phases } from "./rally-tasks.mjs";

const args = parseArgs(process.argv.slice(2));
const API = String(args.api ?? process.env.TASKFLOW_API ?? "https://taskflow-api-0f7w.onrender.com").replace(/\/+$/, "");
const WEB = String(args.web ?? process.env.TASKFLOW_WEB ?? "https://taskflow-ramzan.vercel.app").replace(/\/+$/, "");
const NAME = String(args.name ?? "Rally");
const KEY = String(args.key ?? "RLY");
const VISIBILITY = String(args.visibility ?? "PRIVATE").toUpperCase();
const PRIORITY = { U: "URGENT", H: "HIGH", M: "MEDIUM", L: "LOW" };
const PACE_MS = 250; // TaskFlow allows 300 requests a minute

const tickets = phases.flatMap((phase, i) =>
  phase.tasks.map((task) => ({
    column: task.done ? "Done" : "Backlog",
    title: task.title,
    priority: PRIORITY[task.priority],
    labels: [phase.label, ...task.labels].slice(0, 8),
    dueDate: phase.due ? `${phase.due}T12:00:00.000Z` : null,
    description: [
      `Phase ${i}: ${phase.name}${phase.due ? ` (due ${phase.due})` : ""}`,
      `Docs: ${task.refs}`,
      `Done when: ${task.doneWhen}`,
      "",
      "Docs live in github.com/RamzanTingku/rally/tree/main/docs",
    ].join("\n"),
  })),
);

check();
if (args["dry-run"]) {
  printPlan();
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

  const orgs = (await call("GET", "/orgs")).filter((o) => o.role === "OWNER" || o.role === "ADMIN");
  if (orgs.length === 0) throw new Error("You need to be an Owner or Admin of an organisation to create a project.");
  let org = args.org ? orgs.find((o) => o.name.toLowerCase() === String(args.org).toLowerCase()) : orgs.length === 1 ? orgs[0] : null;
  if (args.org && !org) throw new Error(`No organisation called "${args.org}" where you are Owner or Admin.`);
  if (!org) {
    orgs.forEach((o, i) => console.log(`  ${i + 1}. ${o.name}`));
    const pick = Number(await ask(`Organisation (1–${orgs.length}): `));
    org = orgs[pick - 1];
    if (!org) throw new Error("No organisation chosen.");
  }

  const existing = await call("GET", `/orgs/${org.id}/projects`);
  if (existing.some((p) => p.key === KEY)) {
    throw new Error(`"${org.name}" already has a project with key ${KEY}. Nothing was created. Use --key to pick another key.`);
  }

  printPlan(org.name);
  if (!args.yes) {
    const answer = (await ask("Create it? (y/N) ")).trim().toLowerCase();
    if (answer !== "y" && answer !== "yes") throw new Error("Cancelled. Nothing was created.");
  }

  const created = await call("POST", `/orgs/${org.id}/projects`, { name: NAME, key: KEY, visibility: VISIBILITY });
  const project = await call("GET", `/projects/${created.id}`);
  const columnId = Object.fromEntries(project.columns.map((c) => [c.name, c.id]));
  for (const name of ["Backlog", "Done"]) {
    if (!columnId[name]) throw new Error(`The new project has no "${name}" column.`);
  }

  let n = 0;
  for (const tk of tickets) {
    await call("POST", `/projects/${created.id}/tasks`, {
      columnId: columnId[tk.column],
      title: tk.title,
      description: tk.description,
      priority: tk.priority,
      labels: tk.labels,
      dueDate: tk.dueDate,
    });
    n += 1;
    process.stdout.write(`\r  Tickets created: ${n}/${tickets.length}`);
    await sleep(PACE_MS);
  }
  console.log(`\n✓ Done. Open the board: ${WEB}/p/${created.id}`);
}

// ---------- helpers ----------

async function call(method, path, body, { auth = true, attempt = 1 } = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(auth && tokens ? { Authorization: `Bearer ${tokens.accessToken}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    if (attempt < 4) {
      await sleep(2000 * attempt);
      return call(method, path, body, { auth, attempt: attempt + 1 });
    }
    throw new Error(`Can't reach ${API} (${e.name === "TimeoutError" ? "timed out" : e.message}).`);
  }
  if (res.status === 401 && auth && tokens && attempt === 1) {
    tokens = { ...tokens, ...(await call("POST", "/auth/refresh", { refreshToken: tokens.refreshToken }, { auth: false })) };
    return call(method, path, body, { auth, attempt: 2 });
  }
  if ((res.status === 429 || res.status >= 500) && attempt < 5) {
    const wait = Number(res.headers.get("retry-after")) * 1000 || 5000 * attempt;
    await sleep(wait);
    return call(method, path, body, { auth, attempt: attempt + 1 });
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

function printPlan(orgName) {
  const byPriority = tickets.reduce((m, t) => ({ ...m, [t.priority]: (m[t.priority] ?? 0) + 1 }), {});
  console.log(`\nProject "${NAME}" (${KEY}, ${VISIBILITY === "PRIVATE" ? "private" : "visible to the organisation"})${orgName ? ` in "${orgName}"` : ""}`);
  console.log(`${tickets.length} tickets: ${Object.entries(byPriority).map(([p, c]) => `${c} ${p.toLowerCase()}`).join(", ")}`);
  for (const [i, p] of phases.entries()) console.log(`  ${String(p.tasks.length).padStart(3)}  Phase ${i}: ${p.name}${p.due ? ` (due ${p.due})` : ""}`);
  console.log("");
}

function check() {
  if (!/^[A-Z]{2,5}$/.test(KEY)) throw new Error("--key must be 2–5 capital letters");
  if (!["PRIVATE", "ORG"].includes(VISIBILITY)) throw new Error("--visibility must be PRIVATE or ORG");
  for (const t of tickets) {
    if (!t.priority) throw new Error(`Bad priority on "${t.title}"`);
    if (t.title.length > 200) throw new Error(`Title too long: "${t.title}"`);
    if (t.description.length > 5000) throw new Error(`Description too long: "${t.title}"`);
    if (t.labels.some((l) => l.length > 24)) throw new Error(`Label too long on "${t.title}"`);
  }
}

function parseArgs(list) {
  const out = {};
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (!a.startsWith("--")) continue;
    const next = list[i + 1];
    if (next === undefined || next.startsWith("--")) out[a.slice(2)] = true;
    else out[a.slice(2)] = list[++i];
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
