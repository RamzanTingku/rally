import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { EVENTS, Envelope, breakingChanges } from "../src/index.js";

const dir = new URL("../snapshots/", import.meta.url);

describe("event contracts", () => {
  it("names each event version once", () => {
    const names = EVENTS.map((e) => `${e.type}.v${e.version}`);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(EVENTS.map((e) => [`${e.type}.v${e.version}`, e] as const))(
    "%s keeps every field its consumers rely on",
    (name, e) => {
      const file = new URL(`${name}.json`, dir);
      expect(existsSync(file), `no snapshot for ${name}: run pnpm --filter @rally/contracts snapshot`).toBe(true);
      const before = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
      const after = z.toJSONSchema(e.data) as Record<string, unknown>;
      expect(breakingChanges(before, after), "breaking change: publish a new version instead").toEqual([]);
    },
  );

  it("keeps a snapshot only for events that still exist", () => {
    const known = new Set(EVENTS.map((e) => `${e.type}.v${e.version}.json`));
    expect(readdirSync(dir).filter((f) => f.endsWith(".json") && !known.has(f))).toEqual([]);
  });
});

describe("breaking change rules", () => {
  const v1 = z.toJSONSchema(z.object({ id: z.string(), total: z.object({ amountMinor: z.number() }) }));
  it("allows new optional fields", () => {
    const v = z.toJSONSchema(
      z.object({ id: z.string(), note: z.string().optional(), total: z.object({ amountMinor: z.number() }) }),
    );
    expect(breakingChanges(v1, v)).toEqual([]);
  });
  it("catches removed, retyped and newly required fields, nested too", () => {
    const v = z.toJSONSchema(z.object({ id: z.number(), total: z.object({}), must: z.string() }));
    expect(breakingChanges(v1, v)).toEqual([
      "data.id changed type",
      "data.total.amountMinor was removed",
      "data.must is new and required",
    ]);
  });
});

describe("envelope", () => {
  it("checks the envelope around every event", () => {
    const ok = Envelope.safeParse({
      id: "01J0000000000000000000000",
      type: "booking.created",
      version: 1,
      source: "sales",
      tenantId: "t_1",
      occurredAt: new Date().toISOString(),
      data: {},
    });
    expect(ok.success).toBe(true);
    expect(Envelope.safeParse({ type: "x" }).success).toBe(false);
  });
});
