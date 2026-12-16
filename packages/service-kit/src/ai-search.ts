/** Words too common to say anything about what is meant. */
const COMMON = new Set(
  "a an and are as at be been but by can did do does for from had has have how i in is it its me my of on or our so that the their them there they this to was we were what when where which who whom why will with you your about any tell show give need want please".split(
    " ",
  ),
);

/** Text as search words: lower case, light on endings, and "004" the same as "4". Works for Bangla too. */
function words(text: string): string[] {
  return (
    text
      .normalize("NFC")
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  )
    .filter((w) => !COMMON.has(w))
    .map((w) => (/^\d+$/.test(w) ? w.replace(/^0+(?=\d)/, "") : w.length > 4 ? w.replace(/(?:ing|ed|es|s)$/, "") : w));
}

/**
 * Ranks texts by how well they match a question (BM25, the ranking most search engines start from): rare words
 * count more than common ones, and long texts don't win by length. Leaves out texts that share no word.
 */
export function rankByWords<T>(
  docs: readonly { text: string; item: T }[],
  question: string,
): { item: T; score: number }[] {
  const asked = [...new Set(words(question))];
  const all = docs.map((d) => words(d.text));
  const avg = all.reduce((n, d) => n + d.length, 0) / (all.length || 1) || 1;
  const rarity = new Map(
    asked.map((w) => {
      const n = all.filter((d) => d.includes(w)).length;
      return [w, Math.log(1 + (all.length - n + 0.5) / (n + 0.5))];
    }),
  );
  return docs
    .map((d, i) => {
      const doc = all[i]!;
      const score = asked.reduce((sum, w) => {
        const times = doc.filter((x) => x === w).length;
        return sum + (rarity.get(w)! * times * 2.2) / (times + 1.2 * (0.25 + (0.75 * doc.length) / avg));
      }, 0);
      return { item: d.item, score };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
}
