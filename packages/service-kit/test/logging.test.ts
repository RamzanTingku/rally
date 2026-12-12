import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  CONTEXT_HEADER,
  buildServer,
  contactHash,
  createLogger,
  generateContextKeys,
  loadConfig,
  sampledWarn,
  signContext,
  traceFields,
} from "../src/index.js";

// TEST-PLAN §9.6: requests, webhook payloads, errors and job data full of fake secrets and personal data
// are logged; the captured output must contain none of them.
const SECRETS = {
  password: "hunter2-Pa55word!",
  token: "tok_live_9f8e7d6c5b4a3f2e1d0c",
  bearer: "Bearer eyJhbGciOiJFZERTQSJ9.fake.sig",
  cookie: "rally_session=sess_abc123secretcookie",
  card: "4242 4242 4242 4242",
  phone: "+8801712345678",
  email: "dana.customer@example.com",
  otp: "482913",
  lat: 23.810331,
  answers: "my home address is 12 Lake Road",
  webhook: "whsec_plantedwebhooksecret",
};
const SALT = "test-salt";
const TRACE = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

function capture() {
  const lines: Record<string, unknown>[] = [];
  let raw = "";
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      raw += chunk.toString();
      for (const l of chunk.toString().split("\n")) if (l.trim()) lines.push(JSON.parse(l) as Record<string, unknown>);
      cb();
    },
  });
  return { stream, lines, raw: () => raw };
}

async function app() {
  const out = capture();
  const config = loadConfig(
    { NODE_ENV: "test", LOG_LEVEL: "debug", REDIS_URL: "redis://localhost:6379" },
    { service: "rally-sales" },
  );
  const logger = createLogger(config, out.stream);
  const keys = generateContextKeys();
  const server = await buildServer({
    config,
    logger,
    healthChecks: [{ name: "redis", run: async () => {} }],
    context: { publicKey: keys.publicKey, service: "sales" },
    routes: async (v1) => {
      v1.post("/quotes", async (req) => {
        const body = req.body as Record<string, unknown>;
        req.log.info({ body }, "quote received");
        req.log.info({ customer: { contactHash: contactHash(SECRETS.email, SALT) } }, "customer matched");
        req.log.warn(`could not reach ${SECRETS.email} at ${SECRETS.phone}, card ${SECRETS.card}`);
        return { ok: true };
      });
      v1.post("/webhooks/stripe", async (req) => {
        req.log.info(
          { webhook: { type: "payment_intent.succeeded", payload: req.body, secret: SECRETS.webhook } },
          "webhook",
        );
        throw new Error(`signature check failed for ${SECRETS.email} with ${SECRETS.card}`);
      });
    },
  });
  await server.ready();
  const ctx = (extra = {}) => ({
    [CONTEXT_HEADER]: signContext(
      { requestId: "req_1", tenantId: "t_alpha", userId: "u_dana", permissions: [], ...extra },
      keys.privateKey,
      "sales",
    ),
  });
  return { server, out, logger, ctx };
}

describe("logging standard", () => {
  it("never writes secrets or personal data", async () => {
    const { server, out, logger, ctx } = await app();
    await server.inject({
      method: "POST",
      url: `/v1/quotes?token=${SECRETS.token}`,
      headers: { ...ctx(), authorization: SECRETS.bearer, cookie: SECRETS.cookie, traceparent: TRACE },
      payload: {
        title: "Wedding",
        password: SECRETS.password,
        customer: { email: SECRETS.email, phone: SECRETS.phone, location: { lat: SECRETS.lat } },
        payment: { cardNumber: SECRETS.card, otp: SECRETS.otp },
        answers: SECRETS.answers,
      },
    });
    await server.inject({
      method: "POST",
      url: "/v1/webhooks/stripe",
      headers: ctx(),
      payload: { secret: SECRETS.webhook, email: SECRETS.email },
    });
    // Job data logged by a worker.
    logger
      .child({ queue: "reminders", jobId: "j1" })
      .info({ data: { to: { phone: SECRETS.phone, email: SECRETS.email }, token: SECRETS.token } }, "job started");
    await server.close();

    const raw = out.raw();
    for (const [name, value] of Object.entries(SECRETS)) {
      expect(raw, `${name} leaked`).not.toContain(String(value));
    }
    expect(raw).not.toContain("4242424242424242");
    expect(raw).not.toContain("sess_abc123");
    // Contacts appear only as a hash.
    expect(raw).toContain(contactHash(SECRETS.email, SALT));
    // Non-secret context survives.
    expect(raw).toContain("Wedding");
  });

  it("writes one line per request with request, trace and agency fields, and skips health checks", async () => {
    const { server, out, ctx } = await app();
    await server.inject({ method: "GET", url: "/health" });
    await server.inject({ method: "GET", url: "/ready" });
    await server.inject({
      method: "POST",
      url: "/v1/quotes",
      headers: { ...ctx(), traceparent: TRACE },
      payload: { title: "x" },
    });
    await server.close();

    const done = out.lines.filter((l) => l.msg === "request completed");
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({
      service: "rally-sales",
      route: "/v1/quotes",
      method: "POST",
      statusCode: 200,
      tenantId: "t_alpha",
      userId: "u_dana",
      trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
      span_id: "00f067aa0ba902b7",
    });
    expect(typeof done[0]!.requestId).toBe("string");
    expect(typeof done[0]!.durationMs).toBe("number");
    expect(out.lines.some((l) => String(l.route ?? "").startsWith("/health") || l.url === "/health")).toBe(false);
    // Lines written by the handler carry the same fields.
    expect(out.lines.find((l) => l.msg === "quote received")).toMatchObject({
      tenantId: "t_alpha",
      trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
    });
  });

  it("takes the trace from the gateway's context token when the call has no traceparent header", async () => {
    const { server, out, ctx } = await app();
    await server.inject({ method: "POST", url: "/v1/quotes", headers: ctx({ traceparent: TRACE }), payload: {} });
    await server.close();
    expect(out.lines.find((l) => l.msg === "request completed")).toMatchObject({
      trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
    });
  });

  it("keeps identifiers and hashes that contain long digit runs", () => {
    const out = capture();
    const config = loadConfig({ NODE_ENV: "test", REDIS_URL: "redis://localhost:6379" }, { service: "rally-money" });
    createLogger(config, out.stream).info(
      { bookingId: "bk_123456789012", contactHash: "1234567890abcdef", note: "call 01712345678" },
      "x",
    );
    expect(out.lines[0]).toMatchObject({
      bookingId: "bk_123456789012",
      contactHash: "1234567890abcdef",
      note: "call [number]",
    });
  });

  it("starts a trace for an outside request that has none", async () => {
    const { server, out } = await app();
    await server.inject({ method: "GET", url: "/v1/nothing-here" });
    await server.close();
    const line = out.lines.find((l) => l.msg === "request completed");
    expect(line?.trace_id).toMatch(/^[\da-f]{32}$/);
    expect(line?.requestId).toBeTruthy();
  });

  it("reads traceparent strictly and hashes contacts stably", () => {
    expect(traceFields("garbage")).toBeUndefined();
    expect(traceFields("00-00000000000000000000000000000000-00f067aa0ba902b7-01")).toBeUndefined();
    expect(contactHash("Dana.Customer@Example.com ", SALT)).toBe(contactHash("dana.customer@example.com", SALT));
    expect(contactHash("+880 1712-345678", SALT)).toBe(contactHash("+8801712345678", SALT));
    expect(contactHash(SECRETS.email, SALT)).not.toBe(contactHash(SECRETS.email, "other"));
  });

  it("samples repeated warnings: first 10 a minute, then a count", () => {
    const out = capture();
    const config = loadConfig({ NODE_ENV: "test", REDIS_URL: "redis://localhost:6379" }, { service: "rally-money" });
    let t = 0;
    const warn = sampledWarn(createLogger(config, out.stream), { now: () => t });
    for (let i = 0; i < 25; i++) warn("bad-signature", { provider: "stripe" }, "bad webhook signature");
    t = 61_000;
    warn("bad-signature", { provider: "stripe" }, "bad webhook signature");
    expect(out.lines.filter((l) => l.msg === "bad webhook signature")).toHaveLength(11);
    expect(out.lines.find((l) => l.msg === "repeated warning suppressed")).toMatchObject({ dropped: 15 });
  });
});
