import { afterAll, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { relayEvents } from "../src/relay.js";

// Uses the local Docker Redis; skipped without it.
const url = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6379";
const probe = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 0 });
const available = await probe.connect().then(
  () => true,
  () => false,
);
afterAll(() => probe.disconnect());

describe.runIf(available)("event relay", () => {
  it("tells an agency's room about its new leads, and only what it may see", async () => {
    const prefix = `test:${Date.now()}:`;
    const seen: [string, string, unknown][] = [];
    const io = { to: (room: string) => ({ emit: (e: string, p: unknown) => seen.push([room, e, p]) }) };
    const stop = relayEvents(io, new Redis(url), prefix, { warn: () => undefined });
    await new Promise((r) => setTimeout(r, 200));
    const add = (envelope: object) =>
      probe.xadd(`${prefix}events`, "*", "id", "x", "envelope", JSON.stringify(envelope));
    await add({ type: "lead.created", tenantId: "T1", data: { leadId: "L1", channel: "form", utm: { source: "fb" } } });
    await add({ type: "quote.accepted", tenantId: "T1", data: {} }); // not relayed
    await add({ type: "lead.created", data: { leadId: "L2" } }); // no agency: not relayed
    await new Promise((r) => setTimeout(r, 500));
    await stop();
    expect(seen).toEqual([["t:T1", "lead.created", { leadId: "L1", channel: "form" }]]);
    await probe.del(`${prefix}events`);
  });
});
