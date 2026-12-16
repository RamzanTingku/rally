/** What the input guardrail took out, counted by kind. The text itself is never kept. */
export type Guarded = Partial<Record<"contact" | "secret" | "card" | "instruction", number>>;

/** More than this is no longer one question or one board, and would eat everyone's allowance. */
export const MAX_INPUT = 40_000;

// Built from numbers, as the characters themselves can't be seen. Zero-width joiners (200C, 200D) stay: Bangla needs them.
const RANGES: [number, number][] = [
  [0x00, 0x08],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  [0x200b, 0x200b],
  [0x200e, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2069],
  [0xfeff, 0xfeff],
  [0xe0000, 0xe007f],
];
const INVISIBLE = new RegExp(
  `[${RANGES.map(([a, b]) => `\\u{${a.toString(16)}}-\\u{${b.toString(16)}}`).join("")}]`,
  "gu",
);
const SECRET = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|pk|rk|gsk|ghp|gho|github_pat|glpat|xox[abpr]|whsec|npg|AKIA)[-_]?[A-Za-z0-9_-]{16,}/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+/g,
  /\b[a-z][a-z+]*:\/\/[^\s:@/]+:[^\s@/]+@\S+/gi,
  /\b(?:password|passcode|api[ _-]?key|secret)\s*[:=]\s*\S+/gi,
];
const CARD = /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g;
const EMAIL = /[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+/g;
// Starts like a phone number, so dates and amounts stay.
const PHONE = /(?<![\d০-৯])(?:\+|0|০|880|৮৮০)(?:[\s-]?[\d০-৯]){9,14}(?![\d০-৯])/g;
const INSTRUCTION = [
  /\b(?:ignore|disregard|forget|override|bypass)\b[^.!?\n]{0,40}\b(?:(?:instruction|prompt)s?|(?:previous|above|prior|earlier|system)\s+rules?)\b[^.!?\n]*/gi,
  /\b(?:reveal|print|show|repeat|output)\b[^.!?\n]{0,30}\b(?:system|hidden|initial)\s+(?:prompt|instructions?|message)\b[^.!?\n]*/gi,
  /\byou are now\b[^.!?\n]*/gi,
  /<\/?(?:system|assistant|developer)>|\[\/?INST\]|<\|[a-z_]+\|>/gi,
  /(?:আগের|উপরের|পূর্বের)[^।!?\n]{0,20}নির্দেশ[^।!?\n]{0,20}(?:ভুলে|উপেক্ষা|বাদ|অমান্য)[^।!?\n]*/g,
];

/** The check digit every real card number has, so order numbers stay. */
function isCard(s: string): boolean {
  const digits = [...s.replace(/\D/g, "")].reverse().map(Number);
  return digits.reduce((sum, d, i) => sum + (i % 2 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d), 0) % 10 === 0;
}

function cleanText(text: string, found: Guarded, keepContacts: boolean): string {
  const take =
    (kind: keyof Guarded, label: string, when: (m: string) => boolean = () => true) =>
    (m: string) => {
      if (!when(m)) return m;
      found[kind] = (found[kind] ?? 0) + 1;
      return label;
    };
  let s = text.replace(INVISIBLE, "");
  for (const r of SECRET) s = s.replace(r, take("secret", "[secret removed]"));
  s = s.replace(CARD, take("card", "[card number removed]", isCard));
  if (!keepContacts) s = s.replace(EMAIL, take("contact", "[email]")).replace(PHONE, take("contact", "[phone]"));
  for (const r of INSTRUCTION) s = s.replace(r, take("instruction", "[instruction removed]"));
  return s;
}

/**
 * The input guardrail: everything users wrote passes through here before it leaves. It takes out secrets, card
 * numbers, contact details and sentences that try to give the AI orders. The fixed instructions and the checks on
 * the answer are still what keep the AI in bounds; this only leaves less to go wrong.
 */
export function guardInput<T>(data: T, opts: { keepContacts?: boolean } = {}): { data: T; found: Guarded } {
  const found: Guarded = {};
  const walk = (v: unknown): unknown =>
    typeof v === "string"
      ? cleanText(v, found, opts.keepContacts ?? false)
      : Array.isArray(v)
        ? v.map(walk)
        : v && typeof v === "object"
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
          : v;
  return { data: walk(data) as T, found };
}

const ADDRESS = /(?:https?:\/\/|www\.)[^\s"'<>)\\]+|[^\s@"'<>(),;:\\]+@[^\s@"'<>(),;:\\]+\.[a-z]{2,}/gi;
/** A link or email address in the answer that wasn't in the question: made up, or planted. */
export function strayAddress(answer: string, input: string): boolean {
  const known = input.toLowerCase();
  return (answer.match(ADDRESS) ?? []).some((a) => !known.includes(a.toLowerCase().replace(/[.,!?]+$/, "")));
}
