import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import bn from "../messages/bn.json";

/** NFR-10: every portal message exists in English and Bangla, with the same placeholders. */
type Tree = { [k: string]: string | Tree };
const flat = (t: Tree, prefix = ""): Record<string, string> =>
  Object.fromEntries(
    Object.entries(t).flatMap(([k, v]) =>
      typeof v === "string" ? [[prefix + k, v]] : Object.entries(flat(v, `${prefix}${k}.`)),
    ),
  );
// Top-level ICU arguments: {name} and {count, plural, ...}, not the words inside plural branches.
const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]).sort();
const words = (s: string) => s.replace(/\{[^{}]*\}/g, "").replace(/[^A-Za-z]/g, "");

const EN = flat(en as unknown as Tree);
const BN = flat(bn as unknown as Tree);

describe("portal messages (NFR-10)", () => {
  it("has every key in both languages", () => {
    expect(Object.keys(BN).filter((k) => !(k in EN))).toEqual([]);
    expect(Object.keys(EN).filter((k) => !(k in BN))).toEqual([]);
  });

  it("keeps the same placeholders in Bangla", () => {
    const wrong = Object.keys(EN).filter((k) => k in BN && args(EN[k]!).join() !== args(BN[k]!).join());
    expect(wrong).toEqual([]);
  });

  it("has no Bangla text left in English", () => {
    const same = Object.keys(EN).filter((k) => BN[k] === EN[k] && words(EN[k]!).length > 2);
    expect(same).toEqual([]);
  });
});
