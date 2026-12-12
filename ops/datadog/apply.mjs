#!/usr/bin/env node
// Creates or updates Rally's Datadog SLOs, monitors and dashboards from the JSON in this folder.
// See TDD §23.8 and docs/setup/monitoring.md Part F.
//
//   node ops/datadog/apply.mjs --check                      # validate the JSON, no network, no keys
//   node ops/datadog/apply.mjs --dry-run                    # show what would be created or updated
//   node ops/datadog/apply.mjs                              # apply (env demo)
//   node ops/datadog/apply.mjs --env production --notify @ops-alerts
//
// Needs DD_API_KEY, DD_APP_KEY and DD_SITE (e.g. us5.datadoghq.com) in the environment, except with --check.
// Matching is by name or title, so running it twice updates instead of duplicating.
// Placeholders: __ENV__ (from --env), __NOTIFY__ (from --notify), "slo-id:<file name>" (the SLO's Datadog ID).
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = parseArgs(process.argv.slice(2));
const ENV = String(args.env ?? "demo");
const NOTIFY = args.notify === undefined || args.notify === true ? "" : String(args.notify);
const WIDGET_TYPES = new Set(["group", "timeseries", "query_value", "toplist", "note", "manage_status", "slo", "log_stream"]);

const files = {
  slos: load("slos"),
  monitors: load("monitors"),
  dashboards: load("dashboards"),
};

const problems = validate(files);
if (problems.length) {
  console.error(`✗ ${problems.length} problem(s):\n  - ${problems.join("\n  - ")}`);
  process.exit(1);
}
console.log(`✓ ${files.slos.length} SLOs, ${files.monitors.length} monitors and ${files.dashboards.length} dashboards are valid.`);
if (args.check) process.exit(0);

if (!/^(production|demo|staging)$/.test(ENV)) fail("--env must be demo, production or staging");
for (const k of ["DD_API_KEY", "DD_APP_KEY", "DD_SITE"]) if (!process.env[k]) fail(`${k} is not set. See docs/setup/monitoring.md Part F.`);
// DD_API_BASE overrides the API URL (used by tests with a local fake).
const BASE = process.env.DD_API_BASE ?? `https://api.${process.env.DD_SITE.replace(/^https?:\/\//, "").replace(/^api\./, "")}`;
const dry = Boolean(args["dry-run"]);
console.log(`${dry ? "Dry run against" : "Applying to"} ${BASE} for env "${ENV}"${NOTIFY ? `, alerts to ${NOTIFY}` : ""}\n`);

try {
  const sloIds = {};
  for (const { key, json } of files.slos) {
    const body = fill(json, sloIds, true);
    const found = (await dd("GET", `/api/v1/slo?query=${encodeURIComponent(body.name)}&limit=100`)).data?.find((s) => s.name === body.name);
    if (found) {
      sloIds[key] = found.id;
      await write("update", "SLO", body.name, () => dd("PUT", `/api/v1/slo/${found.id}`, body));
    } else {
      const res = await write("create", "SLO", body.name, () => dd("POST", "/api/v1/slo", body));
      sloIds[key] = res?.data?.[0]?.id ?? `(new ${key})`;
    }
  }
  for (const { json } of files.monitors) {
    const body = fill(json, sloIds, true);
    const found = (await dd("GET", `/api/v1/monitor?name=${encodeURIComponent(body.name)}`)).find((m) => m.name === body.name);
    if (found) await write("update", "monitor", body.name, () => dd("PUT", `/api/v1/monitor/${found.id}`, body));
    else await write("create", "monitor", body.name, () => dd("POST", "/api/v1/monitor", body));
  }
  const existing = (await dd("GET", "/api/v1/dashboard")).dashboards ?? [];
  for (const { json } of files.dashboards) {
    const body = fill(json, sloIds, false);
    const found = existing.find((d) => d.title === body.title);
    const res = found
      ? await write("update", "dashboard", body.title, () => dd("PUT", `/api/v1/dashboard/${found.id}`, body))
      : await write("create", "dashboard", body.title, () => dd("POST", "/api/v1/dashboard", body));
    if (res?.url) console.log(`    https://app.${process.env.DD_SITE}${res.url}`);
  }
  console.log(dry ? "\nDry run only: nothing was changed." : "\n✓ Done.");
} catch (e) {
  fail(e.message);
}

// ---------- helpers ----------

function load(folder) {
  return readdirSync(join(HERE, folder))
    .filter((n) => n.endsWith(".json"))
    .sort()
    .map((n) => {
      const path = join(HERE, folder, n);
      try {
        return { key: n.replace(/\.json$/, ""), path, json: JSON.parse(readFileSync(path, "utf8")) };
      } catch (e) {
        return { key: n.replace(/\.json$/, ""), path, json: null, error: e.message };
      }
    });
}

function validate({ slos, monitors, dashboards }) {
  const out = [];
  const sloKeys = new Set(slos.map((s) => s.key));
  const refs = (text, where) => {
    for (const [, key] of text.matchAll(/slo-id:([a-z0-9-]+)/g)) if (!sloKeys.has(key)) out.push(`${where}: unknown SLO "${key}"`);
  };
  const seen = new Set();
  const unique = (name, where) => {
    if (seen.has(name)) out.push(`${where}: duplicate name "${name}"`);
    seen.add(name);
  };
  for (const f of [...slos, ...monitors, ...dashboards]) if (f.error) out.push(`${f.path}: invalid JSON (${f.error})`);

  for (const { key, json } of slos.filter((f) => f.json)) {
    const w = `slos/${key}.json`;
    if (!json.name?.startsWith("Rally · ")) out.push(`${w}: name must start with "Rally · "`);
    if (!["metric", "time_slice"].includes(json.type)) out.push(`${w}: type must be metric or time_slice`);
    if (json.type === "metric" && !(json.query?.numerator && json.query?.denominator)) out.push(`${w}: metric SLO needs numerator and denominator`);
    if (json.type === "time_slice" && !json.sli_specification?.time_slice) out.push(`${w}: time_slice SLO needs sli_specification.time_slice`);
    if (!Array.isArray(json.thresholds) || !json.thresholds.every((t) => t.timeframe && typeof t.target === "number")) out.push(`${w}: thresholds need timeframe and target`);
    if (!JSON.stringify(json).includes("env:__ENV__")) out.push(`${w}: queries must filter on env:__ENV__`);
    unique(json.name, w);
  }
  for (const { key, json } of monitors.filter((f) => f.json)) {
    const w = `monitors/${key}.json`;
    if (!json.name?.startsWith("[Rally] ")) out.push(`${w}: name must start with "[Rally] "`);
    if (!["query alert", "slo alert"].includes(json.type)) out.push(`${w}: type must be "query alert" or "slo alert"`);
    if (!json.query || !json.message) out.push(`${w}: query and message are required`);
    if (typeof json.options?.thresholds?.critical !== "number") out.push(`${w}: options.thresholds.critical must be a number`);
    if (json.type === "query alert" && !json.query.includes("env:__ENV__")) out.push(`${w}: query must filter on env:__ENV__`);
    if (json.type === "slo alert" && !/slo-id:/.test(json.query)) out.push(`${w}: slo alert must reference slo-id:<name>`);
    if (!json.message?.includes("__NOTIFY__")) out.push(`${w}: message must end with __NOTIFY__`);
    refs(json.query ?? "", w);
    unique(json.name, w);
  }
  for (const { key, json } of dashboards.filter((f) => f.json)) {
    const w = `dashboards/${key}.json`;
    if (!json.title?.startsWith("Rally · ")) out.push(`${w}: title must start with "Rally · "`);
    if (json.layout_type !== "ordered") out.push(`${w}: layout_type must be "ordered"`);
    if (!Array.isArray(json.widgets) || json.widgets.length === 0) out.push(`${w}: no widgets`);
    const vars = new Set((json.template_variables ?? []).map((v) => v.name));
    const walk = (widgets, path) =>
      widgets.forEach((wd, i) => {
        const d = wd.definition ?? {};
        const at = `${w} ${path}${i}`;
        if (!WIDGET_TYPES.has(d.type)) out.push(`${at}: unknown widget type "${d.type}"`);
        if (d.type === "group") walk(d.widgets ?? [], `${path}${i}.`);
        if (d.type !== "note" && d.type !== "group" && !d.title) out.push(`${at}: widget needs a title`);
        for (const r of d.requests ?? []) {
          const names = new Set((r.queries ?? []).map((q) => q.name));
          for (const fm of r.formulas ?? []) {
            for (const [ref] of fm.formula.matchAll(/\bq\d+\b/g)) if (!names.has(ref)) out.push(`${at}: formula uses ${ref}, which has no query`);
          }
        }
      });
    walk(json.widgets ?? [], "widget ");
    const text = JSON.stringify(json);
    for (const [, v] of text.matchAll(/\$([a-z_]+)/g)) if (!vars.has(v)) out.push(`${w}: uses $${v} but has no such template variable`);
    refs(text, w);
    unique(json.title, w);
  }
  return out;
}

function fill(json, sloIds, suffixEnv) {
  let text = JSON.stringify(json)
    .replaceAll("__ENV__", ENV)
    .replaceAll("\\n__NOTIFY__", NOTIFY ? `\\n${NOTIFY}` : "")
    .replace(/slo-id:([a-z0-9-]+)/g, (_, key) => sloIds[key] ?? `(new ${key})`);
  const body = JSON.parse(text);
  if (suffixEnv && body.name) body.name = `${body.name} (${ENV})`;
  return body;
}

async function write(action, kind, name, run) {
  console.log(`  ${action === "create" ? "+" : "~"} ${action} ${kind}: ${name}`);
  return dry ? null : run();
}

async function dd(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "DD-API-KEY": process.env.DD_API_KEY,
      "DD-APPLICATION-KEY": process.env.DD_APP_KEY,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) {
    let detail = text.slice(0, 300);
    try {
      detail = JSON.parse(text).errors?.join("; ") ?? detail;
    } catch {}
    throw new Error(`${method} ${path.split("?")[0]} failed (${res.status}): ${detail}`);
  }
  return text ? JSON.parse(text) : null;
}

function parseArgs(list) {
  const out = {};
  for (let i = 0; i < list.length; i++) {
    if (!list[i].startsWith("--")) continue;
    const next = list[i + 1];
    if (next === undefined || next.startsWith("--")) out[list[i].slice(2)] = true;
    else out[list[i].slice(2)] = list[++i];
  }
  return out;
}

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}
