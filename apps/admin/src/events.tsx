import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { formatMoney, toMinor } from "@rally/shared";
import { api } from "./api";
import { EventVendors } from "./vendors";
import type { Invoice } from "./finance";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { btn, field, input, primaryBtn, StagePill } from "./ui";

type Status = "planning" | "confirmed" | "live" | "completed" | "closed" | "cancelled";
export interface RallyEvent {
  id: string;
  quoteId: string | null;
  leadId: string | null;
  name: string;
  type: string;
  startDate: string | null;
  venue: string | null;
  clientName: string;
  clientPhone: string | null;
  clientEmail?: string | null;
  endDate?: string | null;
  notes?: string | null;
  version?: number;
  guests: number;
  status: Status;
  nextStatuses: Status[];
  currency: string;
  revenueMinor: number;
  budgetMinor: number;
}
const COLOR: Record<Status, string> = {
  planning: "new",
  confirmed: "won",
  live: "quoted",
  completed: "contacted",
  closed: "qualified",
  cancelled: "lost",
};

/** FR-6.1: every event, soonest first. */
export function EventsPage() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const navigate = useNavigate();
  const list = useQuery({
    queryKey: ["events", session?.tenantId],
    queryFn: () => api<{ events: RallyEvent[] }>("/events", { token: session?.accessToken ?? "" }),
    enabled: Boolean(session?.accessToken),
  });
  const rows = list.data?.events ?? [];
  return (
    <main className="r-page">
      <header>
        <h1 style={{ fontFamily: "var(--font-heading)", margin: 0 }}>{t("nav.events")}</h1>
      </header>
      {rows.length === 0 ? (
        <p className="r-card" style={{ padding: 20 }}>
          {list.isLoading ? "…" : t("ev.empty")}
        </p>
      ) : (
        <table className="r-card" style={{ width: "100%", borderCollapse: "collapse" }}>
          <tbody>
            {rows.map((e) => (
              <tr
                key={e.id}
                style={{ cursor: "pointer", borderBottom: "1px solid #eee" }}
                onClick={() => void navigate({ to: "/events/$eventId", params: { eventId: e.id } })}
              >
                <td style={td}>{e.startDate ?? "—"}</td>
                <td style={td}>
                  <div style={{ fontWeight: 650 }}>{e.name}</div>
                  <div style={{ fontSize: 13, color: "var(--color-muted)" }}>
                    {e.clientName} · {e.guests} {t("inbox.guests")}
                  </div>
                </td>
                <td style={td}>
                  <StagePill stage={COLOR[e.status]} label={t(`ev.st.${e.status}` as MessageKey)} />
                </td>
                <td style={{ ...td, textAlign: "right" }}>{formatMoney(e.revenueMinor, e.currency, lang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
const td = { padding: "12px 14px", verticalAlign: "top" } as const;

/** One event: status, money at a glance, and its invoices. */
export function EventPage() {
  const { eventId } = useParams({ strict: false }) as { eventId: string };
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const ev = useQuery({
    queryKey: ["event", eventId],
    queryFn: () => api<RallyEvent>(`/events/${eventId}`, { token }),
  });
  const quoteId = ev.data?.quoteId;
  const expenses = useQuery({
    queryKey: ["expenses", eventId],
    queryFn: () => api<{ expenses: Expense[]; totalMinor: number }>(`/expenses?eventId=${eventId}`, { token }),
    enabled: Boolean(token),
  });
  const spent = expenses.data?.totalMinor ?? 0;
  const invoices = useQuery({
    queryKey: ["invoices", "quote", quoteId],
    queryFn: () => api<{ invoices: Invoice[] }>(`/invoices?quoteId=${quoteId}`, { token }),
    enabled: Boolean(quoteId),
  });
  const move = useMutation({
    mutationFn: (status: Status) => api<RallyEvent>(`/events/${eventId}/status`, { token, body: { status } }),
    onSuccess: (r) => {
      qc.setQueryData(["event", eventId], r);
      void qc.invalidateQueries({ queryKey: ["events"] });
    },
  });
  const [edit, setEdit] = useState<{ startDate: string; venue: string; guests: string } | null>(null);
  const save = useMutation({
    mutationFn: (f: { startDate: string; venue: string; guests: string }) => {
      const cur = ev.data!;
      return api<RallyEvent>(`/events/${eventId}`, {
        token,
        method: "PUT",
        body: {
          name: cur.name,
          type: cur.type,
          startDate: f.startDate || null,
          endDate: f.startDate || null,
          venue: f.venue || null,
          clientName: cur.clientName,
          clientPhone: cur.clientPhone,
          clientEmail: cur.clientEmail ?? null,
          guests: Number(f.guests) || 0,
          notes: cur.notes ?? null,
          version: cur.version,
        },
      });
    },
    onSuccess: (r) => {
      qc.setQueryData(["event", eventId], r);
      void qc.invalidateQueries({ queryKey: ["events"] });
      setEdit(null);
    },
  });
  const e = ev.data;
  if (!e) return <main className="r-page">…</main>;
  const money = (m: number) => formatMoney(m, e.currency, lang);
  const paid = (invoices.data?.invoices ?? []).reduce((a, i) => a + i.paidMinor, 0);
  return (
    <main className="r-page">
      <header>
        <div>
          <p className="r-sub" style={{ margin: 0 }}>
            {t(`ev.type.${e.type}` as MessageKey)} ·{" "}
            <StagePill stage={COLOR[e.status]} label={t(`ev.st.${e.status}` as MessageKey)} />
          </p>
          <h1 style={{ fontFamily: "var(--font-heading)", margin: "6px 0 0" }}>{e.name}</h1>
          <p style={{ margin: "4px 0 0" }}>
            {e.startDate ?? t("ev.noDate")} · {e.clientName}
            {e.clientPhone ? ` · ${e.clientPhone}` : ""} · {e.guests} {t("inbox.guests")}
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {e.nextStatuses.map((s) => (
            <button
              key={s}
              type="button"
              style={s === "cancelled" ? btn : primaryBtn}
              disabled={move.isPending}
              onClick={() => (s !== "cancelled" || window.confirm(t("ev.cancelSure"))) && move.mutate(s)}
            >
              {t(`ev.to.${s}` as MessageKey)}
            </button>
          ))}
        </div>
      </header>
      <section className="r-card" style={{ padding: 14 }}>
        {edit ? (
          <form
            style={{ display: "grid", gridTemplateColumns: "1fr 2fr 1fr auto", gap: 10, alignItems: "end" }}
            onSubmit={(x) => {
              x.preventDefault();
              save.mutate(edit);
            }}
          >
            <label style={field}>
              {t("ev.date")}
              <input
                type="date"
                value={edit.startDate}
                onChange={(x) => setEdit({ ...edit, startDate: x.target.value })}
                style={input}
              />
            </label>
            <label style={field}>
              {t("ev.venue")}
              <input
                value={edit.venue}
                maxLength={200}
                onChange={(x) => setEdit({ ...edit, venue: x.target.value })}
                style={input}
              />
            </label>
            <label style={field}>
              {t("ev.guests")}
              <input
                inputMode="numeric"
                value={edit.guests}
                onChange={(x) => setEdit({ ...edit, guests: x.target.value })}
                style={input}
              />
            </label>
            <button type="submit" style={primaryBtn} disabled={save.isPending}>
              {t("cat.save")}
            </button>
          </form>
        ) : (
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <span>
              📍{" "}
              {e.venue ? (
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.venue)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {e.venue}
                </a>
              ) : (
                t("ev.noVenue")
              )}
            </span>
            <button
              type="button"
              style={btn}
              onClick={() => setEdit({ startDate: e.startDate ?? "", venue: e.venue ?? "", guests: String(e.guests) })}
            >
              {t("ev.edit")}
            </button>
          </div>
        )}
        {save.error && <p style={{ color: "#b3261e", margin: "8px 0 0" }}>{save.error.message}</p>}
      </section>
      <Checklist eventId={eventId} />
      <EventVendors eventId={eventId} currency={e.currency} />
      <Expenses eventId={eventId} currency={e.currency} />
      {e.status === "planning" && (
        <p className="r-card" style={{ padding: 14 }}>
          {t("ev.waitingDeposit")}
        </p>
      )}
      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
        {[
          ["ev.revenue", e.revenueMinor],
          ["ev.collected", paid],
          ["ev.budget", e.budgetMinor],
          ["ev.spent", spent],
          // Profit and loss (FR-11.5): the price less the budget, or less what was spent once that's more.
          ["ev.margin", e.revenueMinor - Math.max(e.budgetMinor, spent)],
        ].map(([k, v]) => (
          <div key={k as string} className="r-card" style={{ padding: 14 }}>
            <div style={{ fontSize: 13, color: "var(--color-muted)" }}>{t(k as MessageKey)}</div>
            <div style={{ fontSize: 20, fontWeight: 700 }} data-testid={k as string}>
              {money(v as number)}
            </div>
          </div>
        ))}
      </section>
      <section className="r-card" style={{ padding: 14 }}>
        <h2 style={{ fontSize: 16, marginTop: 0 }}>{t("inv.title")}</h2>
        {(invoices.data?.invoices ?? []).map((i) => (
          <div key={i.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0" }}>
            <span>
              <b>{i.number}</b> · {i.title} · {t("inv.due")} {i.dueDate} ·{" "}
              {t(`inv.st.${i.overdue ? "overdue" : i.status}` as MessageKey)}
            </span>
            <span>{money(i.totalMinor)}</span>
          </div>
        ))}
        <p style={{ marginBottom: 0 }}>
          <Link to={"/finance" as "/"}>{t("ev.toFinance")}</Link>
          {e.quoteId && (
            <>
              {" · "}
              <Link to="/quotes/$quoteId" params={{ quoteId: e.quoteId }}>
                {t("ev.toQuote")}
              </Link>
            </>
          )}
        </p>
      </section>
    </main>
  );
}

export type Task = {
  id: string;
  eventId: string;
  eventName: string;
  title: string;
  dueDate: string | null;
  done: boolean;
};

/** The event's checklist (FR-6.4): tick tasks off, add your own. Overdue ones show in red. */
function Checklist({ eventId }: { eventId: string }) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const key = ["tasks", eventId];
  const tasks = useQuery({
    queryKey: key,
    queryFn: () => api<{ tasks: Task[] }>(`/events/${eventId}/tasks`, { token }),
    enabled: Boolean(token),
  });
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const done = () => void qc.invalidateQueries({ queryKey: key });
  const save = useMutation({
    mutationFn: (v: { id?: string; body: object }) =>
      api(`/events/${eventId}/tasks${v.id ? `/${v.id}` : ""}`, { token, method: v.id ? "PUT" : "POST", body: v.body }),
    onSuccess: done,
  });
  const today = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
  const list = tasks.data?.tasks ?? [];
  const left = list.filter((x) => !x.done).length;
  const when = (d: string) =>
    new Date(`${d}T00:00:00`).toLocaleDateString(lang === "bn" ? "bn-BD" : "en-GB", { day: "numeric", month: "short" });
  return (
    <section className="r-card" style={{ padding: 14 }} aria-labelledby="checklist">
      <h2 id="checklist" style={{ margin: "0 0 8px", fontSize: 17 }}>
        {t("task.title")} · {left}/{list.length}
      </h2>
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {list.map((x) => (
          <li key={x.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "5px 0" }}>
            <input
              type="checkbox"
              aria-label={x.title}
              checked={x.done}
              onChange={(ev) => save.mutate({ id: x.id, body: { done: ev.target.checked } })}
            />
            <span style={{ flex: 1, textDecoration: x.done ? "line-through" : "none", opacity: x.done ? 0.6 : 1 }}>
              {x.title}
            </span>
            {x.dueDate && (
              <small
                style={{
                  color: !x.done && x.dueDate < today ? "#b3261e" : "var(--color-muted)",
                  fontWeight: !x.done && x.dueDate < today ? 600 : 400,
                }}
              >
                {when(x.dueDate)}
              </small>
            )}
          </li>
        ))}
      </ul>
      <form
        style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!title.trim()) return;
          save.mutate({ body: { title, dueDate: due || null } }, { onSuccess: () => (setTitle(""), setDue("")) });
        }}
      >
        <input
          aria-label={t("task.new")}
          placeholder={t("task.new")}
          value={title}
          maxLength={200}
          onChange={(ev) => setTitle(ev.target.value)}
          style={{ ...input, flex: "1 1 220px" }}
        />
        <input
          type="date"
          aria-label={t("task.due")}
          value={due}
          onChange={(ev) => setDue(ev.target.value)}
          style={input}
        />
        <button type="submit" style={btn} disabled={save.isPending}>
          {t("task.add")}
        </button>
      </form>
      {save.error && <p style={{ color: "#b3261e" }}>{save.error.message}</p>}
    </section>
  );
}

type Expense = {
  id: string;
  description: string;
  paidTo: string | null;
  amountMinor: number;
  currency: string;
  method: string;
  paidOn: string;
};

/** Money paid out for the event (FR-11.1). Its total feeds the event's profit. */
function Expenses({ eventId, currency }: { eventId: string; currency: string }) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const key = ["expenses", eventId];
  const list = useQuery({
    queryKey: key,
    queryFn: () => api<{ expenses: Expense[]; totalMinor: number }>(`/expenses?eventId=${eventId}`, { token }),
    enabled: Boolean(token),
  });
  const today = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
  const blank = { description: "", paidTo: "", amount: "", method: "cash", paidOn: today };
  const [f, setF] = useState(blank);
  const done = () => void qc.invalidateQueries({ queryKey: key });
  const add = useMutation({
    mutationFn: () =>
      api("/expenses", {
        token,
        body: {
          eventId,
          description: f.description,
          paidTo: f.paidTo || null,
          amountMinor: toMinor(f.amount || "0", currency),
          currency,
          method: f.method,
          paidOn: f.paidOn,
        },
      }),
    onSuccess: () => {
      setF(blank);
      done();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/expenses/${id}`, { token, method: "DELETE" }),
    onSuccess: done,
  });
  const money = (m: number) => formatMoney(m, currency, lang);
  return (
    <section className="r-card" style={{ padding: 14 }} aria-labelledby="ev-expenses">
      <h2 id="ev-expenses" style={{ margin: "0 0 8px", fontSize: 17 }}>
        {t("exp.title")} · {money(list.data?.totalMinor ?? 0)}
      </h2>
      {list.data?.expenses.map((x) => (
        <div key={x.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "5px 0" }}>
          <span style={{ flex: 1 }}>
            {x.description}
            {x.paidTo ? ` · ${x.paidTo}` : ""} <small>· {x.paidOn}</small>
          </span>
          <span style={{ fontVariantNumeric: "tabular-nums" }}>{money(x.amountMinor)}</span>
          <button
            type="button"
            style={btn}
            aria-label={`${t("exp.delete")}: ${x.description}`}
            onClick={() => window.confirm(t("exp.deleteAsk")) && remove.mutate(x.id)}
          >
            ✕
          </button>
        </div>
      ))}
      <form
        style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}
        onSubmit={(ev) => {
          ev.preventDefault();
          if (f.description.trim() && f.amount) add.mutate();
        }}
      >
        <input
          aria-label={t("exp.what")}
          placeholder={t("exp.what")}
          maxLength={200}
          value={f.description}
          onChange={(ev) => setF({ ...f, description: ev.target.value })}
          style={{ ...input, flex: "2 1 180px" }}
        />
        <input
          aria-label={t("exp.to")}
          placeholder={t("exp.to")}
          maxLength={160}
          value={f.paidTo}
          onChange={(ev) => setF({ ...f, paidTo: ev.target.value })}
          style={{ ...input, flex: "1 1 140px" }}
        />
        <input
          aria-label={t("exp.amount")}
          placeholder={t("exp.amount")}
          inputMode="decimal"
          value={f.amount}
          onChange={(ev) => setF({ ...f, amount: ev.target.value })}
          style={{ ...input, width: 120 }}
        />
        <select
          aria-label={t("exp.method")}
          value={f.method}
          onChange={(ev) => setF({ ...f, method: ev.target.value })}
          style={input}
        >
          <option value="cash">{t("exp.cash")}</option>
          <option value="bkash">bKash</option>
          <option value="nagad">Nagad</option>
          <option value="bank">{t("exp.bank")}</option>
        </select>
        <input
          type="date"
          aria-label={t("exp.date")}
          value={f.paidOn}
          onChange={(ev) => setF({ ...f, paidOn: ev.target.value })}
          style={input}
        />
        <button type="submit" style={btn} disabled={add.isPending}>
          {t("exp.add")}
        </button>
      </form>
      {(add.error ?? remove.error) && <p style={{ color: "#b3261e" }}>{(add.error ?? remove.error)!.message}</p>}
    </section>
  );
}
