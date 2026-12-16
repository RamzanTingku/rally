import { describe, expect, it } from "vitest";
import { bestMatches, draftProblem } from "../src/ai-draft.js";

const draft = (more: object) => ({ phone: null, lines: [], ...more }) as unknown as Parameters<typeof draftProblem>[0];
const line = (ref: string) => ({ ref, quantity: 1, reason: "" });

describe("checking a drafted quote (FR-16.1)", () => {
  it("refuses a phone number that isn't in the message", () => {
    expect(draftProblem(draft({ phone: "+8801712345678" }), [], "call ০১৭১২-৩৪৫৬৭৮")).toBeNull();
    expect(draftProblem(draft({ phone: "01999999999" }), [], "call 01712345678")).toContain("phone");
  });

  it("refuses lines that are all made up", () => {
    expect(draftProblem(draft({ lines: [line("i9")] }), [{ ref: "i1" }], "")).toContain("catalogue");
    expect(draftProblem(draft({ lines: [line("i1"), line("i9")] }), [{ ref: "i1" }], "")).toBeNull();
  });

  it("keeps a small catalogue whole, and puts what fits the message first in a big one", () => {
    const all = [...Array.from({ length: 300 }, (_, i) => `Chair type ${i}`), "Flower arch"];
    const same = (x: string) => x;
    expect(bestMatches(["b", "a"], 5, "a", same)).toEqual(["b", "a"]);
    const some = bestMatches(all, 200, "we need a flower arch", same);
    expect(some[0]).toBe("Flower arch");
    expect(some).toHaveLength(200);
  });
});
