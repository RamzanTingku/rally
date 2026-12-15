import { EventGuests } from "./guests";
import { EventDocuments } from "./documents";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { formatMoney, fromMinor, toMinor } from "@rally/shared";
import { api } from "./api";
import { RunSheetButton } from "./run-sheet";
import { EventVendors } from "./vendors";
import { EventBills } from "./bills";
import { EventAgenda } from "./agenda";
import { EventTickets } from "./tickets";
import type { Invoice } from "./finance";
import { askText, askYes } from "./question";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { ReceiptReader, useAiOn } from "./ai";
import { btn, field, input, primaryBtn, StagePill } from "./ui";

type Status = "planning" | "confirmed" | "live" | "completed" | "closed" | "cancelled";
/** A warning that spending reached 80% or 100% of an event's budget (FR-11.3). */
export interface BudgetAlert {
  threshold: number;
  spentMinor: number;
  budgetMinor: number;
  at: string;
}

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
  /** The VAT inside revenueMinor: not the agency's money. */
  vatMinor?: number;
  budgetMinor: number;
  budgetAlerts?: BudgetAlert[];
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
const td = { padding: "14px 20px", verticalAlign: "top" } as const;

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
    queryKey: ["invoices", "event", eventId, quoteId],
    queryFn: () =>
      api<{ invoices: Invoice[] }>(`/invoices?eventId=${eventId}${quoteId ? `&quoteId=${quoteId}` : ""}`, { token }),
    enabled: Boolean(token),
  });
  const move = useMutation({
    mutationFn: (status: Status) => api<RallyEvent>(`/events/${eventId}/status`, { token, body: { status } }),
    onSuccess: (r) => {
      qc.setQueryData(["event", eventId], r);
      void qc.invalidateQueries({ queryKey: ["events"] });
    },
  });
  const [edit, setEdit] = useState<{ startDate: string; venue: string; guests: string; budget: string } | null>(null);
  const save = useMutation({
    mutationFn: (f: { startDate: string; venue: string; guests: string; budget: string }) => {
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
          budgetMinor: Math.max(0, Math.round(Number(f.budget || 0) * 100)) || 0,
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
          <RunSheetButton event={e} />
          {e.nextStatuses.map((s) => (
            <button
              key={s}
              type="button"
              style={s === "cancelled" ? btn : primaryBtn}
              disabled={move.isPending}
              onClick={async () => (s !== "cancelled" || (await askYes(t("ev.cancelSure")))) && move.mutate(s)}
            >
              {t(`ev.to.${s}` as MessageKey)}
            </button>
          ))}
        </div>
      </header>
      <section className="r-card" style={{ padding: 20 }}>
        {edit ? (
          <form
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 170px), 1fr))",
              gap: 10,
              alignItems: "end",
            }}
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
            <label style={field}>
              {t("ev.budgetField")}
              <input
                inputMode="decimal"
                value={edit.budget}
                onChange={(x) => setEdit({ ...edit, budget: x.target.value })}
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
              onClick={() =>
                setEdit({
                  startDate: e.startDate ?? "",
                  venue: e.venue ?? "",
                  guests: String(e.guests),
                  budget: String(e.budgetMinor / 100),
                })
              }
            >
              {t("ev.edit")}
            </button>
          </div>
        )}
        {save.error && <p style={{ color: "#b3261e", margin: "8px 0 0" }}>{save.error.message}</p>}
      </section>
      <EventAgenda eventId={eventId} startDate={e.startDate} />
      <Checklist eventId={eventId} />
      <EventGuests eventId={eventId} eventName={e.name} />
      <EventTickets eventId={eventId} currency={e.currency} />
      <EventVendors eventId={eventId} currency={e.currency} />
      <EventBills eventId={eventId} currency={e.currency} />
      <EventDocuments eventId={eventId} />
      <Expenses eventId={eventId} currency={e.currency} clientName={e.clientName} />
      {e.status === "planning" && (
        <p className="r-card" style={{ padding: 20 }}>
          {t("ev.waitingDeposit")}
        </p>
      )}
      <BudgetBar budget={e.budgetMinor} spent={spent} alerts={e.budgetAlerts ?? []} money={money} />
      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
        {[
          ["ev.revenue", e.revenueMinor],
          ["ev.collected", paid],
          ["ev.budget", e.budgetMinor],
          ["ev.spent", spent],
          // Profit and loss (FR-11.5): the price without VAT, less the budget, or less what was spent once that's more.
          ["ev.margin", e.revenueMinor - (e.vatMinor ?? 0) - Math.max(e.budgetMinor, spent)],
        ].map(([k, v]) => (
          <div key={k as string} className="r-card" style={{ padding: 20 }}>
            <div style={{ fontSize: 13, color: "var(--color-muted)" }}>{t(k as MessageKey)}</div>
            <div style={{ fontSize: 20, fontWeight: 700 }} data-testid={k as string}>
              {money(v as number)}
            </div>
          </div>
        ))}
      </section>
      <section className="r-card" style={{ padding: 20 }}>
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
    <section className="r-card" style={{ padding: 20 }} aria-labelledby="checklist">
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
  status?: "submitted" | "approved" | "rejected";
  reviewComment?: string | null;
  mine?: boolean;
  canReview?: boolean;
  paidPersonally?: boolean;
  splitGroup?: string | null;
  rebillable?: boolean;
  rebilledInvoiceId?: string | null;
};

/**
 * Money paid out for the event (FR-11.1). Its total feeds the event's profit. An expense can be split
 * evenly with other events, or charged on to the client on a new invoice (FR-11.5).
 */
function Expenses({ eventId, currency, clientName }: { eventId: string; currency: string; clientName: string }) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const key = ["expenses", eventId];
  const list = useQuery({
    queryKey: key,
    queryFn: () =>
      api<{ expenses: Expense[]; totalMinor: number; waitingMinor?: number }>(`/expenses?eventId=${eventId}`, {
        token,
      }),
    enabled: Boolean(token),
  });
  const today = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
  const blank = {
    description: "",
    paidTo: "",
    amount: "",
    method: "cash",
    paidOn: today,
    paidPersonally: false,
    rebillable: false,
    splitWith: [] as string[],
  };
  const [f, setF] = useState(blank);
  const others = useQuery({
    queryKey: ["events", session?.tenantId],
    queryFn: () => api<{ events: { id: string; name: string; status: string }[] }>("/events", { token }),
    enabled: Boolean(token),
  });
  const splitChoices = (others.data?.events ?? []).filter((x) => x.id !== eventId && x.status !== "cancelled");
  const toBill = (list.data?.expenses ?? []).filter(
    (x) => x.rebillable && x.status === "approved" && !x.rebilledInvoiceId,
  );
  const navigate = useNavigate();
  const bill = useMutation({
    mutationFn: () =>
      api<{ id: string }>("/invoices", {
        token,
        body: {
          clientName,
          title: t("exp.billTitle"),
          dueDate: new Date(Date.now() + 6 * 3_600_000 + 7 * 86_400_000).toISOString().slice(0, 10),
          currency,
          eventId,
          lines: [],
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ["invoices"] });
      void navigate({ to: "/finance" as "/" });
    },
  });
  // FR-11.2: the recorder fixes a rejected or waiting expense and sends it again.
  const [fixing, setFixing] = useState<string | null>(null);
  const aiOn = useAiOn();
  const done = () => {
    void qc.invalidateQueries({ queryKey: key });
    // A budget warning is written once the events service hears of the expense: look again shortly after.
    for (const ms of [1_500, 5_000]) setTimeout(() => void qc.invalidateQueries({ queryKey: ["event", eventId] }), ms);
  };
  const add = useMutation({
    mutationFn: () =>
      api(fixing ? `/expenses/${fixing}` : "/expenses", {
        token,
        ...(fixing ? { method: "PUT" } : {}),
        body: {
          eventId,
          description: f.description,
          paidTo: f.paidTo || null,
          amountMinor: toMinor(f.amount || "0", currency),
          currency,
          method: f.method,
          paidOn: f.paidOn,
          paidPersonally: f.paidPersonally,
          ...(fixing ? {} : { rebillable: f.rebillable, splitWith: f.splitWith }),
        },
      }),
    onSuccess: () => {
      setF(blank);
      setFixing(null);
      done();
    },
  });
  const review = useMutation({
    mutationFn: ({ id, comment }: { id: string; comment?: string }) =>
      api(`/expenses/${id}/${comment === undefined ? "approve" : "reject"}`, {
        token,
        ...(comment === undefined ? { method: "POST" } : { body: { comment } }),
      }),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/expenses/${id}`, { token, method: "DELETE" }),
    onSuccess: done,
  });
  const money = (m: number) => formatMoney(m, currency, lang);
  return (
    <section className="r-card" style={{ padding: 20 }} aria-labelledby="ev-expenses">
      <h2 id="ev-expenses" style={{ margin: "0 0 8px", fontSize: 17 }}>
        {t("exp.title")} · {money(list.data?.totalMinor ?? 0)}
        {(list.data?.waitingMinor ?? 0) > 0 && (
          <small style={{ fontWeight: 400, color: "#a05a00" }}>
            {" "}
            · {t("exp.waitingTotal").replace("{amount}", money(list.data!.waitingMinor!))}
          </small>
        )}
      </h2>
      {list.data?.expenses.map((x) => (
        <div key={x.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "5px 0" }}>
          <span style={{ flex: 1 }}>
            {x.description}
            {x.paidTo ? ` · ${x.paidTo}` : ""} <small>· {x.paidOn}</small>
            {x.paidPersonally && <small> · {t("exp.personal")}</small>}
            {x.splitGroup && <small> · {t("exp.splitPart")}</small>}
            {x.rebillable && <small> · {x.rebilledInvoiceId ? t("exp.onInvoice") : t("exp.toCharge")}</small>}
            {x.status === "submitted" && (
              <b style={{ marginLeft: 8, fontSize: 12, color: "#a05a00" }}>{t("exp.waiting")}</b>
            )}
            {x.status === "rejected" && (
              <b style={{ marginLeft: 8, fontSize: 12, color: "#b3261e" }}>
                {t("exp.rejected")}: {x.reviewComment}
              </b>
            )}
          </span>
          <span style={{ fontVariantNumeric: "tabular-nums" }}>{money(x.amountMinor)}</span>
          {x.canReview && (
            <>
              <button type="button" style={btn} onClick={() => review.mutate({ id: x.id })}>
                {t("exp.approve")}
              </button>
              <button
                type="button"
                style={btn}
                onClick={async () => {
                  const comment = (await askText(t("exp.rejectWhy")))?.trim();
                  if (comment) review.mutate({ id: x.id, comment });
                }}
              >
                {t("exp.reject")}
              </button>
            </>
          )}
          {x.mine && (x.status === "rejected" || x.status === "submitted") && (
            <button
              type="button"
              style={btn}
              onClick={() => {
                setFixing(x.id);
                setF({
                  description: x.description,
                  paidTo: x.paidTo ?? "",
                  amount: String(x.amountMinor / 100),
                  method: x.method,
                  paidOn: x.paidOn,
                  paidPersonally: x.paidPersonally ?? false,
                  rebillable: x.rebillable ?? false,
                  splitWith: [],
                });
              }}
            >
              {t("exp.fix")}
            </button>
          )}
          <button
            type="button"
            style={btn}
            aria-label={`${t("exp.delete")}: ${x.description}`}
            onClick={async () => (await askYes(t("exp.deleteAsk"))) && remove.mutate(x.id)}
          >
            ✕
          </button>
        </div>
      ))}
      {aiOn && (
        <ReceiptReader
          currency={currency}
          onRead={(r) =>
            setF((x) => ({
              ...x,
              description: r.description ?? x.description,
              paidTo: r.paidTo ?? x.paidTo,
              amount:
                r.amountMinor && (!r.currency || r.currency === currency) ? fromMinor(r.amountMinor, currency) : "",
              paidOn: r.paidOn ?? x.paidOn,
              method: r.method ?? x.method,
            }))
          }
        />
      )}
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
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          <input
            type="checkbox"
            checked={f.paidPersonally}
            onChange={(ev) => setF({ ...f, paidPersonally: ev.target.checked })}
          />
          {t("exp.paidMyself")}
        </label>
        {!fixing && (
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
            <input
              type="checkbox"
              checked={f.rebillable}
              onChange={(ev) => setF({ ...f, rebillable: ev.target.checked })}
            />
            {t("exp.chargeClient")}
          </label>
        )}
        {!fixing && splitChoices.length > 0 && (
          <details style={{ flexBasis: "100%", fontSize: 13 }}>
            <summary>
              {t("exp.splitWith")}
              {f.splitWith.length > 0 && ` (${f.splitWith.length})`}
            </summary>
            <p style={{ margin: "4px 0", color: "var(--color-muted)" }}>{t("exp.splitHelp")}</p>
            {splitChoices.map((x) => (
              <label key={x.id} style={{ display: "block" }}>
                <input
                  type="checkbox"
                  checked={f.splitWith.includes(x.id)}
                  onChange={(ev) =>
                    setF({
                      ...f,
                      splitWith: ev.target.checked ? [...f.splitWith, x.id] : f.splitWith.filter((id) => id !== x.id),
                    })
                  }
                />{" "}
                {x.name}
              </label>
            ))}
          </details>
        )}
        <button type="submit" style={btn} disabled={add.isPending}>
          {fixing ? t("exp.resend") : t("exp.add")}
        </button>
      </form>
      {toBill.length > 0 && (
        <p style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 0 }}>
          <span>{t("exp.toBill").replace("{amount}", money(toBill.reduce((a, x) => a + x.amountMinor, 0)))}</span>
          <button type="button" style={btn} disabled={bill.isPending} onClick={() => bill.mutate()}>
            {t("exp.bill")}
          </button>
        </p>
      )}
      {(add.error ?? remove.error ?? review.error ?? bill.error) && (
        <p style={{ color: "#b3261e" }}>{(add.error ?? remove.error ?? review.error ?? bill.error)!.message}</p>
      )}
    </section>
  );
}

/** Budget against spending (FR-11.3), with the warning sent when spending passed 80% or 100% of it. */
function BudgetBar({
  budget,
  spent,
  alerts,
  money,
}: {
  budget: number;
  spent: number;
  alerts: BudgetAlert[];
  money: (m: number) => string;
}) {
  const { t, lang } = useI18n();
  if (budget <= 0) return null;
  const pct = Math.round((spent / budget) * 100);
  const color = pct >= 100 ? "#b3261e" : pct >= 80 ? "#a05a00" : "#1e8e3e";
  const last = alerts[alerts.length - 1];
  const day = (iso: string) =>
    new Date(iso).toLocaleDateString(lang === "bn" ? "bn-BD" : "en-GB", { day: "numeric", month: "short" });
  return (
    <section className="r-card" style={{ padding: 20 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", fontSize: 14 }}>
        <b>{t("ev.budgetUse")}</b>
        <span data-testid="budget-use">
          {t("ev.budgetOf")
            .replace("{spent}", money(spent))
            .replace("{budget}", money(budget))
            .replace("{pct}", String(pct))}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={t("ev.budgetUse")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(pct, 100)}
        style={{
          position: "relative",
          height: 10,
          marginTop: 8,
          borderRadius: 999,
          overflow: "hidden",
          background: "var(--line, #e5e2da)",
        }}
      >
        <div style={{ width: `${Math.min(pct, 100)}%`, height: "100%", borderRadius: 999, background: color }} />
        <div style={{ position: "absolute", left: "80%", top: 0, bottom: 0, width: 2, background: "#fff" }} />
      </div>
      {last && (
        <p
          role="alert"
          style={{
            margin: "10px 0 0",
            fontSize: 14,
            fontWeight: 600,
            color: last.threshold >= 100 ? "#b3261e" : "#a05a00",
          }}
        >
          {(last.threshold >= 100 ? t("ev.budgetOver") : t("ev.budgetNear")).replace("{date}", day(last.at))}
        </p>
      )}
    </section>
  );
}
