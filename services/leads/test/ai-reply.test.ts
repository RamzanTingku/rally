import { describe, expect, it } from "vitest";
import { replyProblem } from "../src/ai.js";

describe("checking a drafted reply (FR-16.2)", () => {
  const given = JSON.stringify({ client: { message: "Our budget is 5,00,000 taka for 300 guests" } });

  it("refuses a price or discount nobody gave, in either script", () => {
    for (const bad of ["It will cost 80,000 taka.", "Only ৳ 1200 each!", "We give 10% off.", "Tk. 500 to book"])
      expect(replyProblem(bad, "en", given), bad).toContain("price");
    expect(replyProblem("খরচ হবে ৮০,০০০ টাকা।", "bn", given)).toContain("price");
  });

  it("lets the client's own budget, dates and counts through", () => {
    expect(replyProblem("Your budget of 5,00,000 taka for 300 guests on 12 February works.", "en", given)).toBeNull();
    expect(replyProblem("আপনার বাজেট ৫,০০,০০০ টাকা বুঝেছি।", "bn", given)).toBeNull();
  });

  it("refuses the wrong language, but not a name in the other script", () => {
    expect(replyProblem("Hello Tania, how are you?", "bn", given)).toContain("Bangla");
    expect(replyProblem("আসসালামু আলাইকুম", "en", given)).toContain("English");
    expect(replyProblem("Hello তানিয়া, which date suits you?", "en", given)).toBeNull();
    expect(replyProblem("  ", "en", given)).toContain("empty");
  });
});
