import { allocate, divRound, percentOf } from "./money.js";

/**
 * Quote maths (FR-4.3), shared by the admin (live preview), the sales service (stored totals) and the
 * booking page, so every screen shows the same poisha.
 */

/** How a line's quantity is counted. per_guest lines follow the quote's guest count. */
export const LINE_UNITS = ["each", "per_guest", "per_day", "per_hour"] as const;
export type LineUnit = (typeof LINE_UNITS)[number];

export interface QuoteLineInput {
  /** Quantity, in thousandths so 1.5 hours is 1500. per_guest lines ignore it and use the guest count. */
  qtyMilli: number;
  unit: LineUnit;
  unitPriceMinor: number;
  /** What it costs the agency, for the margin. Never shown to the client. */
  unitCostMinor: number;
  /** Optional line discount in basis points (10% = 1000). */
  discountBp?: number;
}

export interface QuoteTotalsInput {
  lines: QuoteLineInput[];
  guests: number;
  /** Discount on the whole quote, in basis points. */
  discountBp: number;
  /** VAT in basis points (Bangladesh standard 15% = 1500). Applied after discounts. */
  vatBp: number;
}

export interface QuoteLineTotals {
  qtyMilli: number;
  /** Price × quantity, before any discount. */
  grossMinor: number;
  /** Line discount plus this line's share of the quote discount. */
  discountMinor: number;
  netMinor: number;
  costMinor: number;
}

export interface QuoteTotals {
  lines: QuoteLineTotals[];
  subtotalMinor: number;
  discountMinor: number;
  netMinor: number;
  vatMinor: number;
  totalMinor: number;
  costMinor: number;
  /** net − cost; VAT is not the agency's money. */
  marginMinor: number;
  /** Margin as basis points of net; 0 when net is 0. */
  marginBp: number;
}

const lineQty = (l: QuoteLineInput, guests: number) => (l.unit === "per_guest" ? guests * 1000 : l.qtyMilli);

export function quoteTotals(input: QuoteTotalsInput): QuoteTotals {
  const guests = Math.max(0, Math.trunc(input.guests));
  const base = input.lines.map((l) => {
    const qtyMilli = lineQty(l, guests);
    const grossMinor = divRound(l.unitPriceMinor * qtyMilli, 1000);
    const lineDiscount = percentOf(grossMinor, l.discountBp ?? 0);
    return { qtyMilli, grossMinor, afterLine: grossMinor - lineDiscount, lineDiscount, l };
  });
  const afterLines = base.reduce((a, b) => a + b.afterLine, 0);
  const quoteDiscount = percentOf(afterLines, input.discountBp);
  // Spread the quote discount over lines by their value, so the line amounts add up exactly.
  const shares = allocate(
    quoteDiscount,
    base.map((b) => Math.max(0, b.afterLine)),
  );
  const lines = base.map((b, i) => {
    const discountMinor = b.lineDiscount + (shares[i] ?? 0);
    return {
      qtyMilli: b.qtyMilli,
      grossMinor: b.grossMinor,
      discountMinor,
      netMinor: b.grossMinor - discountMinor,
      costMinor: divRound(b.l.unitCostMinor * b.qtyMilli, 1000),
    };
  });
  const subtotalMinor = lines.reduce((a, b) => a + b.grossMinor, 0);
  const discountMinor = lines.reduce((a, b) => a + b.discountMinor, 0);
  const netMinor = subtotalMinor - discountMinor;
  const vatMinor = percentOf(netMinor, input.vatBp);
  const costMinor = lines.reduce((a, b) => a + b.costMinor, 0);
  const marginMinor = netMinor - costMinor;
  return {
    lines,
    subtotalMinor,
    discountMinor,
    netMinor,
    vatMinor,
    totalMinor: netMinor + vatMinor,
    costMinor,
    marginMinor,
    marginBp: netMinor === 0 ? 0 : divRound(marginMinor * 10_000, netMinor),
  };
}

/** Splits a total into a payment schedule by percentages (e.g. 30/70) that always adds up. */
export function paymentSchedule(totalMinor: number, percents: number[]): number[] {
  return allocate(totalMinor, percents);
}
