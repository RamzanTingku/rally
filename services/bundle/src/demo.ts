import { randomBytes, type KeyObject } from "node:crypto";
import { DEMO_AGENCY_KEY, DEMO_EMAIL, DEMO_USER_ID, signAccessToken } from "@rally/service-kit";

/**
 * Fills the public demo (FR-1.15) through Rally's own API, so every rule runs. A new agency is made each week,
 * because trials end after 14 days and dates go stale; visitors move to it only once it is complete.
 */
interface Reply {
  statusCode: number;
  body: string;
}
export interface DemoDeps {
  inject: (o: { method: string; url: string; headers: Record<string, string>; payload?: string }) => Promise<Reply>;
  redis: { set(key: string, value: string): Promise<unknown> };
  signingKey: KeyObject;
  now?: () => Date;
}
const FRESH_DAYS = 7;
const DAY = 86_400_000;
const PREFIX = "demo-";
/** The last thing made. Where it was sent, the agency is complete. */
const LAST_QUOTE = "Annual sales conference";

const ENQUIRIES: [name: string, phone: string, type: string, inDays: number, guests: number, message: string][] = [
  [
    "Farhana Akter",
    "01700000101",
    "wedding",
    60,
    350,
    "Outdoor holud and reception in Dhaka; we need decor and catering.",
  ],
  ["Tanvir Hasan", "01700000102", "corporate", 35, 120, "Annual sales conference at a hotel in Gulshan."],
  ["Nusrat Jahan", "01700000103", "holud", 80, 200, "Yellow and green theme, rooftop venue."],
  ["Rafiq Chowdhury", "01700000104", "wedding", 45, 250, "Wedding reception for my daughter, stage and dinner."],
  ["Sadia Islam", "01700000105", "wedding", 120, 500, "Two-day wedding in Chattogram, guests from abroad."],
  ["Imran Kabir", "01700000106", "corporate", 50, 80, "Product launch with a small stage."],
  ["Mehjabin Rahman", "01700000107", "other", 25, 40, "Book launch with a small reception."],
];
const STAGES: Record<string, [stage: string, lostReason?: string][]> = {
  "Nusrat Jahan": [["contacted"], ["qualified"]],
  "Sadia Islam": [["contacted"]],
  "Imran Kabir": [["contacted"], ["lost", "Chose a cheaper agency"]],
};
/** Name, category, unit, cost and price in poisha, vendor. */
const ITEMS: [string, string, string, number, number, string][] = [
  ["Kacchi biryani dinner", "Catering", "per_guest", 90_000, 125_000, "Star Kabab & Caterers"],
  ["Welcome drinks", "Catering", "per_guest", 8_000, 15_000, "Star Kabab & Caterers"],
  ["Stage and backdrop décor", "Décor", "each", 5_500_000, 7_500_000, "Bloom Décor"],
  ["Flower entrance arch", "Décor", "each", 1_200_000, 1_800_000, "Bloom Décor"],
  ["Photographer", "Photo and video", "per_hour", 200_000, 350_000, "Lens Story"],
  ["Cinematic video", "Photo and video", "each", 4_000_000, 6_000_000, "Lens Story"],
  ["Guest bus (40 seats)", "Transport", "per_day", 1_000_000, 1_400_000, "Green Line Rentals"],
  ["Sound and lights", "Production", "per_day", 2_500_000, 3_500_000, "Green Line Rentals"],
];
const VENDORS: [string, string, string][] = [
  ["Star Kabab & Caterers", "catering", "01700000201"],
  ["Bloom Décor", "decor", "01700000202"],
  ["Lens Story", "photo", "01700000203"],
  ["Green Line Rentals", "transport", "01700000204"],
];

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Makes sure visitors have a complete agency less than a week old. Returns its id. */
export async function refreshDemo(deps: DemoDeps): Promise<string> {
  const now = deps.now ?? (() => new Date());
  let tenantId: string | undefined;
  // Our own token for the seeding: unlike a visitor's, it belongs to no session and may write.
  const token = () =>
    signAccessToken({ userId: DEMO_USER_ID, ...(tenantId ? { tenantId } : {}), role: "owner" }, deps.signingKey);
  const call = async <T = Record<string, never>>(path: string, body?: unknown, method?: string): Promise<T> => {
    const r = await deps.inject({
      method: method ?? (body === undefined ? "GET" : "POST"),
      url: `/v1${path}`,
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(path.startsWith("/public/") ? {} : { authorization: `Bearer ${token()}` }),
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
    if (r.statusCode >= 300)
      throw new Error(`demo: ${method ?? ""} ${path} answered ${r.statusCode}: ${r.body.slice(0, 300)}`);
    return (r.body ? JSON.parse(r.body) : undefined) as T;
  };
  const day = (offset: number) => new Date(now().getTime() + 6 * 3_600_000 + offset * DAY).toISOString().slice(0, 10);

  const age = (slug: string) => (now().getTime() - Date.parse(slug.slice(PREFIX.length, PREFIX.length + 10))) / DAY;
  // Asking for the demo makes its one account, if it isn't there yet; the answer itself doesn't matter here.
  await deps.inject({ method: "POST", url: "/v1/auth/demo", headers: {} });
  const { memberships } = await call<{ memberships: { tenantId: string }[] }>("/auth/me");
  for (const m of memberships.reverse()) {
    tenantId = m.tenantId;
    const { slug } = await call<{ slug: string }>("/tenant");
    if (!(age(slug) < FRESH_DAYS)) break; // newest first, so the rest are older
    const { quotes } = await call<{ quotes: { title: string; status: string }[] }>("/quotes");
    if (quotes.some((q) => q.title === LAST_QUOTE && q.status !== "draft")) {
      await deps.redis.set(DEMO_AGENCY_KEY, tenantId);
      return tenantId;
    }
  }
  tenantId = undefined;

  tenantId = (
    await call<{ id: string }>("/tenant", {
      name: "Nodi Events",
      slug: `${PREFIX}${day(0)}-${randomBytes(3).toString("hex")}`,
      country: "BD",
      currency: "BDT",
      contactEmail: DEMO_EMAIL,
    })
  ).id;

  // Other services hear about a new agency a moment later; its enquiry form is the sign that they have.
  for (let i = 0; ; i++) {
    const form = await call(`/public/forms/${tenantId}/enquiry`).then(
      () => true,
      (e: Error) => {
        if (i >= 120) throw e;
        return false;
      },
    );
    if (form) break;
    await pause(500);
  }
  for (const [name, phone, eventType, inDays, guests, message] of ENQUIRIES)
    await call(`/public/forms/${tenantId}/enquiry/submissions`, {
      answers: { name, phone, eventType, eventDate: day(inDays), guests: String(guests), message, email: "" },
      consent: true,
      lang: "en",
      utm: { source: eventType === "corporate" ? "linkedin" : "facebook" },
    });
  const { leads } = await call<{ leads: { id: string; name: string; phone: string }[] }>("/leads");
  for (const lead of leads)
    for (const [stage, lostReason] of STAGES[lead.name] ?? [])
      await call(`/leads/${lead.id}/stage`, { stage, ...(lostReason ? { lostReason } : {}) }, "PATCH");

  const itemIds: Record<string, string> = {};
  for (const [name, category, unit, costMinor, priceMinor, vendorName] of ITEMS)
    itemIds[name] = (
      await call<{ id: string }>("/catalog/items", {
        name,
        category,
        unit,
        costMinor,
        priceMinor,
        vendorName,
        currency: "BDT",
      })
    ).id;
  await call("/catalog/packages", {
    name: "Wedding essentials",
    category: "Packages",
    currency: "BDT",
    parts: ["Kacchi biryani dinner", "Welcome drinks", "Stage and backdrop décor", "Photographer"].map((n) => ({
      itemId: itemIds[n],
      qtyMilli: n === "Photographer" ? 6000 : 1000,
    })),
  });
  const vendorIds: Record<string, string> = {};
  for (const [name, category, phone] of VENDORS)
    vendorIds[name] = (await call<{ id: string }>("/vendors", { name, category, phone })).id;

  const quote = async (who: string, title: string, inDays: number, guests: number, wanted: [string, number][]) => {
    const lead = leads.find((l) => l.name === who);
    const q = await call<{ id: string }>("/quotes", {
      clientName: who,
      clientPhone: lead?.phone ?? null,
      title,
      eventDate: day(inDays),
      guests,
      leadId: lead?.id ?? null,
      lines: wanted.map(([name, qty]) => {
        const item = ITEMS.find((i) => i[0] === name)!;
        return {
          name,
          unit: item[2],
          qtyMilli: qty * 1000,
          unitCostMinor: item[3],
          unitPriceMinor: item[4],
          catalogItemId: itemIds[name],
        };
      }),
    });
    return { id: q.id, send: () => call<{ link: string }>(`/quotes/${q.id}/send`, { via: "link" }) };
  };

  const wedding = await quote("Rafiq Chowdhury", "Wedding reception", 45, 250, [
    ["Kacchi biryani dinner", 1],
    ["Stage and backdrop décor", 1],
    ["Photographer", 6],
  ]);
  const share = (await wedding.send()).link.split("/q/")[1]!;
  await call(`/public/quotes/${share}/accept`, { name: "Rafiq Chowdhury", agree: true });

  // Accepting makes the event and three invoices in other services, a moment later.
  type Invoice = { id: string; number: string; dueDate: string; balanceMinor: number };
  let eventId: string | undefined;
  let invoices: Invoice[] = [];
  for (let i = 0; i < 120 && !(eventId && invoices.length === 3); i++) {
    await pause(500);
    const { events } = await call<{ events: { id: string; quoteId: string | null }[] }>("/events");
    eventId = events.find((e) => e.quoteId === wedding.id)?.id;
    invoices = (await call<{ invoices: Invoice[] }>(`/invoices?quoteId=${wedding.id}`)).invoices;
  }
  if (!eventId || invoices.length !== 3) throw new Error("demo: the accepted quote made no event and invoices");
  const [deposit, second] = [...invoices].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  await call(`/invoices/${deposit!.id}/payments`, {
    amountMinor: deposit!.balanceMinor,
    method: "bkash",
    paidOn: day(0),
    reference: "8N7A2KQ1",
  });
  await call(`/invoices/${second!.id}/send`, {});
  await call("/public/invoices/claims", {
    quote: wedding.id,
    number: second!.number,
    method: "bkash",
    reference: "9QW3LM7X",
    amountMinor: 5_000_000,
    paidOn: day(0),
  });
  await call(`/events/${eventId}/template`, { template: "wedding" });
  for (const [vendor, service, amountMinor, confirmed] of [
    ["Star Kabab & Caterers", "Dinner for 250", 22_500_000, true],
    ["Bloom Décor", "Stage and backdrop", 5_500_000, true],
    ["Lens Story", "Photographer, 6 hours", 1_200_000, false],
  ] as const) {
    const b = await call<{ id: string }>(`/events/${eventId}/bookings`, {
      vendorId: vendorIds[vendor],
      service,
      amountMinor,
    });
    if (confirmed) await call(`/bookings/${b.id}`, { status: "confirmed" }, "PUT");
  }
  for (const [description, paidTo, amountMinor, method] of [
    ["Catering advance", "Star Kabab & Caterers", 8_000_000, "bank"],
    ["Décor advance", "Bloom Décor", 2_000_000, "bkash"],
  ] as const)
    await call("/expenses", { eventId, description, paidTo, amountMinor, currency: "BDT", method, paidOn: day(0) });
  const { tasks } = await call<{ tasks: { id: string }[] }>(`/events/${eventId}/tasks`);
  for (const t of tasks.slice(0, 3)) await call(`/events/${eventId}/tasks/${t.id}`, { done: true }, "PUT");

  const conference = await quote("Tanvir Hasan", LAST_QUOTE, 35, 120, [
    ["Welcome drinks", 1],
    ["Sound and lights", 1],
    ["Guest bus (40 seats)", 2],
  ]);
  await conference.send();

  await deps.redis.set(DEMO_AGENCY_KEY, tenantId);
  return tenantId;
}
