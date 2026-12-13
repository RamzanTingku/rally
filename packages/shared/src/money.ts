/**
 * Exact money (ADR-010): amounts are integers in the currency's minor unit (poisha for BDT, cents for USD),
 * always paired with an ISO 4217 code. No floating point touches a stored amount.
 */

/** Minor units per major unit. BDT and USD both use 2 decimals; others default to 2. */
const DECIMALS: Record<string, number> = { BDT: 2, USD: 2, EUR: 2, GBP: 2, INR: 2, JPY: 0 };

export const decimalsOf = (currency: string): number => DECIMALS[currency.toUpperCase()] ?? 2;

export interface Money {
  amountMinor: number;
  currency: string;
}

function assertSafe(n: number, what: string): void {
  if (!Number.isSafeInteger(n)) throw new RangeError(`${what} must be a whole number of minor units, got ${n}`);
}

/**
 * Parses what a person typed ("12,500.5", "৳ 1,200", "১২০০") into minor units.
 * Throws on anything that isn't a plain amount, or on more decimals than the currency has.
 */
export function toMinor(input: string | number, currency: string): number {
  const decimals = decimalsOf(currency);
  let text = typeof input === "number" ? input.toFixed(decimals) : input;
  // Bangla digits to ASCII, then drop currency signs, spaces and thousands separators.
  text = text.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6));
  text = text.replace(/[\s,৳$€£]|BDT|USD|Tk\.?/gi, "");
  const m = /^(-)?(\d+)(?:\.(\d*))?$/.exec(text);
  if (!m) throw new RangeError(`"${String(input)}" is not an amount`);
  const [, minus, whole = "0", frac = ""] = m;
  if (frac.length > decimals) throw new RangeError(`${currency} has ${decimals} decimal places`);
  const minor = Number(whole) * 10 ** decimals + Number(frac.padEnd(decimals, "0") || "0");
  assertSafe(minor, "amount");
  return minus ? -minor : minor;
}

/** Minor units back to a plain decimal string, e.g. 1250050 → "12500.50". */
export function fromMinor(minor: number, currency: string): string {
  assertSafe(minor, "amount");
  const decimals = decimalsOf(currency);
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  if (decimals === 0) return `${sign}${abs}`;
  const s = String(abs).padStart(decimals + 1, "0");
  return `${sign}${s.slice(0, -decimals)}.${s.slice(-decimals)}`;
}

/** Shows an amount for people: "৳12,500.50" or "$1,200.00"; Bangla digits with lang "bn". */
export function formatMoney(minor: number, currency: string, lang: "en" | "bn" = "en"): string {
  const decimals = decimalsOf(currency);
  return new Intl.NumberFormat(lang === "bn" ? "bn-BD" : "en-BD", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(minor / 10 ** decimals);
}

/** Divides with rounding half away from zero, on integers only. */
export function divRound(numerator: number, denominator: number): number {
  if (denominator === 0) throw new RangeError("division by zero");
  const sign = Math.sign(numerator) * Math.sign(denominator);
  const n = Math.abs(numerator);
  const d = Math.abs(denominator);
  const q = Math.floor(n / d);
  const r = n - q * d;
  return sign * (r * 2 >= d ? q + 1 : q);
}

/** A share of an amount in basis points (1% = 100 bp), rounded half away from zero. */
export function percentOf(minor: number, basisPoints: number): number {
  assertSafe(minor, "amount");
  return divRound(minor * basisPoints, 10_000);
}

/**
 * Splits `total` across `weights` so the parts always add up to `total` exactly (largest-remainder method).
 * Used for deposit schedules, expense splits and spreading a discount over lines.
 */
export function allocate(total: number, weights: number[]): number[] {
  assertSafe(total, "total");
  if (weights.length === 0) return [];
  if (weights.some((w) => w < 0 || !Number.isFinite(w))) throw new RangeError("weights must be 0 or more");
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) {
    // Nothing to weigh by: split as evenly as possible.
    return allocate(
      total,
      weights.map(() => 1),
    );
  }
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const raw = weights.map((w) => (abs * w) / sum);
  const parts = raw.map(Math.floor);
  let left = abs - parts.reduce((a, b) => a + b, 0);
  // Hand out what's left to the largest remainders; ties go to the earlier line, so results are stable.
  const order = raw.map((r, i) => ({ i, rem: r - Math.floor(r) })).sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    parts[i]! += 1;
    left -= 1;
  }
  return parts.map((p) => p * sign);
}

/** Adds amounts of one currency. */
export function sum(amounts: Money[], currency: string): Money {
  let total = 0;
  for (const a of amounts) {
    if (a.currency !== currency) throw new RangeError(`can't add ${a.currency} to ${currency}`);
    total += a.amountMinor;
  }
  assertSafe(total, "total");
  return { amountMinor: total, currency };
}

/** Converts at a stored rate given as an integer ratio (e.g. 1 USD = 11950/100 BDT), rounded once. */
export function convert(minor: number, rateNumerator: number, rateDenominator: number): number {
  return divRound(minor * rateNumerator, rateDenominator);
}
