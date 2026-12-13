/** A quote as the client sees it by its private link (FR-4.5, FR-4.6): prices, never cost or margin. */
export interface ClientQuote {
  number: number;
  title: string;
  clientName: string;
  eventDate: string | null;
  guests: number;
  currency: string;
  validUntil: string;
  status: "draft" | "sent" | "accepted" | "declined" | "expired";
  expired: boolean;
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
