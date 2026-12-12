/**
 * Field names whose values never reach a log line, at any depth (TDD §23.3). `redactDeep` censors them
 * in every logged object; REDACT_PATHS covers the request and response headers.
 */
export const SENSITIVE_KEYS = [
  "password",
  "token",
  "accessToken",
  "refreshToken",
  "secret",
  "apiKey",
  "otp",
  "otpCode",
  "cardNumber",
  "cvc",
  "cvv",
  "iban",
  "accountNumber",
  "routingNumber",
  "phone",
  "email",
  "lat",
  "lng",
  "coordinates",
  "answers",
  "rawBody",
  "payload",
] as const;

export const REDACT_CENSOR = "[redacted]";

export const REDACT_PATHS: string[] = [
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-api-key"]',
  'req.headers["x-rally-context"]',
  'req.headers["idempotency-key"]',
  'res.headers["set-cookie"]',
];

const SENSITIVE = new Set<string>(SENSITIVE_KEYS.map((k) => k.toLowerCase()));
const MAX_DEPTH = 8;
/** Identifiers and hashes: left as they are, even when they happen to contain a run of digits. */
const ID_KEY = /(^id$|Id$|_id$|Hash$)/;

/**
 * A copy of `value` with every sensitive field censored, however deeply nested, and long strings in
 * other fields scrubbed of emails and long numbers. Deeper than MAX_DEPTH levels, objects are dropped.
 */
export function redactDeep(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return scrubText(value);
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Error) return value; // the err serializer handles errors
  if (depth >= MAX_DEPTH) return "[too deep]";
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE.has(k.toLowerCase())) out[k] = REDACT_CENSOR;
    else if (typeof v === "string" && ID_KEY.test(k)) out[k] = v;
    else out[k] = redactDeep(v, depth + 1);
  }
  return out;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** Card numbers, phone numbers and other long digit runs, with optional spaces, dashes or a leading +. */
const LONG_NUMBER = /\+?\d(?:[ -]?\d){8,}/g;

/**
 * Masks emails and long numbers (phones, cards, accounts) inside free text: log messages and error
 * messages, which redact paths can't reach.
 */
export function scrubText(text: string): string {
  return text.replace(EMAIL, "[email]").replace(LONG_NUMBER, "[number]");
}
