/**
 * pino redaction paths shared by the API and worker (TDD §23.3).
 * Headers and bodies that may carry secrets or personal data are censored before a log line is written.
 */
export const REDACT_PATHS: string[] = [
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-api-key"]',
  'req.headers["idempotency-key"]',
  'res.headers["set-cookie"]',
  "*.password",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.secret",
  "*.apiKey",
  "*.otp",
  "*.cardNumber",
  "*.cvc",
  "*.iban",
  "*.accountNumber",
  "*.phone",
  "*.email",
  "password",
  "token",
  "secret",
  "apiKey",
];

export const REDACT_CENSOR = "[redacted]";
