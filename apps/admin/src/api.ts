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

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? "";

export async function api<T>(path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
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
  if (!res.ok) throw new ApiError(data);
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
