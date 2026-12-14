// Fills a local Rally with a demo agency and a week of enquiries, through the real API (so every rule
// runs): sign-up → confirmation link from Mailpit → agency on a trial → enquiries from its public form.
// Local only: needs the services (pnpm dev or the bundle) and Mailpit. Safe to run again.
// It refuses to run against the live environment (docs/ENVIRONMENTS.md): demo data never goes there.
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

/** Stops before anything is written when the target is the live environment. */
async function refuseLive() {
  const health = await fetch(`${API}/health`).then((r) => r.json()).catch(() => null);
  if (process.env.RALLY_ENV === "live" || health?.environment === "live") {
    console.error("Refusing to seed: this is the live environment. Demo data goes to local or dev only.");
    process.exit(1);
  }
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

await refuseLive();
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

// The rest of the MVP flow (docs/MVP.md), once: only while the agency has no quotes yet.
// Vendors; Rafiq's wedding quoted, sent, accepted → event, invoices, deposit paid, vendors booked, costs, tasks;
// Sadia's quote sent and waiting; a bKash payment reported by the client, waiting for the agency to check.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const quotesNow = must(await call("/quotes", { token }), "Quotes").quotes;
let flow = "already there";
if (quotesNow.length === 0) {
  const vendorIds = {};
  for (const [name, category, phone] of [
    ["Star Kabab & Caterers", "catering", "01711000101"],
    ["Bloom Décor", "decor", "01811000202"],
    ["Lens Story", "photo", "01911000303"],
    ["Green Line Rentals", "transport", "01611000404"],
  ]) {
    vendorIds[name] = must(await call("/vendors", { token, body: { name, category, phone } }), `Vendor ${name}`).id;
  }
  const lead = (name) => inbox.find((l) => l.name === name);
  const quote = async (who, title, eventDate, guests, lines) => {
    const l = lead(who);
    return must(
      await call("/quotes", {
        token,
        body: { clientName: who, clientPhone: l?.phone ?? null, title, eventDate, guests, leadId: l?.id ?? null, lines },
      }),
      `Quote for ${who}`,
    );
  };
  const wedding = await quote("Rafiq Chowdhury", "Wedding reception", "2027-02-14", 250, [
    { name: "Kacchi biryani dinner", unit: "per_guest", qtyMilli: 1000, unitPriceMinor: 125_000, unitCostMinor: 90_000 },
    { name: "Stage and backdrop décor", unit: "each", qtyMilli: 1000, unitPriceMinor: 7_500_000, unitCostMinor: 5_500_000 },
    { name: "Photographer", unit: "per_hour", qtyMilli: 6000, unitPriceMinor: 350_000, unitCostMinor: 200_000 },
  ]);
  const { link } = must(await call(`/quotes/${wedding.id}/send`, { token, body: { via: "link" } }), "Sending the wedding quote");
  const share = link.split("/q/")[1];
  must(await call(`/public/quotes/${share}/accept`, { body: { name: "Rafiq Chowdhury", agree: true } }), "Client accepts");
  let event;
  let invoices = [];
  for (let i = 0; i < 40 && !(event && invoices.length === 3); i++) {
    await wait(500);
    event = must(await call("/events", { token }), "Events").events.find((e) => e.quoteId === wedding.id);
    invoices = must(await call(`/invoices?quoteId=${wedding.id}`, { token }), "Invoices").invoices;
  }
  if (!event || invoices.length !== 3) throw new Error("The accepted quote didn't make its event and invoices; is the bundle running with Redis?");
  const byDue = [...invoices].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const [deposit, second] = byDue;
  must(
    await call(`/invoices/${deposit.id}/payments`, {
      token,
      body: { amountMinor: deposit.balanceMinor, method: "bkash", paidOn: "2026-12-12", reference: "8N7A2KQ1" },
    }),
    "Deposit paid",
  );
  must(await call(`/invoices/${second.id}/send`, { token, body: {} }), "Second invoice sent");
  must(
    await call("/public/invoices/claims", {
      body: { quote: wedding.id, number: second.number, method: "bkash", reference: "9QW3LM7X", amountMinor: 5_000_000, paidOn: "2026-12-13" },
    }),
    "Client reports a payment",
  );
  for (const [vendor, service, amountMinor, status] of [
    ["Star Kabab & Caterers", "Dinner for 250", 22_500_000, "confirmed"],
    ["Bloom Décor", "Stage and backdrop", 5_500_000, "confirmed"],
    ["Lens Story", "Photographer, 6 hours", 1_200_000, "requested"],
  ]) {
    const b = must(await call(`/events/${event.id}/bookings`, { token, body: { vendorId: vendorIds[vendor], service, amountMinor } }), `Booking ${vendor}`);
    if (status !== "requested") must(await call(`/bookings/${b.id}`, { method: "PUT", token, body: { status } }), "Booking status");
  }
  for (const [description, paidTo, amountMinor, method] of [
    ["Catering advance", "Star Kabab & Caterers", 8_000_000, "bank"],
    ["Décor advance", "Bloom Décor", 2_000_000, "bkash"],
  ]) {
    must(await call("/expenses", { token, body: { eventId: event.id, description, paidTo, amountMinor, currency: agency.currency, method, paidOn: "2026-12-12" } }), `Expense ${description}`);
  }
  const tasks = must(await call(`/events/${event.id}/tasks`, { token }), "Checklist").tasks;
  for (const t of tasks.slice(0, 2)) must(await call(`/events/${event.id}/tasks/${t.id}`, { method: "PUT", token, body: { done: true } }), "Task done");
  const offsite = await quote("Sadia Islam", "Company offsite", "2027-01-22", 80, [
    { name: "Guest bus (40 seats)", unit: "per_day", qtyMilli: 2000, unitPriceMinor: 1_400_000, unitCostMinor: 1_000_000 },
    { name: "Sound and lights", unit: "per_day", qtyMilli: 1000, unitPriceMinor: 3_500_000, unitCostMinor: 2_500_000 },
  ]);
  must(await call(`/quotes/${offsite.id}/send`, { token, body: { via: "link" } }), "Sending the offsite quote");
  flow = `wedding booked (client page http://localhost:3001/q/${share}), offsite quote sent, 4 vendors`;
}

console.log(`Demo agency "${agency.name}" (${agency.slug}) on a ${agency.plan} trial until ${agency.trialEndsAt?.slice(0, 10)}`);
console.log(`Inbox: ${existing === 0 ? people.length : existing} enquiries`);
console.log(`Catalogue: ${catalog.items.length === 0 ? catalogItems.length : catalog.items.length} items`);
console.log(`Sign in at http://localhost:5173 as ${EMAIL}; the password is SEED_DEMO_PASSWORD in .env`);
console.log(`Public form: http://localhost:3001/${agency.slug}/f/enquiry`);
console.log(`MVP flow: ${flow}`);
