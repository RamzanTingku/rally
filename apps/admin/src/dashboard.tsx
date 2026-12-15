import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { formatMoney } from "@rally/shared";
import { api } from "./api";
import type { BudgetAlert, RallyEvent, Task } from "./events";
import type { Invoice } from "./finance";
import { useI18n, type MessageKey } from "./i18n";
import { EVENT_LABELS, waitingForReply, type Lead } from "./inbox";
import { useSession } from "./session";
import { Avatar, NEAR_WINDOW_MS, STAGE_COLOR, WaitBadge } from "./ui";

const STAGES = ["new", "contacted", "qualified", "quoted", "won", "lost"] as const;
const DAY = 86_400_000;

/** First slice of FR-14.1: what needs attention today, from the agency's enquiries. */
export function DashboardPage() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const locale = lang === "bn" ? "bn-BD" : "en-GB";
  const leads = useQuery({
    queryKey: ["leads", session?.tenantId, ""],
    queryFn: () => api<{ leads: Lead[] }>("/leads", { token: session?.accessToken ?? "" }),
    enabled: Boolean(session?.accessToken),
  });
  const all = leads.data?.leads ?? [];
  const now = Date.now();
  const thisWeek = all.filter((l) => now - Date.parse(l.createdAt) < 7 * DAY).length;
  const open = all.filter((l) => l.stage !== "won" && l.stage !== "lost").length;
  const won = all.filter((l) => l.stage === "won").length;
  const closed = won + all.filter((l) => l.stage === "lost").length;
  // Longest wait first: those are closest to WhatsApp's 24-hour window.
  const waiting = all.filter(waitingForReply).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const nearWindow = waiting.filter((l) => now - Date.parse(l.createdAt) >= NEAR_WINDOW_MS).length;
  const reply = useQuery({
    queryKey: ["reply-time", session?.tenantId],
    queryFn: () =>
      api<{ medianMinutes: number | null; replied: number; waiting: number }>("/leads/reply-time?days=30", {
        token: session?.accessToken ?? "",
      }),
    enabled: Boolean(session?.accessToken),
  });
  const median = reply.data?.medianMinutes;
  const tiles: [MessageKey, string, string, string?][] = [
    ["dash.newThisWeek", String(thisWeek), "#2f5fe0"],
    ["dash.open", String(open), "#7a5ce0"],
    [
      "dash.firstReply",
      median == null ? "—" : median < 60 ? `${median}m` : `${(median / 60).toFixed(median < 600 ? 1 : 0)}h`,
      "#0f8a9a",
      t("dash.firstReplySub").replace("{n}", String(waiting.length)).replace("{m}", String(nearWindow)),
    ],
    ["dash.won", String(won), "#1e8e3e"],
    ["dash.winRate", closed ? `${Math.round((won / closed) * 100)}%` : "—", "#c27a07"],
  ];
  return (
    <main className="r-page">
      <header>
        <div>
          <h1 style={{ fontFamily: "var(--font-heading)" }}>{t("nav.dashboard")}</h1>
          <p className="r-sub">
            {t("dash.hello").replace("{name}", session?.name?.split(" ")[0] ?? "")} ·{" "}
            {new Date().toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })}
          </p>
        </div>
      </header>
      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 16 }}>
        {tiles.map(([label, value, color, sub]) => (
          <div
            key={label}
            className="r-card"
            style={{ padding: 20, borderTop: `3px solid ${color}` }}
            data-testid={label}
          >
            <div style={{ fontSize: 13, color: "var(--color-muted)", fontWeight: 600 }}>{t(label)}</div>
            <div style={{ fontSize: 34, fontWeight: 750, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
              {value}
            </div>
            {sub && <div style={{ fontSize: 12, color: "var(--color-muted)", marginTop: 2 }}>{sub}</div>}
          </div>
        ))}
      </section>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 340px), 1fr))",
          gap: 16,
          marginTop: 16,
        }}
      >
        <section className="r-card" style={{ padding: 20 }}>
          <h2 style={{ fontSize: 16, margin: "0 0 12px" }}>{t("dash.needsReply")}</h2>
          {waiting.length === 0 ? (
            <p style={{ color: "var(--color-muted)", margin: 0 }}>{t("dash.allCaughtUp")}</p>
          ) : (
            waiting.slice(0, 6).map((l) => (
              <div
                key={l.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: "10px 0",
                  borderTop: "1px solid var(--line)",
                }}
              >
                <Avatar name={l.name} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 650 }}>{l.name}</div>
                  <div style={{ fontSize: 13, color: "var(--color-muted)" }}>
                    {(l.answers.eventType && EVENT_LABELS[l.answers.eventType]?.[lang]) || l.formTitle || l.phone}
                  </div>
                </div>
                <WaitBadge since={l.createdAt} label={t("reply.waiting")} />
              </div>
            ))
          )}
          <Link to={"/inbox" as "/"} style={{ display: "inline-block", marginTop: 12, fontWeight: 600 }}>
            {t("dash.openInbox")} →
          </Link>
        </section>
        <section className="r-card" style={{ padding: 20 }}>
          <h2 style={{ fontSize: 16, margin: "0 0 16px" }}>{t("dash.pipeline")}</h2>
          {STAGES.map((s) => {
            const n = all.filter((l) => l.stage === s).length;
            return (
              <div key={s} style={{ marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, marginBottom: 4 }}>
                  <span>{t(`stage.${s}` as MessageKey)}</span>
                  <b style={{ fontVariantNumeric: "tabular-nums" }}>{n}</b>
                </div>
                <div style={{ height: 8, borderRadius: 999, background: "var(--surface-2)" }}>
                  <div
                    style={{
                      width: `${all.length ? (n / all.length) * 100 : 0}%`,
                      height: "100%",
                      borderRadius: 999,
                      background: STAGE_COLOR[s],
                    }}
                  />
                </div>
              </div>
            );
          })}
        </section>
      </div>
      <WorkRow />
    </main>
  );
}

/** Events coming up, money owed and checklist tasks due (FR-14.1): what needs doing this week. */
function WorkRow() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const on = Boolean(token);
  const events = useQuery({
    queryKey: ["events", session?.tenantId, "dash"],
    queryFn: () => api<{ events: RallyEvent[] }>("/events", { token }),
    enabled: on,
  });
  const invoices = useQuery({
    queryKey: ["invoices", session?.tenantId, "dash"],
    queryFn: () => api<{ invoices: Invoice[] }>("/invoices", { token }),
    enabled: on,
  });
  const tasks = useQuery({
    queryKey: ["tasks", "due"],
    queryFn: () => api<{ tasks: Task[] }>("/events/tasks/due", { token }),
    enabled: on,
  });
  const budget = useQuery({
    queryKey: ["budget-alerts", session?.tenantId],
    queryFn: () =>
      api<{ alerts: (BudgetAlert & { eventId: string; eventName: string })[] }>("/events/budget-alerts", { token }),
    enabled: on,
  });
  const overBudget = budget.data?.alerts ?? [];
  const today = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
  const locale = lang === "bn" ? "bn-BD" : "en-GB";
  const when = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(locale, { day: "numeric", month: "short" });
  const upcoming = (events.data?.events ?? [])
    .filter((e) => e.startDate && e.startDate >= today && e.status !== "cancelled")
    .sort((a, b) => a.startDate!.localeCompare(b.startDate!))
    .slice(0, 5);
  const open = (invoices.data?.invoices ?? []).filter((i) => i.status === "sent" || i.status === "partially_paid");
  const owed = open.reduce((a, i) => a + i.balanceMinor, 0);
  const overdue = open.filter((i) => i.overdue);
  const due = tasks.data?.tasks ?? [];
  const card = { padding: "16px 18px" } as const;
  const item = { display: "flex", justifyContent: "space-between", gap: 8, padding: "5px 0", fontSize: 14 } as const;
  return (
    <div
      style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16, marginTop: 16 }}
    >
      <section className="r-card" style={card}>
        <h2 style={{ fontSize: 16, margin: "0 0 8px" }}>{t("dash.upcoming")}</h2>
        {upcoming.length === 0 && <p style={{ color: "var(--color-muted)" }}>{t("dash.noEvents")}</p>}
        {upcoming.map((e) => (
          <Link key={e.id} to={"/events/$eventId" as "/"} params={{ eventId: e.id } as never} style={item}>
            <span>{e.name}</span>
            <span>{when(e.startDate!)}</span>
          </Link>
        ))}
      </section>
      <section className="r-card" style={card}>
        <h2 style={{ fontSize: 16, margin: "0 0 8px" }}>{t("dash.owed")}</h2>
        <div style={{ fontSize: 26, fontWeight: 750 }} data-testid="dash-owed">
          {formatMoney(owed, "BDT", lang)}
        </div>
        {overdue.length > 0 && (
          <p style={{ color: "#b3261e", fontWeight: 600, margin: "6px 0" }} data-testid="dash-overdue">
            {t("dash.overdue").replace("{n}", String(overdue.length))}
          </p>
        )}
        {overdue.slice(0, 4).map((i) => (
          <div key={i.id} style={item}>
            <span>
              {i.number} · {i.clientName}
            </span>
            <span>{formatMoney(i.balanceMinor, i.currency, lang)}</span>
          </div>
        ))}
        <Link to={"/finance" as "/"} style={{ fontSize: 14 }}>
          {t("dash.toFinance")}
        </Link>
      </section>
      <section className="r-card" style={card}>
        <h2 style={{ fontSize: 16, margin: "0 0 8px" }}>{t("dash.tasks")}</h2>
        {due.length === 0 && <p style={{ color: "var(--color-muted)" }}>{t("dash.noTasks")}</p>}
        {due.slice(0, 6).map((x) => (
          <Link key={x.id} to={"/events/$eventId" as "/"} params={{ eventId: x.eventId } as never} style={item}>
            <span>
              {x.title} <small>· {x.eventName}</small>
            </span>
            <span style={{ color: x.dueDate && x.dueDate < today ? "#b3261e" : "inherit" }}>
              {x.dueDate ? when(x.dueDate) : ""}
            </span>
          </Link>
        ))}
      </section>
      <section className="r-card" style={card} aria-label={t("dash.budgetAlerts")}>
        <h2 style={{ fontSize: 16, margin: "0 0 8px" }}>{t("dash.budgetAlerts")}</h2>
        {overBudget.length === 0 && <p style={{ color: "var(--color-muted)" }}>{t("dash.noBudgetAlerts")}</p>}
        {overBudget.slice(0, 5).map((a) => (
          <Link key={a.eventId} to={"/events/$eventId" as "/"} params={{ eventId: a.eventId } as never} style={item}>
            <span>{a.eventName}</span>
            <span style={{ color: a.threshold >= 100 ? "#b3261e" : "#a05a00", fontWeight: 600 }}>
              {t("dash.budgetPct").replace("{pct}", String(Math.round((a.spentMinor / a.budgetMinor) * 100)))}
            </span>
          </Link>
        ))}
      </section>
    </div>
  );
}
