import { describe, expect, it } from "vitest";
import { problemTypeUri } from "@rally/shared";

describe("workspace wiring", () => {
  it("resolves a workspace package", () => {
    expect(problemTypeUri("not-found")).toBe("https://rally.dev/problems/not-found");
  });
});
