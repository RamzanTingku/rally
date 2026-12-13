import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "./api";
import { useI18n } from "./i18n";
import { useSession } from "./session";

export interface Lead {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  stage: string;
  channel: string;
  formTitle: string | null;
  answers: { eventType?: string; eventDate?: string; guests?: number; message?: string };
  lostReason?: string | null;
  createdAt: string;
}

const PORTAL = ((import.meta.env.VITE_PORTAL_URL as string | undefined) ?? "http://localhost:3001").replace(/\/+$/, "");
export const EVENT_LABELS: Record<string, { en: string; bn: string }> = {
  wedding: { en: "Wedding", bn: "বিয়ে" },
  holud: { en: "Gaye holud", bn: "গায়ে হলুদ" },
  corporate: { en: "Corporate event", bn: "কর্পোরেট ইভেন্ট" },
  birthday: { en: "Birthday", bn: "জন্মদিন" },
  other: { en: "Something else", bn: "অন্য কিছু" },
};

/** FR-3.11 (first slice): every enquiry, newest first. Checks every 5 s until the realtime ticket pushes them. */
export function InboxPage() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const leads = useQuery({
    queryKey: ["leads", session?.tenantId],
    queryFn: () => api<{ leads: Lead[] }>("/leads", { token: session?.accessToken ?? "" }),
    refetchInterval: 5000,
    enabled: Boolean(session?.accessToken),
  });
  const link = session?.agencySlug ? `${PORTAL}/${session.agencySlug}/f/enquiry` : null;
  const [copied, setCopied] = useState(false);
  const locale = lang === "bn" ? "bn-BD" : "en-GB";

  return (
    <main style={{ padding: "var(--space-6)", maxWidth: 1100 }}>
      <h1 style={{ fontFamily: "var(--font-heading)", margin: 0 }}>{t("nav.inbox")}</h1>
      <p style={{ color: "var(--color-muted)", marginTop: 6 }}>{t("inbox.lead")}</p>

      {link && (
        <section aria-label={t("inbox.share")} style={card}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>{t("inbox.share")}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              style={{ fontFamily: "var(--font-mono, monospace)", fontSize: 14 }}
            >
              {link}
            </a>
            <button
              type="button"
              style={small}
              onClick={() => {
                void navigator.clipboard?.writeText(link);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? t("inbox.copied") : t("inbox.copy")}
            </button>
            <a
              style={{ ...small, background: "#1e8e3e", color: "#fff", textDecoration: "none", border: 0 }}
              href={`https://wa.me/?text=${encodeURIComponent(link)}`}
              target="_blank"
              rel="noreferrer"
            >
              {t("inbox.whatsapp")}
            </a>
          </div>
        </section>
      )}

      {leads.isError && <p role="alert">{t("inbox.failed")}</p>}
      {leads.data && leads.data.leads.length === 0 && (
        <p style={{ ...card, color: "var(--color-muted)" }}>{t("inbox.empty")}</p>
      )}
      {leads.data && leads.data.leads.length > 0 && (
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            background: "#fff",
            borderRadius: 10,
            overflow: "hidden",
          }}
        >
          <thead>
            <tr style={{ textAlign: "left", fontSize: 13, color: "var(--color-muted)" }}>
              <th style={th}>{t("inbox.who")}</th>
              <th style={th}>{t("inbox.what")}</th>
              <th style={th}>{t("inbox.stage")}</th>
              <th style={th}>{t("inbox.when")}</th>
            </tr>
          </thead>
          <tbody>
            {leads.data.leads.map((l) => (
              <tr key={l.id} style={{ borderTop: "1px solid #ebe8e1" }}>
                <td style={td}>
                  <div style={{ fontWeight: 600 }}>{l.name}</div>
                  <div style={{ fontSize: 13, color: "var(--color-muted)" }}>
                    <a href={`https://wa.me/${l.phone.replace(/^\+/, "")}`} target="_blank" rel="noreferrer">
                      {l.phone}
                    </a>
                    {l.email ? ` · ${l.email}` : ""}
                  </div>
                </td>
                <td style={td}>
                  <div>
                    {(l.answers.eventType && EVENT_LABELS[l.answers.eventType]?.[lang]) ?? l.answers.eventType ?? "—"}
                  </div>
                  <div style={{ fontSize: 13, color: "var(--color-muted)" }}>
                    {[
                      l.answers.eventDate &&
                        new Date(l.answers.eventDate).toLocaleDateString(locale, {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        }),
                      l.answers.guests !== undefined && `${l.answers.guests} ${t("inbox.guests")}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {l.answers.message && <div style={{ fontSize: 13, marginTop: 4 }}>“{l.answers.message}”</div>}
                </td>
                <td style={td}>
                  <span
                    style={{
                      padding: "2px 8px",
                      borderRadius: 999,
                      background: "#e8eefc",
                      color: "#1f4fd1",
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    {l.stage === "new" ? t("inbox.new") : l.stage}
                  </span>
                </td>
                <td style={{ ...td, fontSize: 13, whiteSpace: "nowrap" }}>
                  {new Date(l.createdAt).toLocaleString(locale, {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}

const card = {
  background: "#fff",
  padding: 16,
  borderRadius: 10,
  margin: "16px 0",
  border: "1px solid #ebe8e1",
} as const;
const small = {
  padding: "6px 12px",
  borderRadius: 8,
  border: "1.5px solid #d8d5cc",
  background: "#fff",
  font: "inherit",
  fontSize: 14,
  fontWeight: 600,
  cursor: "pointer",
} as const;
const th = { padding: "10px 14px", fontWeight: 600 } as const;
const td = { padding: "12px 14px", verticalAlign: "top" } as const;
