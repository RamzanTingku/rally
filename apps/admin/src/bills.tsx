import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { formatMoney, toMinor } from "@rally/shared";
import { api } from "./api";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { btn, input, primaryBtn } from "./ui";

interface Bill {
  id: string;
  bookingId: string;
  eventId: string;
  eventName: string;
  vendorName: string;
  what: string;
  reference: string | null;
  amountMinor: number;
  paidMinor: number;
  balanceMinor: number;
  currency: string;
  dueDate: string;
  status: "due" | "overdue" | "paid";
  daysLate: number;
  payments: { amountMinor: number; method: string; paidOn: string }[];
}
interface Aging {
  currency: string;
  notYetDue: number;
  late1to30: number;
  late31to60: number;
  late61to90: number;
  lateOver90: number;
  totalMinor: number;
}
const METHODS = ["cash", "bank", "bkash", "nagad"] as const;
const today = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
const STATUS_COLOR = { due: "#5d6b7a", overdue: "#b3261e", paid: "#1e8e3e" } as const;

function useBillActions(onPaid: () => void) {
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; amountMinor: number; method: string; paidOn: string }) =>
      api(`/bills/${v.id}/payments`, {
        token,
        body: { amountMinor: v.amountMinor, method: v.method, paidOn: v.paidOn },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["bills"] });
      onPaid();
    },
  });
}

/** One bill: what is owed, how late it is, and a form to pay all or part of it (FR-7.5). */
function BillRow({ b, showEvent, onPaid }: { b: Bill; showEvent: boolean; onPaid: () => void }) {
  const { t, lang } = useI18n();
  const money = (m: number) => formatMoney(m, b.currency, lang);
  const [paying, setPaying] = useState(false);
  const [f, setF] = useState({ amount: "", method: "cash", paidOn: today() });
  const pay = useBillActions(() => {
    setPaying(false);
    onPaid();
  });
  return (
    <div
      data-testid={`bill-${b.id}`}
      style={{
        padding: "8px 10px",
        borderRadius: 8,
        border: `1px solid ${b.status === "overdue" ? "#f1b8b3" : "var(--color-line, #e4e1d8)"}`,
        background: b.status === "overdue" ? "#fdf0ef" : "transparent",
        display: "grid",
        gap: 6,
      }}
    >
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "baseline" }}>
        <span style={{ flex: "1 1 220px" }}>
          <b>{b.vendorName}</b> · {b.what}
          {b.reference ? (
            <small>
              {" "}
              · {t("bill.ref")} {b.reference}
            </small>
          ) : null}
          {showEvent ? <small style={{ color: "var(--color-muted)" }}> · {b.eventName}</small> : null}
        </span>
        <span style={{ fontSize: 14 }}>
          {t("bill.due")} {b.dueDate}
        </span>
        <b style={{ color: STATUS_COLOR[b.status], fontSize: 14 }}>
          {b.status === "overdue"
            ? t("bill.late").replace("{n}", String(b.daysLate))
            : t(`bill.st.${b.status}` as MessageKey)}
        </b>
      </div>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 14, alignItems: "center" }}>
        <span>
          {t("bill.amount")}: {money(b.amountMinor)}
        </span>
        <span>
          {t("bill.paid")}: {money(b.paidMinor)}
        </span>
        <b>
          {t("bill.owed")}: {money(b.balanceMinor)}
        </b>
        {b.balanceMinor > 0 && !paying && (
          <button
            type="button"
            style={btn}
            onClick={() => {
              setF({ ...f, amount: String(b.balanceMinor / 100) });
              setPaying(true);
            }}
          >
            {t("bill.pay")}
          </button>
        )}
      </div>
      {paying && (
        <form
          style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
          onSubmit={(e) => {
            e.preventDefault();
            const amountMinor = toMinor(f.amount, b.currency) ?? 0;
            if (amountMinor > 0) pay.mutate({ id: b.id, amountMinor, method: f.method, paidOn: f.paidOn });
          }}
        >
          <input
            aria-label={`${t("bill.payAmount")}: ${b.vendorName}`}
            inputMode="decimal"
            value={f.amount}
            onChange={(e) => setF({ ...f, amount: e.target.value })}
            style={{ ...input, width: 130 }}
          />
          <select
            aria-label={t("bill.method")}
            value={f.method}
            onChange={(e) => setF({ ...f, method: e.target.value })}
            style={input}
          >
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {t(`bill.m.${m}` as MessageKey)}
              </option>
            ))}
          </select>
          <input
            aria-label={t("bill.paidOn")}
            type="date"
            value={f.paidOn}
            onChange={(e) => setF({ ...f, paidOn: e.target.value })}
            style={input}
          />
          <button type="submit" style={primaryBtn} disabled={pay.isPending}>
            {t("bill.record")}
          </button>
          <button type="button" style={btn} onClick={() => setPaying(false)}>
            {t("bill.cancel")}
          </button>
          {pay.isError && (
            <span role="alert" style={{ color: "#b3261e", fontSize: 13 }}>
              {pay.error.message}
            </span>
          )}
        </form>
      )}
      {b.payments.length > 0 && (
        <small style={{ color: "var(--color-muted)" }}>
          {b.payments
            .map((p) => `${p.paidOn}: ${money(p.amountMinor)} (${t(`bill.m.${p.method}` as MessageKey)})`)
            .join(" · ")}
        </small>
      )}
    </div>
  );
}

/** The event page's vendor bills: add a bill for a booking, pay it in parts (FR-7.5). */
export function EventBills({ eventId, currency }: { eventId: string; currency: string }) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["bills", eventId],
    queryFn: () => api<{ bills: Bill[]; aging: Aging[] }>(`/bills?eventId=${eventId}`, { token }),
    enabled: Boolean(token),
  });
  const bookings = useQuery({
    queryKey: ["bookings", eventId],
    queryFn: () =>
      api<{ bookings: { id: string; vendorName: string; service: string; amountMinor: number; status: string }[] }>(
        `/events/${eventId}/bookings`,
        { token },
      ),
    enabled: Boolean(token),
  });
  const open = (bookings.data?.bookings ?? []).filter((b) => b.status !== "cancelled");
  const [f, setF] = useState({ bookingId: "", amount: "", dueDate: today(), reference: "" });
  const add = useMutation({
    mutationFn: () =>
      api("/bills", {
        token,
        body: {
          bookingId: f.bookingId,
          amountMinor: toMinor(f.amount, currency) ?? 0,
          dueDate: f.dueDate,
          reference: f.reference || null,
        },
      }),
    onSuccess: () => {
      setF({ bookingId: "", amount: "", dueDate: today(), reference: "" });
      void qc.invalidateQueries({ queryKey: ["bills"] });
    },
  });
  // The payment reaches the event's expenses through the money service a moment later.
  const refreshSpend = () => {
    for (const ms of [1_500, 5_000])
      setTimeout(() => {
        void qc.invalidateQueries({ queryKey: ["expenses", eventId] });
        void qc.invalidateQueries({ queryKey: ["event", eventId] });
      }, ms);
  };
  const bills = list.data?.bills ?? [];
  const owed = bills.reduce((a, b) => a + b.balanceMinor, 0);
  return (
    <section className="r-card" style={{ padding: 20 }} aria-labelledby="ev-bills">
      <h2 id="ev-bills" style={{ margin: "0 0 4px", fontSize: 17 }}>
        {t("bill.title")}
      </h2>
      <p style={{ margin: "0 0 10px", fontSize: 14, color: "var(--color-muted)" }}>
        {bills.length === 0 ? t("bill.none") : `${t("bill.owed")}: ${formatMoney(owed, currency, lang)}`}
      </p>
      <div style={{ display: "grid", gap: 8 }}>
        {bills.map((b) => (
          <BillRow key={b.id} b={b} showEvent={false} onPaid={refreshSpend} />
        ))}
      </div>
      {open.length > 0 && (
        <form
          style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (f.bookingId && (toMinor(f.amount, currency) ?? 0) > 0) add.mutate();
          }}
        >
          <select
            aria-label={t("bill.booking")}
            value={f.bookingId}
            onChange={(e) => {
              const b = open.find((x) => x.id === e.target.value);
              setF({ ...f, bookingId: e.target.value, amount: b ? String(b.amountMinor / 100) : f.amount });
            }}
            style={input}
          >
            <option value="">{t("bill.booking")}</option>
            {open.map((b) => (
              <option key={b.id} value={b.id}>
                {b.vendorName}: {b.service}
              </option>
            ))}
          </select>
          <input
            aria-label={t("bill.amount")}
            placeholder={t("bill.amount")}
            inputMode="decimal"
            value={f.amount}
            onChange={(e) => setF({ ...f, amount: e.target.value })}
            style={{ ...input, width: 130 }}
          />
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 14 }}>
            {t("bill.due")}
            <input
              type="date"
              value={f.dueDate}
              onChange={(e) => setF({ ...f, dueDate: e.target.value })}
              style={input}
            />
          </label>
          <input
            aria-label={t("bill.ref")}
            placeholder={t("bill.refHint")}
            value={f.reference}
            maxLength={60}
            onChange={(e) => setF({ ...f, reference: e.target.value })}
            style={{ ...input, width: 150 }}
          />
          <button type="submit" style={primaryBtn} disabled={add.isPending}>
            {t("bill.add")}
          </button>
        </form>
      )}
    </section>
  );
}

/** Finance: every bill still owed, oldest first, and what is owed by how late it is (FR-7.5 aging). */
export function VendorBills() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const list = useQuery({
    queryKey: ["bills", "open"],
    queryFn: () => api<{ bills: Bill[]; aging: Aging[] }>("/bills?open=1", { token }),
    enabled: Boolean(token),
  });
  const bills = list.data?.bills ?? [];
  const buckets = ["notYetDue", "late1to30", "late31to60", "late61to90", "lateOver90"] as const;
  return (
    <section className="r-card" style={{ padding: 20 }} aria-labelledby="fin-bills">
      <h2 id="fin-bills" style={{ margin: "0 0 8px", fontSize: 17 }}>
        {t("bill.payables")}
      </h2>
      {(list.data?.aging ?? []).map((a) => (
        <div
          key={a.currency}
          data-testid={`aging-${a.currency}`}
          style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}
        >
          {buckets.map((k) => (
            <div
              key={k}
              style={{
                flex: "1 1 120px",
                padding: "8px 10px",
                borderRadius: 8,
                background: k === "notYetDue" ? "#f3f1ea" : a[k] > 0 ? "#fdf0ef" : "#f3f1ea",
              }}
            >
              <div style={{ fontSize: 12, color: "var(--color-muted)" }}>{t(`bill.age.${k}` as MessageKey)}</div>
              <b style={{ color: k !== "notYetDue" && a[k] > 0 ? "#b3261e" : undefined }}>
                {formatMoney(a[k], a.currency, lang)}
              </b>
            </div>
          ))}
          <div style={{ flex: "1 1 120px", padding: "8px 10px" }}>
            <div style={{ fontSize: 12, color: "var(--color-muted)" }}>{t("bill.owed")}</div>
            <b>{formatMoney(a.totalMinor, a.currency, lang)}</b>
          </div>
        </div>
      ))}
      {bills.length === 0 ? (
        <p style={{ margin: 0, fontSize: 14 }}>{list.isLoading ? "…" : t("bill.allPaid")}</p>
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {bills.map((b) => (
            <BillRow key={b.id} b={b} showEvent onPaid={() => undefined} />
          ))}
        </div>
      )}
    </section>
  );
}
