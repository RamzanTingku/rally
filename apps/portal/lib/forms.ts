/** A public form as the leads service serves it (GET /v1/public/forms/{tenant}/{form}). */
export interface PublicForm {
  id: string;
  title: string;
  consentText: { en: string; bn: string };
  fields: {
    key: string;
    type: "text" | "tel" | "email" | "date" | "number" | "select" | "textarea";
    label: { en: string; bn: string };
    required: boolean;
    options?: { value: string; label: { en: string; bn: string } }[];
  }[];
  /** The language the form opens in for visitors who haven't picked one (FR-3.2). */
  language?: "en" | "bn";
  /** Whether it takes entries now; a closed, full or not-yet-open form explains why instead. */
  state?: "open" | "not-yet" | "closed" | "full";
  opensAt?: string | null;
  closesAt?: string | null;
}

export type SubmitResult =
  | { status: "idle" }
  | { status: "sent" }
  | { status: "error"; message: string; fields: Record<string, string>; values?: Record<string, string> };

const api = () => process.env.RALLY_API_URL?.replace(/\/+$/, "");

/** The form, null when the agency has no such form, or "offline" without an API (seeded development). */
export async function loadForm(tenantId: string, slug: string): Promise<PublicForm | null | "offline"> {
  const base = api();
  if (!base) return "offline";
  const res = await fetch(`${base}/v1/public/forms/${tenantId}/${encodeURIComponent(slug)}`, { cache: "no-store" });
  if (res.status === 404 || res.status === 409) return null;
  if (!res.ok) throw new Error(`Form lookup failed with ${res.status}`);
  return (await res.json()) as PublicForm;
}

/** Sends a submission on to the API from the server, so the page needs no cross-site calls. */
export async function sendSubmission(
  tenantId: string,
  slug: string,
  body: {
    answers: Record<string, string>;
    consent: boolean;
    website?: string;
    utm?: Record<string, string>;
    lang: "en" | "bn";
  },
  clientIp?: string,
): Promise<SubmitResult> {
  const base = api();
  if (!base) return { status: "error", message: "Forms are offline in this environment.", fields: {} };
  const res = await fetch(`${base}/v1/public/forms/${tenantId}/${encodeURIComponent(slug)}/submissions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(clientIp ? { "x-forwarded-for": clientIp } : {}) },
    body: JSON.stringify(body),
  });
  if (res.ok) return { status: "sent" };
  const p = (await res.json().catch(() => ({}))) as {
    title?: string;
    detail?: string;
    errors?: { path: string; message: string }[];
  };
  const fields = Object.fromEntries(
    (p.errors ?? []).map((e) => [e.path.replace(/^(body\.)?(answers\.)?/, ""), e.message]),
  );
  return { status: "error", message: p.detail ?? p.title ?? "Something went wrong", fields };
}

/** Nobody reads and fills a form in under this long; bots post at once (FR-3.6). */
export const MIN_FILL_MS = 2500;

/**
 * The time trap: true when the form came back sooner after the page was made than a person could manage.
 * A missing or odd value isn't held against anyone (an old tab, a page from before this check).
 */
export function sentByBot(started: FormDataEntryValue | null, now = Date.now()): boolean {
  const t = Number(started);
  if (!started || !Number.isFinite(t) || t > now) return false;
  return now - t < MIN_FILL_MS;
}
