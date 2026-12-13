import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkPassword, hashPassword, hibpCheck } from "../src/auth/passwords.js";

describe("passwords", () => {
  it("hashes with argon2id and checks", async () => {
    const h = await hashPassword("correct horse battery");
    expect(h).toMatch(/^\$argon2id\$/);
    expect(await checkPassword(h, "correct horse battery")).toBe(true);
    expect(await checkPassword(h, "wrong")).toBe(false);
    expect(await checkPassword(null, "anything")).toBe(false);
  });

  it("asks HIBP with only the first 5 characters of the SHA-1, and fails open", async () => {
    const sha = createHash("sha1").update("password123").digest("hex").toUpperCase();
    const asked: string[] = [];
    const fake = (async (url: string) => {
      asked.push(url);
      return new Response(`0000000000000000000000000000000000A:0\n${sha.slice(5)}:251682\n`);
    }) as unknown as typeof fetch;
    expect(await hibpCheck({ fetch: fake })("password123")).toBe(true);
    expect(await hibpCheck({ fetch: fake })("something-unlisted")).toBe(false);
    expect(asked[0]).toBe(`https://api.pwnedpasswords.com/range/${sha.slice(0, 5)}`);
    const down = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    let warned = false;
    expect(await hibpCheck({ fetch: down, onError: () => (warned = true) })("x")).toBe(false);
    expect(warned).toBe(true);
  });
});
