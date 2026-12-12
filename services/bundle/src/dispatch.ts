import type { FastifyInstance } from "fastify";

/** The gateway reaches bundled services at http://<name>.bundle; nothing goes over the network. */
export const bundleUrl = (name: string) => `http://${name}.bundle`;

/**
 * A fetch that hands each request to the right service's Fastify app in this process (app.inject),
 * so the gateway's code path is the same as with separate services: same headers, same context token.
 */
export function inProcessFetch(apps: Record<string, FastifyInstance>): typeof fetch {
  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    const name = url.hostname.replace(/\.bundle$/, "");
    const app = apps[name];
    if (!app) throw new TypeError(`fetch failed: no bundled service called ${name}`);

    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => (headers[k] = v));
    const body = init.body instanceof Uint8Array ? Buffer.from(init.body) : (init.body as string | undefined);
    const res = await app.inject({
      method: (init.method ?? "GET") as "GET",
      url: url.pathname + url.search,
      headers,
      ...(body !== undefined ? { payload: body } : {}),
    });

    const out = new Headers();
    for (const [k, v] of Object.entries(res.headers)) {
      if (v === undefined) continue;
      for (const one of Array.isArray(v) ? v : [String(v)]) out.append(k, one);
    }
    const noBody = res.statusCode === 204 || res.statusCode === 304 || init.method === "HEAD";
    return new Response(noBody ? null : new Uint8Array(res.rawPayload), { status: res.statusCode, headers: out });
  }) as typeof fetch;
}
