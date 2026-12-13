/** A suggested payment: `from` pays `to`. */
export interface Transfer {
  from: string;
  to: string;
  amountMinor: number;
}

/**
 * Settle-up (FR-11.4). Balances are what each party is owed (positive) or owes (negative), and add up to zero.
 * Each step pays as much as possible from the party who owes most to the party owed most, so each step clears at
 * least one balance: n parties need at most n − 1 transfers, and every balance ends at exactly zero.
 */
export function settleUp(balances: Record<string, number>): Transfer[] {
  const left = new Map(Object.entries(balances).filter(([, v]) => v !== 0));
  const sum = [...left.values()].reduce((a, v) => a + v, 0);
  if (sum !== 0) throw new Error(`Balances must add up to zero, not ${sum}`);
  const out: Transfer[] = [];
  // Ties broken by name, so the same balances always give the same suggestion.
  const pick = (sign: 1 | -1) =>
    [...left.entries()]
      .filter(([, v]) => Math.sign(v) === sign)
      .sort(([a, x], [b, y]) => sign * (y - x) || a.localeCompare(b))[0];
  for (;;) {
    const owed = pick(1);
    const owes = pick(-1);
    if (!owed || !owes) return out;
    const amountMinor = Math.min(owed[1], -owes[1]);
    out.push({ from: owes[0], to: owed[0], amountMinor });
    for (const [k, v] of [
      [owed[0], owed[1] - amountMinor],
      [owes[0], owes[1] + amountMinor],
    ] as const)
      if (v === 0) left.delete(k);
      else left.set(k, v);
  }
}
