import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { formatMoney } from "@rally/shared";
import { api } from "./api";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { btn, input } from "./ui";

export interface AuditEntry {
  id: string;
  at: string;
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  summary: Record<string, unknown>;
}
interface Page {
  entries: AuditEntry[];
  actions: string[];
}

/** The API sends up to this many entries a page; a full page means there may be older ones. */
const PAGE = 500;
const td = { padding: "6px 8px", borderTop: "1px solid #eeebe3", fontSize: 14, verticalAlign: "top" } as const;
const csvCell = (v: string) => (/[",\n]/.test(v) || /^[=+\-@]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * The details worth reading from an entry's data: names, amounts, methods and notes. IDs are left out; they
 * mean nothing to a person and the entry already says what it is about.
 */
export function details(summary: Record<string, unknown>, money: (minor: number, currency: string) => string): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(summary)) {
    if (/Id$|^id$/.test(k) || v === null || v === undefined || v === "") continue;
    if (typeof v === "object" && v && "amountMinor" in v && "currency" in v) {
      const m = v as { amountMinor: number; currency: string };
      parts.push(money(Number(m.amountMinor), String(m.currency)));
    } else if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      parts.push(String(v));
    }
  }
  return parts.join(" · ");
}

/**
 * Settings → Audit log (FR-14.4): who did what and when, newest first, with filters and a CSV download.
 * The owner sees everything; finance sees the money entries (the API decides). Read-only by design.
 */
export function AuditLog({ role, people }: { role: string; people: { userId: string; name: string }[] }) {
  const { t, lang } = useI18n();
  const locale = lang === "bn" ? "bn-BD" : "en-GB";
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const [f, setF] = useState({ from: "", to: "", action: "", actorId: "" });
  const query = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const log = useInfiniteQuery({
    queryKey: ["audit-log", query],
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams(query);
      if (pageParam) qs.set("before", pageParam);
      const s = qs.toString();
      return api<Page>(`/audit-log${s ? `?${s}` : ""}`, { token });
    },
    getNextPageParam: (last) => (last.entries.length >= PAGE ? last.entries.at(-1)!.at : undefined),
    enabled: Boolean(token),
  });
  const entries = log.data?.pages.flatMap((p) => p.entries) ?? [];
  const actions = log.data?.pages[0]?.actions ?? [];
  const money = (m: number, c: string) => formatMoney(m, c, lang);
  const who = (id: string | null) =>
    id ? (people.find((p) => p.userId === id)?.name ?? id.slice(-6)) : t("audit.system");
  // An action added after this screen was written shows its plain name.
  const what = (a: string) => (t(`audit.a.${a}` as MessageKey) as string | undefined) ?? a;
  const when = (iso: string) =>
    new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" });

  const exportCsv = () => {
    const head = ["time", "person", "action", "item", "item id", "details"];
    const rows = entries.map((e) =>
      [e.at, who(e.actorId), what(e.action), e.entity, e.entityId ?? "", details(e.summary, money)]
        .map(csvCell)
        .join(","),
    );
    const blob = new Blob([[head.join(","), ...rows].join("\n") + "\n"], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `rally-audit-log${f.from ? `-${f.from}` : ""}${f.to ? `-to-${f.to}` : ""}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section className="r-card" style={{ padding: 20, marginTop: 16 }} aria-labelledby="set-audit">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <h2 id="set-audit" style={{ margin: 0, fontSize: 18 }}>
          {t("audit.title")}
        </h2>
        <button type="button" style={btn} disabled={entries.length === 0} onClick={exportCsv}>
          {t("audit.export")}
        </button>
      </div>
      <p style={{ margin: "4px 0 10px", fontSize: 13, color: "var(--color-muted)" }}>
        {t("audit.hint")} {role === "finance" ? t("audit.hintFinance") : ""}
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          {t("audit.from")}
          <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} style={input} />
        </label>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          {t("audit.to")}
          <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} style={input} />
        </label>
        <select
          aria-label={t("audit.action")}
          value={f.action}
          onChange={(e) => setF({ ...f, action: e.target.value })}
          style={input}
        >
          <option value="">{t("audit.allActions")}</option>
          {actions.map((a) => (
            <option key={a} value={a}>
              {what(a)}
            </option>
          ))}
        </select>
        <select
          aria-label={t("audit.person")}
          value={f.actorId}
          onChange={(e) => setF({ ...f, actorId: e.target.value })}
          style={input}
        >
          <option value="">{t("audit.everyone")}</option>
          {people.map((p) => (
            <option key={p.userId} value={p.userId}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      {log.isError ? (
        <p role="alert" style={{ margin: 0, color: "#b3261e" }}>
          {log.error.message}
        </p>
      ) : entries.length === 0 ? (
        <p style={{ margin: 0, fontSize: 14 }}>{log.isLoading ? "…" : t("audit.empty")}</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="r-stack" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left", fontSize: 12, color: "var(--color-muted)" }}>
                <th style={td}>{t("audit.when")}</th>
                <th style={td}>{t("audit.who")}</th>
                <th style={td}>{t("audit.what")}</th>
                <th style={td}>{t("audit.details")}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} data-testid="audit-entry">
                  <td style={{ ...td, whiteSpace: "nowrap" }}>{when(e.at)}</td>
                  <td style={td}>{who(e.actorId)}</td>
                  <td style={td}>
                    <b>{what(e.action)}</b>
                  </td>
                  <td style={{ ...td, color: "var(--color-muted)" }}>{details(e.summary, money) || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {log.hasNextPage && (
        <button
          type="button"
          style={{ ...btn, marginTop: 10 }}
          disabled={log.isFetchingNextPage}
          onClick={() => void log.fetchNextPage()}
        >
          {t("audit.more")}
        </button>
      )}
    </section>
  );
}
