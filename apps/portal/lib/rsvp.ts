/** A guest's invitation as the events service serves it (GET /v1/public/rsvp/{token}, FR-6.6). */
export interface Invitation {
  tenantId: string;
  guestName: string;
  eventName: string;
  startDate: string | null;
  venue: string | null;
  rsvp: "pending" | "yes" | "no" | "maybe";
  plusOnes: number;
  notes: string | null;
}

const api = () => process.env.RALLY_API_URL?.replace(/\/+$/, "");
const valid = (token: string) => /^[\w-]{20,64}$/.test(token);

export async function loadInvitation(token: string): Promise<Invitation | null> {
  const base = api();
  if (!base || !valid(token)) return null;
  const res = await fetch(`${base}/v1/public/rsvp/${token}`, { cache: "no-store" });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`RSVP lookup failed with ${res.status}`);
  return (await res.json()) as Invitation;
}

/** Sends the guest's answer from the portal's server. */
export async function sendRsvp(
  token: string,
  body: { rsvp: "yes" | "no" | "maybe"; plusOnes: number; notes: string | null },
): Promise<boolean> {
  const base = api();
  if (!base || !valid(token)) return false;
  const res = await fetch(`${base}/v1/public/rsvp/${token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.ok;
}
