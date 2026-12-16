import { describe, expect, it } from "vitest";
import { ulid } from "ulid";
import type { Ai, AiRequest } from "@rally/service-kit";
import { testService } from "@rally/service-kit/testing";
import { reportsService } from "../src/service.js";

const plan = {
  understood: true,
  title: "Events that lost money",
  about: "events",
  from: "2026-01-01",
  to: "soon",
  status: null,
  type: null,
  name: null,
  direction: null,
  lossOnly: true,
  measure: "profit",
  groupBy: "none",
  order: "lowest",
  limit: 5,
};
const ask = async (answer: object) => {
  const asked: AiRequest<never>[] = [];
  const ai = { ask: async (r: AiRequest<never>) => (asked.push(r), answer) } as unknown as Ai;
  const { app, contextHeaders } = await testService(reportsService({ ai }));
  const r = await app.inject({
    method: "POST",
    url: "/v1/reports/ask",
    headers: contextHeaders({ userId: ulid(), tenantId: ulid() }),
    payload: { question: "Which events lost money this year?" },
  });
  await app.close();
  return { body: r.json(), asked };
};

describe("ask your business (FR-16.4)", () => {
  it("sends only the question and the date, and drops dates that aren't dates", async () => {
    const { body, asked } = await ask(plan);
    expect(Object.keys(asked[0]!.data).sort()).toEqual(["question", "today"]);
    expect(body).toMatchObject({ understood: true, from: "2026-01-01", to: null, lossOnly: true });
  });

  it("takes what clients still owe as its own kind, never as money in or out", async () => {
    const due = { ...plan, about: "due", lossOnly: false, measure: "value", direction: "in" };
    expect((await ask(due)).body).toMatchObject({ understood: true, about: "due", direction: null });
  });

  it("refuses plans that would quietly find nothing", async () => {
    expect((await ask({ ...plan, status: "lost" })).body.understood).toBe(false);
    expect((await ask({ ...plan, about: "quotes" })).body.understood).toBe(false);
    expect((await ask({ ...plan, type: "funeral" })).body.understood).toBe(false);
  });
});
