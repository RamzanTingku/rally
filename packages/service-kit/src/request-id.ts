import type { IncomingMessage } from "node:http";
import { ulid } from "ulid";

const SAFE_ID = /^[A-Za-z0-9_.:-]{8,128}$/;

/** Uses a well-formed incoming X-Request-Id (from a proxy or client), otherwise makes `req_<ULID>`. */
export function genRequestId(req: IncomingMessage): string {
  const incoming = req.headers["x-request-id"];
  if (typeof incoming === "string" && SAFE_ID.test(incoming)) return incoming;
  return `req_${ulid()}`;
}
