// Fills a local Rally with a demo agency and a week of enquiries, through the real API (so every rule
// runs): sign-up → confirmation link from Mailpit → agency on a trial → enquiries from its public form.
// Local only: needs the services (pnpm dev or the bundle) and Mailpit. Safe to run again.
//   pnpm seed:demo            RALLY_API_URL (default http://localhost:4500), MAILPIT_URL (http://localhost:8025)
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, appendFileSync } from "node:fs";

const API = (process.env.RALLY_API_URL ?? "http://localhost:4500").replace(/\/+$/, "");
const MAILPIT = (process.env.MAILPIT_URL ?? "http://localhost:8025").replace(/\/+$/, "");
const EMAIL = process.env.SEED_DEMO_EMAIL ?? "owner@alpha-events.test";
const AGENCY = { name: "Alpha Events", slug: process.env.SEED_DEMO_SLUG ?? "alpha-events-demo", country: "BD", currency: "BDT" };

// The demo password is made once and kept in .env (ignored by git); it is never printed.
const envFile = new URL("../.env", import.meta.url);
function demoPassword() {
  const current = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
  const found = /^SEED_DEMO_PASSWORD=(.+)$/m.exec(current)?.[1];
  if (found) return found.trim();
  const made = `Demo-${randomBytes(9).toString("base64url")}`;
  appendFileSync(envFile, `${current.endsWith("\n") || !current ? "" : "\n"}# Local demo account (pnpm seed:demo)\nSEED_DEMO_PASSWORD=${made}\n`);
  return made;
}

async function call(path, { method, body, token } = {}) {
  const res = await fetch(`${API}/v1${path}`, {
    method: method ?? (body ? "POST" : "GET"),
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  return { status: res.status, data };
}
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what} failed (${r.status}): ${r.data?.detail ?? r.data?.title ?? ""}`);
  return r.data;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function confirmationLink() {
  for (let i = 0; i < 20; i++) {
    const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${EMAIL} subject:"Confirm your email"`)}`)).json();
    const id = list.messages?.[0]?.ID;
    if (id) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json();
      const token = /token=([\w-]+)/.exec(msg.Text ?? "")?.[1];
      if (token) return token;
    }
    await sleep(500);
  }
  throw new Error("No confirmation email arrived in Mailpit");
}

const password = demoPassword();
let login = await call("/auth/login", { body: { email: EMAIL, password } });
if (login.status === 401 || login.status === 403) {
  if (login.status === 401) must(await call("/auth/register", { body: { email: EMAIL, password, name: "Nadia Rahman" } }), "Sign-up");
  must(await call("/auth/verify-email", { body: { token: await confirmationLink() } }), "Email confirmation");
  login = await call("/auth/login", { body: { email: EMAIL, password } });
}
let token = must(login, "Sign-in").accessToken;

const me = must(await call("/auth/me", { token }), "Profile");
let tenantId = me.memberships[0]?.tenantId;
if (!tenantId) {
  tenantId = must(await call("/tenant", { token, body: { ...AGENCY, contactEmail: EMAIL } }), "Agency sign-up").id;
}
for (let i = 0; ; i++) {
  const r = await call("/auth/switch-agency", { token, body: { tenantId } });
  if (r.status === 200) {
    token = r.data.accessToken;
    break;
  }
  if (i > 30) throw new Error("The agency never became yours (is the identity service consuming events?)");
  await sleep(300);
}
const agency = must(await call("/tenant", { token }), "Agency");

// Enquiries, only if the inbox is still empty: a run again doesn't pile up duplicates.
const existing = must(await call("/leads", { token }), "Inbox").leads.length;
const people = [
  ["Farhana Akter", "01712-345678", "wedding", "2027-02-14", 350, "Outdoor holud and reception in Dhaka; we need decor and catering."],
  ["Tanvir Hasan", "+880 1819 112233", "corporate", "2027-01-20", 120, "Annual sales conference at a hotel in Gulshan."],
  ["Nusrat Jahan", "01911-223344", "holud", "2027-03-05", 200, "Yellow and green theme, rooftop venue."],
  ["Rafiq Chowdhury", "01556 778899", "birthday", "2026-12-28", 60, "Surprise 50th for my father."],
  ["Sadia Islam", "01678-990011", "wedding", "2027-04-18", 500, "Two-day wedding in Chattogram, guests from abroad."],
  ["Imran Kabir", "01733-445566", "corporate", "2027-02-02", 80, ""],
  ["Mehjabin Rahman", "+8801855667788", "other", "", 40, "Book launch with a small reception."],
];
if (existing === 0) {
  for (const [name, phone, eventType, eventDate, guests, message] of people) {
    must(
      await call(`/public/forms/${tenantId}/enquiry/submissions`, {
        body: {
          answers: { name, phone, eventType, eventDate, guests: String(guests), message, email: "" },
          consent: true,
          lang: "en",
          utm: { source: eventType === "corporate" ? "linkedin" : "facebook" },
        },
      }),
      `Enquiry from ${name}`,
    );
  }
}

// Spread the week across the pipeline, once: only while every enquiry is still New.
const inbox = must(await call("/leads", { token }), "Inbox").leads;
const moves = {
  "Tanvir Hasan": ["contacted"],
  "Nusrat Jahan": ["contacted", "qualified"],
  "Sadia Islam": ["contacted", "qualified", "quoted"],
  "Rafiq Chowdhury": ["contacted", "quoted", "won"],
  "Imran Kabir": ["contacted", ["lost", "Chose a cheaper agency"]],
};
if (inbox.every((l) => l.stage === "new")) {
  for (const lead of inbox) {
    for (const step of moves[lead.name] ?? []) {
      const [stage, lostReason] = Array.isArray(step) ? step : [step];
      must(await call(`/leads/${lead.id}/stage`, { method: "PATCH", token, body: { stage, ...(lostReason ? { lostReason } : {}) } }), `Moving ${lead.name}`);
    }
  }
}

// A catalogue to quote from (FR-4.2), once: only while it is empty. Amounts are in poisha.
const catalog = must(await call("/catalog?archived=true", { token }), "Catalogue");
const catalogItems = [
  ["Kacchi biryani dinner", "Catering", "per_guest", 90_000, 125_000, "Star Kabab & Caterers"],
  ["Welcome drinks", "Catering", "per_guest", 8_000, 15_000, "Star Kabab & Caterers"],
  ["Stage and backdrop décor", "Décor", "each", 5_500_000, 7_500_000, "Bloom Décor"],
  ["Flower entrance arch", "Décor", "each", 1_200_000, 1_800_000, "Bloom Décor"],
  ["Photographer", "Photo and video", "per_hour", 200_000, 350_000, "Lens Story"],
  ["Cinematic video", "Photo and video", "each", 4_000_000, 6_000_000, "Lens Story"],
  ["Guest bus (40 seats)", "Transport", "per_day", 1_000_000, 1_400_000, "Green Line Rentals"],
  ["Sound and lights", "Production", "per_day", 2_500_000, 3_500_000, null],
];
if (catalog.items.length === 0) {
  const ids = {};
  for (const [name, category, unit, costMinor, priceMinor, vendorName] of catalogItems) {
    ids[name] = must(
      await call("/catalog/items", { token, body: { name, category, unit, costMinor, priceMinor, vendorName, currency: agency.currency } }),
      `Catalogue item ${name}`,
    ).id;
  }
  must(
    await call("/catalog/packages", {
      token,
      body: {
        name: "Wedding essentials",
        category: "Packages",
        currency: agency.currency,
        parts: [
          { itemId: ids["Kacchi biryani dinner"], qtyMilli: 1000 },
          { itemId: ids["Welcome drinks"], qtyMilli: 1000 },
          { itemId: ids["Stage and backdrop décor"], qtyMilli: 1000 },
          { itemId: ids["Photographer"], qtyMilli: 6000 },
        ],
      },
    }),
    "Catalogue package",
  );
}

console.log(`Demo agency "${agency.name}" (${agency.slug}) on a ${agency.plan} trial until ${agency.trialEndsAt?.slice(0, 10)}`);
console.log(`Inbox: ${existing === 0 ? people.length : existing} enquiries`);
console.log(`Catalogue: ${catalog.items.length === 0 ? catalogItems.length : catalog.items.length} items`);
console.log(`Sign in at http://localhost:5173 as ${EMAIL}; the password is SEED_DEMO_PASSWORD in .env`);
console.log(`Public form: http://localhost:3001/${agency.slug}/f/enquiry`);
