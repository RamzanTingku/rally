import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError, CONTEXT_HEADER } from "@rally/service-kit";

/** Hop-by-hop headers (RFC 9110 §7.6.1) and ones the gateway sets itself. */
const DROP_REQUEST = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
  // The service learns who the caller is only from the context token.
  "authorization",
  CONTEXT_HEADER,
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
]);
const DROP_RESPONSE = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "trailer",
  "upgrade",
  "content-length",
  // fetch has already decoded the body.
  "content-encoding",
]);

export interface ForwardOptions {
  baseUrl: string;
  service: string;
  contextToken: string;
  timeoutMs: number;
  fetch?: typeof fetch;
}

/** Sends the request on to its service and copies the answer back. */
export async function forward(req: FastifyRequest, reply: FastifyReply, opts: ForwardOptions): Promise<FastifyReply> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined || DROP_REQUEST.has(name)) continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  headers.set(CONTEXT_HEADER, opts.contextToken);
  headers.set("x-request-id", req.id);
  headers.set("x-forwarded-for", req.ip);
  headers.set("x-forwarded-proto", req.protocol);
  headers.set("x-forwarded-host", req.host);

  const hasBody = req.method !== "GET" && req.method !== "HEAD" && Buffer.isBuffer(req.body);
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(opts.baseUrl + req.url, {
      method: req.method,
      headers,
      ...(hasBody ? { body: new Uint8Array(req.body as Buffer) } : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
  } catch (e) {
    const timedOut = e instanceof Error && e.name === "TimeoutError";
    req.log.warn({ err: e, service: opts.service }, "service did not answer");
    throw new AppError(
      "provider-error",
      timedOut ? `The ${opts.service} service took too long to answer` : `The ${opts.service} service is not reachable`,
      { status: timedOut ? 504 : 502 },
    );
  }

  reply.status(res.status);
  res.headers.forEach((value, name) => {
    if (!DROP_RESPONSE.has(name) && name !== "set-cookie" && name !== "x-request-id") reply.header(name, value);
  });
  const cookies = res.headers.getSetCookie();
  if (cookies.length) reply.header("set-cookie", cookies);
  return reply.send(Buffer.from(await res.arrayBuffer()));
}
