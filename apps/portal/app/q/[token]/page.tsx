import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { formatMoney } from "@rally/shared";
import { loadQuote } from "../../../lib/quotes";
import { LanguageLink } from "../../language-link";

// A private link: never in search results, never cached.
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The client's quote by its private link (FR-4.5, FR-4.6). Rendered on the server; works in in-app browsers. */
export default async function QuotePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const q = await loadQuote(token);
  if (!q) notFound();
  const t = await getTranslations("quote");
  const lang = (await getLocale()) === "bn" ? "bn" : "en";
  const money = (m: number) => formatMoney(m, q.currency, lang);
  const date = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString(lang === "bn" ? "bn-BD" : "en-GB", {
      dateStyle: "long",
      timeZone: "UTC",
    });
  const sections = [...new Set(q.lines.map((l) => l.section ?? ""))];
  const qty = (l: (typeof q.lines)[number]) =>
    l.unit === "per_guest" ? t("guests", { n: q.guests }) : `${l.qtyMilli / 1000} × ${money(l.unitPriceMinor)}`;
  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: "24px 18px 48px" }}>
      <p style={{ margin: 0, color: "var(--color-muted)", fontWeight: 600 }}>
        {t("number", { n: String(q.number).padStart(4, "0") })}
      </p>
      <h1 style={{ fontFamily: "var(--font-heading)", margin: "4px 0 6px", fontSize: 30 }}>{q.title}</h1>
      <p style={{ marginTop: 0 }}>
        {t("for", { name: q.clientName })}
        {q.eventDate ? ` · ${date(q.eventDate)}` : ""} · {t("guests", { n: q.guests })}
      </p>
      {(q.expired || q.status === "expired") && (
        <p role="status" style={notice}>
          {t("expired")}
        </p>
      )}
      {q.status === "accepted" && (
        <p role="status" style={notice}>
          {t("accepted")}
        </p>
      )}

      {sections.map((s) => (
        <section key={s} style={{ marginTop: 20 }}>
          {s && <h2 style={{ fontSize: 16, margin: "0 0 8px" }}>{s}</h2>}
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {q.lines
              .filter((l) => (l.section ?? "") === s)
              .map((l, i) => (
                <li key={i} style={row}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{l.name}</div>
                    <div style={{ fontSize: 14, color: "var(--color-muted)" }}>
                      {l.unit === "per_guest" ? `${money(l.unitPriceMinor)} ${t("perGuest")} · ${qty(l)}` : qty(l)}
                    </div>
                    {l.description && <div style={{ fontSize: 14 }}>{l.description}</div>}
                  </div>
                  <div style={amount}>{money(l.amountMinor)}</div>
                </li>
              ))}
          </ul>
        </section>
      ))}

      <dl style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "8px 16px", marginTop: 24 }}>
        <dt>{t("subtotal")}</dt>
        <dd style={dd}>{money(q.subtotalMinor)}</dd>
        {q.discountMinor > 0 && (
          <>
            <dt>{t("discount")}</dt>
            <dd style={dd}>−{money(q.discountMinor)}</dd>
          </>
        )}
        <dt>{t("vat", { pct: q.vatBp / 100 })}</dt>
        <dd style={dd}>{money(q.vatMinor)}</dd>
        <dt style={{ fontWeight: 700, fontSize: 20 }}>{t("total")}</dt>
        <dd style={{ ...dd, fontWeight: 700, fontSize: 20 }}>{money(q.totalMinor)}</dd>
      </dl>
      <p style={{ color: "var(--color-muted)" }}>{t("validUntil", { date: date(q.validUntil) })}</p>
      {q.notes && (
        <section>
          <h2 style={{ fontSize: 16 }}>{t("notes")}</h2>
          <p style={{ whiteSpace: "pre-line" }}>{q.notes}</p>
        </section>
      )}
      {q.terms && (
        <section>
          <h2 style={{ fontSize: 16 }}>{t("terms")}</h2>
          <p style={{ whiteSpace: "pre-line" }}>{q.terms}</p>
        </section>
      )}
      <p style={{ fontSize: 14, color: "var(--color-muted)" }}>{t("next")}</p>
      <LanguageLink back={`/q/${token}`} />
    </main>
  );
}

const row = {
  display: "flex",
  justifyContent: "space-between",
  gap: 16,
  padding: "10px 0",
  borderBottom: "1px solid #e6e2d8",
} as const;
const amount = { fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", fontWeight: 600 } as const;
const dd = { margin: 0, textAlign: "right", fontVariantNumeric: "tabular-nums" } as const;
const notice = { padding: 12, borderRadius: 10, background: "#fbf7ea", border: "1px solid #e8d9a8" } as const;
