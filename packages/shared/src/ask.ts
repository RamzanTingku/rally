/**
 * "Ask your business" (FR-16.4). The AI turns a question into this plan and nothing else. It never sees the
 * agency's records and never does the sums: `runAsk` works the answer out from rows the person may already see.
 */
export interface AskPlan {
  understood: boolean;
  title: string;
  about: "events" | "quotes" | "enquiries" | "money" | "due";
  from: string | null;
  to: string | null;
  status: string | null;
  type: string | null;
  name: string | null;
  direction: "in" | "out" | null;
  lossOnly: boolean;
  measure: "count" | "value" | "cost" | "profit";
  groupBy: "none" | "month" | "type" | "status" | "channel" | "name";
  order: "highest" | "lowest" | "newest";
  limit: number;
}

export interface AskRow {
  id: string;
  /** YYYY-MM-DD; null when it has no date yet. */
  date: string | null;
  /** The client, or who was paid. */
  name: string;
  label: string;
  type?: string | null;
  status?: string | null;
  channel?: string | null;
  direction?: "in" | "out";
  currency: string;
  valueMinor: number;
  costMinor: number;
  profitMinor: number;
  link?: string;
}

export interface AskAnswer {
  count: number;
  /** One total per currency: amounts in different currencies are never added together. */
  totals: { currency: string; minor: number }[];
  rows: AskRow[];
  groups: { key: string; currency: string; count: number; minor: number }[];
}

export const amountOf = (r: AskRow, m: AskPlan["measure"]) =>
  m === "cost" ? r.costMinor : m === "profit" ? r.profitMinor : r.valueMinor;

/** Cancelled events and quotes replaced by a newer version count only when asked for. */
const LEFT_OUT = new Set(["cancelled", "revised"]);
const has = (text: string, part: string) => text.toLowerCase().includes(part.toLowerCase());

export function runAsk(plan: AskPlan, all: AskRow[]): AskAnswer {
  const rows = all.filter(
    (r) =>
      (!plan.from || (r.date !== null && r.date >= plan.from)) &&
      (!plan.to || (r.date !== null && r.date <= plan.to)) &&
      (plan.status ? r.status === plan.status : !LEFT_OUT.has(r.status ?? "")) &&
      (!plan.type || r.type === plan.type) &&
      (!plan.name || has(r.name, plan.name) || has(r.label, plan.name)) &&
      (!plan.direction || r.direction === plan.direction) &&
      (!plan.lossOnly || r.profitMinor < 0),
  );
  const add = new Map<string, number>();
  const groups = new Map<string, AskAnswer["groups"][number]>();
  for (const r of rows) {
    const minor = amountOf(r, plan.measure);
    add.set(r.currency, (add.get(r.currency) ?? 0) + minor);
    if (plan.groupBy === "none") continue;
    const key = plan.groupBy === "month" ? (r.date?.slice(0, 7) ?? "—") : (r[plan.groupBy] ?? "—");
    const id = `${key}|${r.currency}`;
    const g = groups.get(id) ?? { key, currency: r.currency, count: 0, minor: 0 };
    g.count += 1;
    g.minor += minor;
    groups.set(id, g);
  }
  const sign = plan.order === "lowest" ? 1 : -1;
  const limit = Math.min(100, Math.max(1, Math.trunc(plan.limit) || 20));
  const newest = (a: AskRow, b: AskRow) => (b.date ?? "").localeCompare(a.date ?? "");
  const size = (g: { count: number; minor: number }) => (plan.measure === "count" ? g.count : g.minor);
  return {
    count: rows.length,
    totals: plan.measure === "count" ? [] : [...add].map(([currency, minor]) => ({ currency, minor })),
    rows: [...rows]
      .sort(
        plan.order === "newest" || plan.measure === "count"
          ? newest
          : (a, b) => sign * (amountOf(a, plan.measure) - amountOf(b, plan.measure)) || newest(a, b),
      )
      .slice(0, limit),
    groups: [...groups.values()]
      .sort((a, b) =>
        plan.groupBy === "month"
          ? a.key.localeCompare(b.key)
          : sign * (size(a) - size(b)) || a.key.localeCompare(b.key),
      )
      .slice(0, 100),
  };
}
