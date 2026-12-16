import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { amountOf, formatMoney, runAsk, type AskAnswer, type AskPlan, type AskRow } from "@rally/shared";
import { api } from "./api";
import { AiUse, useAiOn } from "./ai";
import { useI18n, type MessageKey } from "./i18n";
import { EVENT_LABELS, type Lead } from "./inbox";
import { useSession } from "./session";
import { btn, input, primaryBtn } from "./ui";

const th = { textAlign: "left", padding: "8px 10px" } as const;
const td = { padding: "8px 10px" } as const;

interface EventItem {
  id: string;
  name: string;
  type: string;
  startDate: string | null;
  clientName: string;
  status: string;
  currency: string;
  revenueMinor: number;
  vatMinor: number;
  budgetMinor: number;
}
interface QuoteItem {
  id: string;
  clientName: string;
  title: string;
  eventDate: string | null;
  updatedAt: string;
  status: string;
  currency: string;
  totalMinor: number;
}
interface UnpaidInvoice {
  id: string;
  number: string;
  clientName: string;
  title: string;
  dueDate: string;
  currency: string;
  balanceMinor: number;
}
interface LedgerEntry {
  id: string;
  direction: "in" | "out";
  date: string;
  amountMinor: number;
  currency: string;
  eventId: string | null;
  party: string | null;
  detail: string;
}

/** The quote and enquiry lists give the newest 200 and the ledger the newest 2,000; past that an answer isn't complete. */
const FULL = { quotes: 200, enquiries: 200, money: 2000 } as const;
const inDhaka = (iso: string) => new Date(Date.parse(iso) + 6 * 3_600_000).toISOString().slice(0, 10);
const none = { valueMinor: 0, costMinor: 0, profitMinor: 0 };

/** The rows a plan is about, from the same calls the rest of the app makes, so the same people may see them. */
async function load(plan: AskPlan, token: string): Promise<{ rows: AskRow[]; partial: boolean }> {
  if (plan.about === "quotes") {
    const { quotes } = await api<{ quotes: QuoteItem[] }>("/quotes", { token });
    return {
      partial: quotes.length >= FULL.quotes,
      rows: quotes.map((q) => ({
        ...none,
        id: q.id,
        date: inDhaka(q.updatedAt),
        name: q.clientName,
        label: q.title,
        status: q.status,
        currency: q.currency,
        valueMinor: q.totalMinor,
        link: `/quotes/${q.id}`,
      })),
    };
  }
  if (plan.about === "enquiries") {
    const { leads } = await api<{ leads: Lead[] }>("/leads", { token });
    return {
      partial: leads.length >= FULL.enquiries,
      rows: leads.map((l) => ({
        ...none,
        id: l.id,
        date: inDhaka(l.createdAt),
        name: l.name,
        label: l.answers.message ?? "",
        type: l.answers.eventType ?? null,
        status: l.stage,
        channel: l.utm?.source ?? l.channel,
        currency: "BDT",
      })),
    };
  }
  if (plan.about === "due") {
    const { invoices } = await api<{ invoices: UnpaidInvoice[] }>("/invoices", { token });
    return {
      partial: false,
      rows: invoices
        .filter((i) => i.balanceMinor > 0)
        .map((i) => ({
          ...none,
          id: i.id,
          date: i.dueDate,
          name: i.clientName,
          label: `${i.number} · ${i.title}`,
          currency: i.currency,
          valueMinor: i.balanceMinor,
        })),
    };
  }
  const { entries } = await api<{ entries: LedgerEntry[] }>("/ledger", { token });
  const partial = entries.length >= FULL.money;
  if (plan.about === "money")
    return {
      partial,
      rows: entries.map((e) => ({
        ...none,
        id: e.id,
        date: e.date,
        name: e.party ?? "—",
        label: e.detail,
        direction: e.direction,
        currency: e.currency,
        // With no direction asked for, money out takes away from money in.
        valueMinor: e.direction === "out" && !plan.direction ? -e.amountMinor : e.amountMinor,
      })),
    };
  const spent = new Map<string, number>();
  for (const e of entries)
    if (e.direction === "out" && e.eventId) spent.set(e.eventId, (spent.get(e.eventId) ?? 0) + e.amountMinor);
  const { events } = await api<{ events: EventItem[] }>("/events", { token });
  return {
    partial,
    rows: events.map((e) => {
      // As on the event's own page: income without VAT, less the budget, or what was spent once that is more.
      const valueMinor = e.revenueMinor - e.vatMinor;
      const costMinor = Math.max(e.budgetMinor, spent.get(e.id) ?? 0);
      return {
        id: e.id,
        date: e.startDate,
        name: e.clientName,
        label: e.name,
        type: e.type,
        status: e.status,
        currency: e.currency,
        valueMinor,
        costMinor,
        profitMinor: valueMinor - costMinor,
        link: `/events/${e.id}`,
      };
    }),
  };
}

const STATUS_KEY = { events: "ev.st.", quotes: "quote.st.", enquiries: "stage." } as const;

/** FR-16.4: ask in plain words. The AI picks the report; Rally does the sums and shows how it read the question. */
export function AskPage() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const on = useAiOn();
  const token = session?.accessToken ?? "";
  const [question, setQuestion] = useState("");
  const ask = useMutation({
    mutationFn: async (q: string): Promise<{ plan: AskPlan; answer: AskAnswer | null; partial: boolean }> => {
      const plan = await api<AskPlan>("/reports/ask", { token, body: { question: q } });
      if (!plan.understood) return { plan, answer: null, partial: false };
      const { rows, partial } = await load(plan, token);
      return { plan, answer: runAsk(plan, rows), partial };
    },
  });
  const locale = lang === "bn" ? "bn-BD" : "en-GB";
  const status = (plan: AskPlan, s: string) =>
    plan.about === "money" || plan.about === "due" ? s : t(`${STATUS_KEY[plan.about]}${s}` as MessageKey);
  const type = (plan: AskPlan, s: string) =>
    plan.about === "events" ? t(`ev.type.${s}` as MessageKey) : (EVENT_LABELS[s]?.[lang] ?? s);
  const day = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString(locale, { dateStyle: "medium", timeZone: "UTC" });
  const groupName = (plan: AskPlan, key: string) => {
    if (key === "—") return key;
    if (plan.groupBy === "status") return status(plan, key);
    if (plan.groupBy === "type") return type(plan, key);
    if (plan.groupBy === "month")
      return new Date(`${key}-01T00:00:00Z`).toLocaleDateString(locale, {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      });
    return key;
  };
  const understood = (plan: AskPlan) =>
    [
      t(`ask.about.${plan.about}` as MessageKey),
      plan.from && `${t("ask.from")} ${day(plan.from)}`,
      plan.to && `${t("ask.to")} ${day(plan.to)}`,
      plan.status && status(plan, plan.status),
      plan.type && type(plan, plan.type),
      plan.name && `“${plan.name}”`,
      plan.direction && t(`ask.${plan.direction}` as MessageKey),
      plan.lossOnly && t("ask.loss"),
    ]
      .filter(Boolean)
      .join(" · ");
  const { plan, answer, partial } = ask.data ?? {};
  const counting = plan?.measure === "count";
  return (
    <main className="r-page" style={{ maxWidth: 1080 }}>
      <header>
        <div>
          <h1 style={{ fontFamily: "var(--font-heading)" }}>{t("ask.title")}</h1>
          <p className="r-sub">{t("ask.lead")}</p>
        </div>
      </header>
      {!on && (
        <p className="r-card" style={{ padding: 20 }}>
          {t("ask.off")}
        </p>
      )}
      {on && (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask.mutate(question);
            }}
            style={{ display: "flex", gap: 8, flexWrap: "wrap" }}
          >
            <input
              aria-label={t("ask.question")}
              placeholder={t("ask.question")}
              required
              minLength={3}
              maxLength={500}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              style={{ ...input, flex: 1, minWidth: 260 }}
            />
            <button type="submit" style={primaryBtn} disabled={ask.isPending || question.trim().length < 3}>
              {ask.isPending ? t("ask.thinking") : t("ask.ask")}
            </button>
          </form>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "10px 0 20px" }}>
            {(["ask.ex1", "ask.ex2", "ask.ex3"] as const).map((k) => (
              <button
                key={k}
                type="button"
                style={btn}
                disabled={ask.isPending}
                onClick={() => {
                  setQuestion(t(k));
                  ask.mutate(t(k));
                }}
              >
                {t(k)}
              </button>
            ))}
          </div>
        </>
      )}
      {ask.error && (
        <p role="alert" style={{ color: "#b3261e" }}>
          {ask.error.message}
        </p>
      )}
      <div aria-live="polite">
        {plan && !answer && (
          <p className="r-card" style={{ padding: 20 }}>
            {t("ask.notUnderstood")}
          </p>
        )}
        {plan && answer && (
          <section className="r-card" style={{ padding: 20, overflowX: "auto" }}>
            <h2 style={{ margin: 0, fontSize: 20 }}>{plan.title}</h2>
            <p style={{ color: "var(--color-muted)", margin: "4px 0 12px", fontSize: 14 }}>{understood(plan)}</p>
            <p style={{ fontSize: 24, fontWeight: 700, margin: "0 0 12px" }}>
              {t("ask.found").replace("{n}", answer.count.toLocaleString(locale))}
              {answer.totals.map((x) => (
                <span key={x.currency}>
                  {" "}
                  · {t(`ask.m.${plan.measure}` as MessageKey)} {formatMoney(x.minor, x.currency, lang)}
                </span>
              ))}
            </p>
            {partial && <p style={{ color: "#a05a00" }}>{t("ask.partial")}</p>}
            {answer.groups.length > 0 ? (
              <table className="r-table">
                <tbody>
                  {answer.groups.map((g) => (
                    <tr key={`${g.key}${g.currency}`}>
                      <td style={td}>{groupName(plan, g.key)}</td>
                      <td style={{ ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                        {counting ? g.count.toLocaleString(locale) : formatMoney(g.minor, g.currency, lang)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              answer.rows.length > 0 && (
                <table className="r-table">
                  <thead>
                    <tr>
                      <th style={th}>{t("ask.date")}</th>
                      <th style={th}>{t("ask.what")}</th>
                      {plan.about !== "enquiries" && (
                        <th style={{ ...th, textAlign: "right" }}>
                          {t(`ask.m.${counting ? "value" : plan.measure}` as MessageKey)}
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {answer.rows.map((r) => (
                      <tr key={r.id}>
                        <td style={{ ...td, whiteSpace: "nowrap" }}>{r.date ? day(r.date) : "—"}</td>
                        <td style={td}>
                          {r.link ? <a href={r.link}>{r.name}</a> : <b>{r.name}</b>}
                          <div style={{ fontSize: 13, color: "var(--color-muted)" }}>{r.label}</div>
                        </td>
                        {plan.about !== "enquiries" && (
                          <td style={{ ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                            {formatMoney(amountOf(r, plan.measure), r.currency, lang)}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}
            <p style={{ color: "var(--color-muted)", fontSize: 13, margin: "12px 0 0" }}>{t("ask.how")}</p>
          </section>
        )}
      </div>
      {on && <AiUse />}
    </main>
  );
}
