import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "./api";
import { useI18n } from "./i18n";
import { useSession } from "./session";
import { Avatar } from "./ui";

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
  return (
    <main className="r-page" style={{ maxWidth: 1200 }}>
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
                <tr key={c.id}>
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
                  <td style={{ ...td, fontVariantNumeric: "tabular-nums" }}>{c.enquiries}</td>
                  <td style={{ ...td, fontVariantNumeric: "tabular-nums" }}>{c.won}</td>
                  <td style={{ ...td, color: "var(--color-muted)" }} title={t("clients.revenueSoon")}>
                    —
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
    </main>
  );
}

const th = { padding: "12px 18px", fontWeight: 600 } as const;
const td = { padding: "14px 18px", verticalAlign: "middle" } as const;
