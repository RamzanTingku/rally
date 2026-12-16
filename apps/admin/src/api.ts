/** Calls the Rally API through the gateway. In development Vite proxies /v1 to it. */
export interface Problem {
  status: number;
  title: string;
  detail?: string;
  errors?: { path: string; message: string }[];
}

export class ApiError extends Error {
  constructor(readonly problem: Problem) {
    super(problem.detail ?? problem.title);
  }
}

/** No answer at all, or 502 to 504 from the host in front: the free server is asleep or still starting. */
export const isWaking = (e: unknown) =>
  !(e instanceof ApiError) || (e.problem.status >= 502 && e.problem.status <= 504);

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? "";

/** How many calls have waited longer than SLOW_MS; the shell shows a wake-up note while any do (BRD R6). */
export const SLOW_MS = 4_000;
let slow = 0;
const slowChanged = () => window.dispatchEvent(new CustomEvent("rally:slow", { detail: slow }));

export async function api<T>(path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    slow += 1;
    slowChanged();
  }, SLOW_MS);
  try {
    return await request<T>(path, opts);
  } finally {
    clearTimeout(timer);
    if (late) {
      slow -= 1;
      slowChanged();
    }
  }
}

async function request<T>(path: string, opts: { method?: string; body?: unknown; token?: string }): Promise<T> {
  const res = await fetch(`${BASE}/v1${path}`, {
    method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
    credentials: "include",
    headers: {
      "x-rally-client": "web",
      ...(opts.body === undefined ? {} : { "content-type": "application/json" }),
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
    },
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({ status: res.status, title: res.statusText }))) as T & Problem;
  if (!res.ok) {
    // A plan limit (FR-1.2) also shows the shell's upgrade note, whatever screen asked.
    if (res.status === 402)
      window.dispatchEvent(new CustomEvent("rally:plan-limit", { detail: data.detail ?? data.title }));
    // The owner changed this person's roles, or the agency went read-only (FR-2.10): get a fresh token.
    if (res.status === 401 && res.headers.get("x-rally-access-changed"))
      window.dispatchEvent(new CustomEvent("rally:access-changed"));
    throw new ApiError(data);
  }
  return data;
}

export interface Tokens {
  accessToken: string;
  expiresIn: number;
}
export interface Me {
  id: string;
  email: string;
  name: string;
  language?: string;
  demo?: boolean;
  memberships: { tenantId: string; role: string }[];
}
export interface Agency {
  id: string;
  slug: string;
  name: string;
  country: string;
  currency: string;
  plan: string;
  status: string;
  trialEndsAt: string | null;
}

/** Reads the agency an access token acts in. Only for display; the gateway checks the signature. */
export function tokenTenant(accessToken: string): string | undefined {
  try {
    const part = accessToken.split(".")[1] ?? "";
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as { tid?: string; tenantId?: string };
    return json.tid ?? json.tenantId;
  } catch {
    return undefined;
  }
}

let inFlight: Promise<Tokens> | null = null;

/**
 * Swaps the refresh cookie for a new access token. Each refresh token works once and reuse signs the
 * session out, so refreshes must never overlap: calls in this tab share one request, and tabs take
 * turns through a Web Lock (the next tab then sends the cookie the previous one received).
 */
export function refreshTokens(): Promise<Tokens> {
  inFlight ??= (async () => {
    const run = () => api<Tokens>("/auth/refresh", { body: {} });
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    return locks ? locks.request("rally-refresh", run) : run();
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Downloads a file the API makes (a CSV export) and saves it in the browser. */
export async function download(path: string, token: string, filename: string): Promise<void> {
  const res = await fetch(`${BASE}/v1${path}`, {
    credentials: "include",
    headers: { "x-rally-client": "web", authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new ApiError({ status: res.status, title: res.statusText || "Download failed" });
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
