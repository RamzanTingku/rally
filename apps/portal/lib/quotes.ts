/** A quote as the client sees it by its private link (FR-4.5, FR-4.6): prices, never cost or margin. */
export interface ClientQuote {
  tenantId: string;
  number: number;
  title: string;
  clientName: string;
  eventDate: string | null;
  guests: number;
  currency: string;
  validUntil: string;
  status: "draft" | "sent" | "accepted" | "declined" | "expired" | "revised";
  expired: boolean;
  quoteId: string | null;
  revision: number;
  canRespond: boolean;
  acceptedName: string | null;
  acceptedAt: string | null;
  notes: string | null;
  terms: string | null;
  lines: {
    section: string | null;
    name: string;
    description: string | null;
    unit: "each" | "per_guest" | "per_day" | "per_hour";
    qtyMilli: number;
    unitPriceMinor: number;
    amountMinor: number;
    change: "new" | "changed" | null;
  }[];
  subtotalMinor: number;
  discountMinor: number;
  vatBp: number;
  vatMinor: number;
  totalMinor: number;
}

/** The quote, or null for a link that doesn't work. Opening it counts as an open for the agency. */
export async function loadQuote(token: string): Promise<ClientQuote | null> {
  const base = process.env.RALLY_API_URL?.replace(/\/+$/, "");
  if (!base || !/^[\w-]{20,64}$/.test(token)) return null;
  const res = await fetch(`${base}/v1/public/quotes/${token}`, { cache: "no-store" });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`Quote lookup failed with ${res.status}`);
  return (await res.json()) as ClientQuote;
}

export type RespondResult = "ok" | "expired" | "locked" | "invalid" | "failed";

/** Accepts the quote, or asks for changes, from the portal's server (FR-4.6). */
export async function respondToQuote(
  token: string,
  body: { accept: { name: string } } | { changes: { comment: string } },
  clientIp?: string,
): Promise<RespondResult> {
  const base = process.env.RALLY_API_URL?.replace(/\/+$/, "");
  if (!base || !/^[\w-]{20,64}$/.test(token)) return "failed";
  const [path, payload] =
    "accept" in body ? ["accept", { name: body.accept.name, agree: true }] : ["changes", body.changes];
  const res = await fetch(`${base}/v1/public/quotes/${token}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(clientIp ? { "x-forwarded-for": clientIp } : {}) },
    body: JSON.stringify(payload),
  });
  if (res.ok) return "ok";
  if (res.status === 400) return "invalid";
  if (res.status === 409) {
    const p = (await res.json().catch(() => ({}))) as { detail?: string };
    return /date/.test(p.detail ?? "") ? "expired" : "locked";
  }
  return "failed";
}

export interface ClientInvoice {
  number: string;
  title: string;
  dueDate: string;
  status: "sent" | "partially_paid" | "paid";
  overdue: boolean;
  currency: string;
  totalMinor: number;
  paidMinor: number;
  balanceMinor: number;
}

/** Tells the agency about a payment made by bKash, Nagad, bank or cash (FR-10.4). The agency verifies it. */
export async function reportPayment(body: {
  quote: string;
  number: string;
  method: string;
  reference: string;
  amountMinor: number;
  paidOn: string;
}): Promise<"ok" | "invalid" | "failed"> {
  const base = process.env.RALLY_API_URL?.replace(/\/+$/, "");
  if (!base) return "failed";
  const res = await fetch(`${base}/v1/public/invoices/claims`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.ok) return "ok";
  return res.status === 400 || res.status === 404 ? "invalid" : "failed";
}

/** The accepted quote's issued invoices (FR-5.3). Empty when there are none yet or the API is away. */
export async function loadInvoices(quoteId: string): Promise<ClientInvoice[]> {
  const base = process.env.RALLY_API_URL?.replace(/\/+$/, "");
  if (!base) return [];
  const res = await fetch(`${base}/v1/public/invoices?quote=${encodeURIComponent(quoteId)}`, { cache: "no-store" });
  if (!res.ok) return [];
  return ((await res.json()) as { invoices: ClientInvoice[] }).invoices;
}

export interface ClientDocument {
  id: string;
  name: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

/** Documents the agency shared with the client on this booking's event (FR-6.5). Empty when none or offline. */
export async function loadDocuments(quoteId: string): Promise<ClientDocument[]> {
  const base = process.env.RALLY_API_URL?.replace(/\/+$/, "");
  if (!base) return [];
  const res = await fetch(`${base}/v1/public/documents?quote=${encodeURIComponent(quoteId)}`, { cache: "no-store" });
  if (!res.ok) return [];
  return ((await res.json()) as { documents: ClientDocument[] }).documents;
}

export interface ClientAgendaItem {
  title: string;
  day: string;
  startMin: number;
  endMin: number;
  place: string | null;
}

/** The event's plan for the client (FR-5.5). Empty when there is none yet or the API is away. */
export async function loadAgenda(quoteId: string): Promise<ClientAgendaItem[]> {
  const base = process.env.RALLY_API_URL?.replace(/\/+$/, "");
  if (!base) return [];
  const res = await fetch(`${base}/v1/public/agenda?quote=${encodeURIComponent(quoteId)}`, { cache: "no-store" });
  if (!res.ok) return [];
  return ((await res.json()) as { items: ClientAgendaItem[] }).items;
}

/** A short-lived download link for one shared document, or null if it isn't shared with this booking. */
export async function documentLink(quoteId: string, docId: string): Promise<string | null> {
  const base = process.env.RALLY_API_URL?.replace(/\/+$/, "");
  if (!base) return null;
  const res = await fetch(
    `${base}/v1/public/documents/${encodeURIComponent(docId)}/download?quote=${encodeURIComponent(quoteId)}`,
    { cache: "no-store" },
  );
  if (!res.ok) return null;
  return ((await res.json()) as { url: string }).url;
}

/** Whether the agency takes online payment (SSLCommerz is set up on the API). */
export async function onlinePaymentAvailable(): Promise<boolean> {
  const base = process.env.RALLY_API_URL?.replace(/\/+$/, "");
  if (!base) return false;
  const res = await fetch(`${base}/v1/public/payments/online`, { cache: "no-store" }).catch(() => null);
  return Boolean(res?.ok && ((await res.json()) as { available: boolean }).available);
}

/** Starts an online payment of an invoice's balance; the payment page's address, or null. */
export async function startOnlinePayment(quote: string, number: string): Promise<string | null> {
  const base = process.env.RALLY_API_URL?.replace(/\/+$/, "");
  if (!base) return null;
  const res = await fetch(`${base}/v1/public/invoices/pay`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ quote, number }),
  }).catch(() => null);
  if (!res?.ok) return null;
  return ((await res.json()) as { url: string }).url;
}
