import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { formatMoney } from "@rally/shared";
import { api } from "./api";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { btn, input } from "./ui";

interface Entry {
  id: string;
  direction: "in" | "out";
  refund?: boolean;
  date: string;
  amountMinor: number;
  currency: string;
  method: string;
  eventId: string | null;
  party: string | null;
  detail: string;
  reference: string | null;
}
interface Total {
  currency: string;
  inMinor: number;
  outMinor: number;
  netMinor: number;
}
const METHODS = ["cash", "bank", "bkash", "nagad", "sslcommerz"] as const;
const td = { padding: "6px 8px", borderTop: "1px solid #eeebe3", fontSize: 14 } as const;
const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** The payments ledger (FR-10.8): money in from clients and out to vendors and expenses, with filters and CSV. */
export function Ledger() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const [f, setF] = useState({ from: "", to: "", eventId: "", client: "", method: "" });
  const query = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const list = useQuery({
    queryKey: ["ledger", query],
    queryFn: () => api<{ entries: Entry[]; totals: Total[] }>(`/ledger${query ? `?${query}` : ""}`, { token }),
    enabled: Boolean(token),
  });
  const events = useQuery({
    queryKey: ["events", session?.tenantId],
    queryFn: () => api<{ events: { id: string; name: string }[] }>("/events", { token }),
    enabled: Boolean(token),
  });
  const eventName = (id: string | null) => (id ? (events.data?.events.find((e) => e.id === id)?.name ?? "") : "");
  const entries = list.data?.entries ?? [];
  const money = (m: number, c: string) => formatMoney(m, c, lang);
  const method = (m: string) => t(`bill.m.${m}` as MessageKey);

  const exportCsv = () => {
    const head = ["date", "direction", "amount", "currency", "method", "event", "party", "detail", "reference"];
    const rows = entries.map((e) =>
      [
        e.date,
        e.refund ? "refund" : e.direction,
        (e.amountMinor / 100).toFixed(2),
        e.currency,
        e.method,
        eventName(e.eventId),
        e.party ?? "",
        e.detail,
        e.reference ?? "",
      ]
        .map(csvCell)
        .join(","),
    );
    const blob = new Blob([[head.join(","), ...rows].join("\n") + "\n"], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `rally-ledger${f.from ? `-${f.from}` : ""}${f.to ? `-to-${f.to}` : ""}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section className="r-card" style={{ padding: 20 }} aria-labelledby="fin-ledger">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <h2 id="fin-ledger" style={{ margin: 0, fontSize: 17 }}>
          {t("ledger.title")}
        </h2>
        <button type="button" style={btn} disabled={entries.length === 0} onClick={exportCsv}>
          {t("ledger.export")}
        </button>
      </div>
      <p style={{ margin: "4px 0 10px", fontSize: 13, color: "var(--color-muted)" }}>{t("ledger.hint")}</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          {t("ledger.from")}
          <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} style={input} />
        </label>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          {t("ledger.to")}
          <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} style={input} />
        </label>
        <select
          aria-label={t("ledger.event")}
          value={f.eventId}
          onChange={(e) => setF({ ...f, eventId: e.target.value })}
          style={input}
        >
          <option value="">{t("ledger.allEvents")}</option>
          {(events.data?.events ?? []).map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
        <input
          aria-label={t("ledger.client")}
          placeholder={t("ledger.client")}
          value={f.client}
          maxLength={120}
          onChange={(e) => setF({ ...f, client: e.target.value })}
          style={input}
        />
        <select
          aria-label={t("ledger.method")}
          value={f.method}
          onChange={(e) => setF({ ...f, method: e.target.value })}
          style={input}
        >
          <option value="">{t("ledger.allMethods")}</option>
          {METHODS.map((m) => (
            <option key={m} value={m}>
              {method(m)}
            </option>
          ))}
        </select>
      </div>
      {(list.data?.totals ?? []).map((x) => (
        <div
          key={x.currency}
          data-testid={`ledger-${x.currency}`}
          style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}
        >
          {(
            [
              ["ledger.in", x.inMinor, "#1e8e3e"],
              ["ledger.out", x.outMinor, "#b3261e"],
              ["ledger.net", x.netMinor, undefined],
            ] as const
          ).map(([k, v, c]) => (
            <div key={k} style={{ flex: "1 1 140px", padding: "8px 10px", borderRadius: 8, background: "#f3f1ea" }}>
              <div style={{ fontSize: 12, color: "var(--color-muted)" }}>{t(k)}</div>
              <b style={{ color: c }}>{money(v, x.currency)}</b>
            </div>
          ))}
        </div>
      ))}
      {entries.length === 0 ? (
        <p style={{ margin: 0, fontSize: 14 }}>{list.isLoading ? "…" : t("ledger.empty")}</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="r-stack" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left", fontSize: 12, color: "var(--color-muted)" }}>
                <th style={td}>{t("ledger.date")}</th>
                <th style={td}>{t("ledger.what")}</th>
                <th style={td}>{t("ledger.event")}</th>
                <th style={td}>{t("ledger.method")}</th>
                <th style={{ ...td, textAlign: "right" }}>{t("ledger.amount")}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={`${e.direction}-${e.id}`}>
                  <td style={{ ...td, whiteSpace: "nowrap" }}>{e.date}</td>
                  <td style={td}>
                    <b>{e.party ?? "—"}</b> · {e.refund ? `${t("inv.refunded")} · ` : ""}
                    {e.detail}
                    {e.reference ? <small style={{ color: "var(--color-muted)" }}> · {e.reference}</small> : null}
                  </td>
                  <td style={td}>{eventName(e.eventId) || "—"}</td>
                  <td style={td}>{method(e.method)}</td>
                  <td
                    style={{
                      ...td,
                      textAlign: "right",
                      whiteSpace: "nowrap",
                      fontWeight: 650,
                      color: e.direction === "in" && !e.refund ? "#1e8e3e" : "#b3261e",
                    }}
                  >
                    {e.direction === "in" && !e.refund ? "+" : "−"}
                    {money(Math.abs(e.amountMinor), e.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
