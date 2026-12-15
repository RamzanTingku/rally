import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { formatMoney } from "@rally/shared";
import { api } from "./api";
import type { Invoice } from "./finance";
import { useI18n, type MessageKey } from "./i18n";
import { quoteNumber, type QuoteListItem } from "./quotes";
import { useSession } from "./session";
import { Avatar, backdrop, btn, panelBox } from "./ui";

/** Phones match on their last 10 digits, so 01911… and +8801911… are one client. */
const key = (phone: string | null) => (phone ?? "").replace(/\D/g, "").slice(-10);

interface Client {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  enquiries: number;
  won: number;
  lastEnquiryAt: string;
}

/** FR-4.1, first slice: everyone who has enquired, with their history at a glance. */
export function ClientsPage() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const locale = lang === "bn" ? "bn-BD" : "en-GB";
  const [q, setQ] = useState("");
  const query = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
  const clients = useQuery({
    queryKey: ["clients", session?.tenantId, query],
    queryFn: () => api<{ clients: Client[] }>(`/leads/contacts${query}`, { token: session?.accessToken ?? "" }),
    enabled: Boolean(session?.accessToken),
  });
  // Lifetime revenue: money received on each client's invoices.
  const invoices = useQuery({
    queryKey: ["invoices", session?.tenantId, ""],
    queryFn: () => api<{ invoices: Invoice[] }>("/invoices", { token: session?.accessToken ?? "" }),
    enabled: Boolean(session?.accessToken),
  });
  const revenue = new Map<string, number>();
  for (const i of invoices.data?.invoices ?? []) {
    const k = key(i.clientPhone ?? null);
    if (k) revenue.set(k, (revenue.get(k) ?? 0) + i.paidMinor);
  }
  const [open, setOpen] = useState<Client | null>(null);
  return (
    <main className="r-page">
      <header>
        <div>
          <h1 style={{ fontFamily: "var(--font-heading)" }}>{t("nav.clients")}</h1>
          <p className="r-sub">{t("clients.lead")}</p>
        </div>
      </header>
      <input
        type="search"
        aria-label={t("inbox.search")}
        placeholder={t("inbox.search")}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        style={{ height: 38, padding: "0 12px", minWidth: 280, font: "inherit", marginBottom: 12 }}
      />
      {clients.data?.clients.length === 0 && (
        <p className="r-card" style={{ padding: 20, color: "var(--color-muted)" }}>
          {t("clients.empty")}
        </p>
      )}
      {clients.data && clients.data.clients.length > 0 && (
        <div className="r-card" style={{ overflow: "hidden" }}>
          <table className="r-table">
            <thead>
              <tr>
                <th style={th}>{t("inbox.who")}</th>
                <th style={th}>{t("clients.enquiries")}</th>
                <th style={th}>{t("clients.won")}</th>
                <th style={th}>{t("clients.revenue")}</th>
                <th style={th}>{t("clients.last")}</th>
              </tr>
            </thead>
            <tbody>
              {clients.data.clients.map((c) => (
                <tr key={c.id} style={{ cursor: "pointer" }} onClick={() => setOpen(c)}>
                  <td style={td}>
                    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                      <Avatar name={c.name} size={36} />
                      <div>
                        <div style={{ fontWeight: 650 }}>{c.name}</div>
                        <a
                          className="r-phone"
                          href={`https://wa.me/${c.phone.replace(/^\+/, "")}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ fontSize: 13 }}
                        >
                          {c.phone}
                        </a>
                        {c.email && <span style={{ fontSize: 13, color: "var(--color-muted)" }}> · {c.email}</span>}
                      </div>
                    </div>
                  </td>
                  <td style={{ ...td, fontVariantNumeric: "tabular-nums" }} data-label={t("clients.enquiries")}>
                    {c.enquiries}
                  </td>
                  <td style={{ ...td, fontVariantNumeric: "tabular-nums" }} data-label={t("clients.won")}>
                    {c.won}
                  </td>
                  <td
                    style={{ ...td, fontVariantNumeric: "tabular-nums" }}
                    data-testid="client-revenue"
                    data-label={t("clients.revenue")}
                  >
                    {formatMoney(revenue.get(key(c.phone)) ?? 0, "BDT", lang)}
                  </td>
                  <td style={{ ...td, fontSize: 13, whiteSpace: "nowrap" }}>
                    {new Date(c.lastEnquiryAt).toLocaleDateString(locale, {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <ClientDialog client={open} onClose={() => setOpen(null)} />}
    </main>
  );
}

interface EventRow {
  id: string;
  name: string;
  startDate: string | null;
  status: string;
}

/** FR-4.1: one client with everything about them: quotes, events, invoices and lifetime revenue. */
function ClientDialog({ client, onClose }: { client: Client; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const phone = encodeURIComponent(client.phone);
  const opts = (k: string) => ({ queryKey: ["client", client.phone, k], enabled: Boolean(token) });
  const quotes = useQuery({
    ...opts("quotes"),
    queryFn: () => api<{ quotes: QuoteListItem[] }>(`/quotes?phone=${phone}`, { token }),
  });
  const events = useQuery({
    ...opts("events"),
    queryFn: () => api<{ events: EventRow[] }>(`/events?phone=${phone}`, { token }),
  });
  const invoices = useQuery({
    ...opts("invoices"),
    queryFn: () => api<{ invoices: Invoice[] }>(`/invoices?phone=${phone}`, { token }),
  });
  const money = (m: number) => formatMoney(m, "BDT", lang);
  const inv = invoices.data?.invoices ?? [];
  const paid = inv.reduce((a, i) => a + i.paidMinor, 0);
  const owed = inv.filter((i) => i.status !== "void").reduce((a, i) => a + i.balanceMinor, 0);
  const box = { padding: "10px 0", borderTop: "1px solid #eee" } as const;
  return (
    <div role="dialog" aria-modal="true" aria-label={client.name} style={backdrop} onClick={onClose}>
      <div style={{ ...panelBox, width: 600, display: "grid", gap: 8 }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ margin: 0 }}>{client.name}</h2>
        <p style={{ margin: 0, color: "var(--color-muted)" }}>
          {client.phone}
          {client.email ? ` · ${client.email}` : ""} · {client.enquiries} {t("clients.enquiries").toLowerCase()}
        </p>
        <p style={{ margin: 0, fontSize: 18 }}>
          {t("clients.lifetime")} <b data-testid="client-lifetime">{money(paid)}</b>
          {owed > 0 && (
            <span style={{ fontSize: 14, color: "var(--color-muted)" }}>
              {" "}
              · {t("inv.owed")} {money(owed)}
            </span>
          )}
        </p>
        <section style={box}>
          <b>{t("nav.quotes")}</b>
          {(quotes.data?.quotes ?? []).map((q) => (
            <div key={q.id}>
              <Link to="/quotes/$quoteId" params={{ quoteId: q.id }}>
                {quoteNumber(q.number, q.revision)}
              </Link>{" "}
              · {q.title} · {t(`quote.st.${q.status}` as MessageKey)} · {money(q.totalMinor)}
            </div>
          ))}
        </section>
        <section style={box}>
          <b>{t("nav.events")}</b>
          {(events.data?.events ?? []).map((e) => (
            <div key={e.id}>
              <Link to="/events/$eventId" params={{ eventId: e.id }}>
                {e.name}
              </Link>{" "}
              · {e.startDate ?? "—"} · {t(`ev.st.${e.status}` as MessageKey)}
            </div>
          ))}
        </section>
        <section style={box}>
          <b>{t("inv.title")}</b>
          {inv.map((i) => (
            <div key={i.id}>
              {i.number} · {i.title} · {t(`inv.st.${i.overdue ? "overdue" : i.status}` as MessageKey)} ·{" "}
              {money(i.totalMinor)}
            </div>
          ))}
        </section>
        <div style={{ textAlign: "right" }}>
          <button type="button" style={btn} onClick={onClose}>
            {t("pipeline.close")}
          </button>
        </div>
      </div>
    </div>
  );
}

const th = { padding: "12px 20px", fontWeight: 600 } as const;
const td = { padding: "14px 20px", verticalAlign: "middle" } as const;
