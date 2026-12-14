import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PrintButton } from "./print-button";
import { payOnline, reportPaid } from "./actions";
import { formatMoney } from "@rally/shared";
import { loadAgenda, loadDocuments, loadInvoices, loadQuote, onlinePaymentAvailable } from "../../../lib/quotes";
import { LanguageLink } from "../../language-link";
import { LegalLinks } from "../../legal";
import { brandingFor, brandVars, contactLinks } from "../../../lib/branding";
import { BrandFooter, BrandLogo } from "../../brand";
import { acceptQuote, askForChanges } from "./actions";

// A private link: never in search results, never cached.
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The client's quote by its private link (FR-4.5, FR-4.6). Rendered on the server; works in in-app browsers. */
export default async function QuotePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ done?: string; error?: string; paid?: string }>;
}) {
  const { token } = await params;
  const { done, error, paid } = await searchParams;
  const q = await loadQuote(token);
  if (!q) notFound();
  const brand = await brandingFor(q.tenantId);

  const t = await getTranslations("quote");
  // Message on WhatsApp and Call (FR-5.6), with the booking named so the planner knows who it is.
  const contact = contactLinks(
    brand?.contactPhone,
    t("contactMessage", { n: String(q.number).padStart(4, "0"), title: q.title, name: q.clientName }),
  );
  const [invoices, canPayOnline, documents, agenda] = q.quoteId
    ? await Promise.all([
        loadInvoices(q.quoteId),
        onlinePaymentAvailable(),
        loadDocuments(q.quoteId),
        loadAgenda(q.quoteId),
      ])
    : [[], false, [], []];
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  // Booking progress for the client (FR-5.1): from the quote and its issued invoices.
  const paidSoFar = invoices.reduce((sum, i) => sum + i.paidMinor, 0);
  const nextInvoice = invoices.find((i) => i.status !== "paid");
  const today = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10); // Dhaka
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
    <main style={{ maxWidth: 720, margin: "0 auto", padding: "24px 18px 48px", ...brandVars(brand) }}>
      <BrandLogo brand={brand} />
      <p style={{ margin: 0, color: "var(--color-muted)", fontWeight: 600 }}>
        {t("number", { n: String(q.number).padStart(4, "0") })}
        {q.revision > 1 ? ` · ${t("revision", { n: q.revision })}` : ""}
      </p>
      <h1 style={{ fontFamily: "var(--font-heading)", margin: "4px 0 6px", fontSize: 30 }}>{q.title}</h1>
      <p style={{ marginTop: 0 }}>
        {t("for", { name: q.clientName })}
        {q.eventDate ? ` · ${date(q.eventDate)}` : ""} · {t("guests", { n: q.guests })}
      </p>
      {contact && (
        <nav
          aria-label={t("contactTitle")}
          className="no-print"
          style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "0 0 12px" }}
        >
          <a
            href={contact.whatsapp}
            target="_blank"
            rel="noopener noreferrer"
            style={{ ...contactBtn, background: "#1f7a4d", color: "#fff" }}
          >
            {t("contactWhatsapp")}
          </a>
          <a href={contact.call} style={contactBtn}>
            {t("contactCall")}
          </a>
        </nav>
      )}
      <PrintButton label={t("print")} />
      {(q.status === "accepted" || q.canRespond) && (
        <BookingProgress
          steps={[
            { label: t("stepAccepted"), done: q.status === "accepted" },
            { label: t("stepDeposit"), done: invoices[0]?.status === "paid" },
            { label: t("stepPaid"), done: paidSoFar >= q.totalMinor && q.totalMinor > 0 },
            { label: t("stepEvent"), done: Boolean(q.eventDate && q.eventDate <= today) },
          ]}
          next={
            q.canRespond
              ? { text: t("nextRespond"), href: "#respond" }
              : nextInvoice
                ? {
                    text: t("nextPay", {
                      title: nextInvoice.title,
                      amount: money(nextInvoice.balanceMinor),
                      date: date(nextInvoice.dueDate),
                    }),
                    href: "#pay",
                  }
                : paidSoFar < q.totalMinor
                  ? { text: t("nextLater") }
                  : q.eventDate && q.eventDate > today
                    ? { text: t("nextAllSet", { date: date(q.eventDate) }) }
                    : null
          }
          title={t("progress")}
        />
      )}
      {(q.expired || q.status === "expired") && (
        <p role="status" style={notice}>
          {t("expired")}
        </p>
      )}
      {q.status === "accepted" && (
        <p role="status" style={notice}>
          {t("acceptedBy", { name: q.acceptedName ?? q.clientName })}
        </p>
      )}
      {q.status === "revised" && (
        <p role="status" style={notice}>
          {t("revising")}
        </p>
      )}
      {q.revision > 1 && q.lines.some((l) => l.change) && (
        <p style={{ fontSize: 14 }}>
          <span style={mark}>{t("changedMark")}</span> {t("changedNote")}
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
                    <div style={{ fontWeight: 600 }}>
                      {l.name}{" "}
                      {l.change && <span style={mark}>{l.change === "new" ? t("newMark") : t("changedMark")}</span>}
                    </div>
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
      {agenda.length > 0 && (
        <section style={{ marginTop: 28 }} aria-labelledby="plan">
          <h2 id="plan" style={{ fontSize: 18 }}>
            {t("planTitle")}
          </h2>
          {[...new Set(agenda.map((a) => a.day))].map((day) => (
            <div key={day} style={{ marginTop: 10 }}>
              <div style={{ fontWeight: 650, marginBottom: 6 }}>{date(day)}</div>
              <ol style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 6 }}>
                {agenda
                  .filter((a) => a.day === day)
                  .map((a, i) => (
                    <li key={`${day}-${i}`} style={{ display: "flex", gap: 12 }}>
                      <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--color-muted)", minWidth: 104 }}>
                        {hhmm(a.startMin)}–{hhmm(a.endMin)}
                      </span>
                      <span>
                        {a.title}
                        {a.place ? <span style={{ color: "var(--color-muted)" }}> · {a.place}</span> : null}
                      </span>
                    </li>
                  ))}
              </ol>
            </div>
          ))}
        </section>
      )}
      {documents.length > 0 && (
        <section style={{ marginTop: 28 }} aria-labelledby="docs">
          <h2 id="docs" style={{ fontSize: 18 }}>
            {t("docsTitle")}
          </h2>
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8 }}>
            {documents.map((d) => (
              <li key={d.id}>
                <a
                  href={`/q/${token}/docs/${d.id}`}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: "12px 14px",
                    borderRadius: 12,
                    border: "1px solid var(--color-line)",
                    background: "#fff",
                    color: "inherit",
                    textDecoration: "none",
                  }}
                >
                  <span style={{ fontWeight: 600 }}>{d.name}</span>
                  <span style={{ color: "var(--color-muted)", whiteSpace: "nowrap" }}>
                    {d.contentType === "application/pdf" ? "PDF" : t("docsImage")} ·{" "}
                    {d.sizeBytes >= 1_000_000
                      ? `${(d.sizeBytes / 1_000_000).toFixed(1)} MB`
                      : `${Math.max(1, Math.round(d.sizeBytes / 1000))} KB`}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {invoices.length > 0 && (
        <section style={{ marginTop: 28 }} aria-labelledby="pay">
          <h2 id="pay" style={{ fontSize: 18 }}>
            {t("payTitle")}
          </h2>
          {paid && (
            <p
              role={paid === "ok" || paid === "online" ? "status" : "alert"}
              style={{
                ...notice,
                ...(paid === "ok" || paid === "online"
                  ? { background: "#eaf6ee", borderColor: "#a9d8b8" }
                  : { background: "#fdeceb", borderColor: "#f0b7b2" }),
              }}
            >
              {t(
                paid === "ok"
                  ? "paidThanks"
                  : paid === "online"
                    ? "paidOnline"
                    : paid === "invalid"
                      ? "paidInvalid"
                      : "error.failed",
              )}
            </p>
          )}
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {invoices.map((i) => (
              <li key={i.number} style={row}>
                <div>
                  <div style={{ fontWeight: 600 }}>{i.title}</div>
                  <div style={{ fontSize: 14, color: i.overdue ? "#b3261e" : "var(--color-muted)" }}>
                    {i.number} · {i.status === "paid" ? t("paidMark") : t("dueOn", { date: date(i.dueDate) })}
                    {i.overdue ? ` · ${t("overdue")}` : ""}
                  </div>
                </div>
                <div style={amount}>{i.status === "paid" ? `✓ ${money(i.totalMinor)}` : money(i.balanceMinor)}</div>
                {i.status !== "paid" && q.quoteId && canPayOnline && (
                  <form action={payOnline.bind(null, token, q.quoteId, i.number)} className="no-print">
                    <button type="submit" style={payButton}>
                      {t("payOnline", { amount: money(i.balanceMinor) })}
                    </button>
                  </form>
                )}
                {i.status !== "paid" && q.quoteId && (
                  <details className="no-print" style={{ flexBasis: "100%" }}>
                    <summary style={{ cursor: "pointer", fontWeight: 600 }}>{t("paidIt")}</summary>
                    <form
                      action={reportPaid.bind(null, token, q.quoteId, i.number)}
                      style={{ display: "grid", gap: 8, marginTop: 8 }}
                    >
                      <label style={{ display: "grid", gap: 4 }}>
                        {t("paidHow")}
                        <select name="method" defaultValue="bkash" style={field}>
                          <option value="bkash">bKash</option>
                          <option value="nagad">Nagad</option>
                          <option value="bank">{t("paidBank")}</option>
                          <option value="cash">{t("paidCash")}</option>
                        </select>
                      </label>
                      <label style={{ display: "grid", gap: 4 }}>
                        {t("paidRef")}
                        <input name="reference" required minLength={3} maxLength={120} style={field} />
                      </label>
                      <label style={{ display: "grid", gap: 4 }}>
                        {t("paidAmount")}
                        <input
                          name="amount"
                          inputMode="decimal"
                          required
                          defaultValue={(i.balanceMinor / 100).toFixed(2)}
                          style={field}
                        />
                      </label>
                      <label style={{ display: "grid", gap: 4 }}>
                        {t("paidOn")}
                        <input
                          name="paidOn"
                          type="date"
                          required
                          defaultValue={new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10)}
                          style={field}
                        />
                      </label>
                      <button type="submit" style={{ ...field, fontWeight: 600, cursor: "pointer" }}>
                        {t("paidSend")}
                      </button>
                    </form>
                  </details>
                )}
              </li>
            ))}
          </ul>
          <p style={{ fontSize: 14 }}>{t("howToPay")}</p>
        </section>
      )}
      <section id="respond" className="no-print" style={{ marginTop: 28 }}>
        {done && (
          <p role="status" style={{ ...notice, background: "#eaf6ee", borderColor: "#a9d8b8" }}>
            {done === "accepted" ? t("thanksAccepted") : t("thanksChanges")}
          </p>
        )}
        {error && (
          <p role="alert" style={{ ...notice, background: "#fdeceb", borderColor: "#f0b7b2" }}>
            {t(`error.${["expired", "locked", "invalid"].includes(error) ? error : "failed"}`)}
          </p>
        )}
        {q.canRespond && (
          <>
            <form action={acceptQuote.bind(null, token)} style={card}>
              <h2 style={{ fontSize: 18, margin: 0 }}>{t("acceptTitle")}</h2>
              <label style={{ display: "grid", gap: 6 }}>
                {t("yourName")}
                <input name="name" required minLength={2} maxLength={120} autoComplete="name" style={inputStyle} />
              </label>
              <label style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                <input type="checkbox" name="agree" required style={{ width: 22, height: 22, flex: "none" }} />
                <span>{t("agree", { total: money(q.totalMinor) })}</span>
              </label>
              <button type="submit" style={primary}>
                {t("accept")}
              </button>
            </form>
            <details style={{ ...card, marginTop: 12 }}>
              <summary style={{ cursor: "pointer", fontWeight: 600 }}>{t("askChanges")}</summary>
              <form action={askForChanges.bind(null, token)} style={{ display: "grid", gap: 10, marginTop: 10 }}>
                <label style={{ display: "grid", gap: 6 }}>
                  {t("changesLabel")}
                  <textarea name="comment" required minLength={3} maxLength={1000} rows={4} style={inputStyle} />
                </label>
                <button type="submit" style={secondary}>
                  {t("sendChanges")}
                </button>
              </form>
            </details>
          </>
        )}
      </section>
      <p style={{ fontSize: 14, color: "var(--color-muted)" }}>{t("next")}</p>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
        <LanguageLink back={`/q/${token}`} />
        <LegalLinks />
      </div>
      <BrandFooter brand={brand} />
    </main>
  );
}

const row = {
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "space-between",
  gap: 16,
  padding: "10px 0",
  borderBottom: "1px solid #e6e2d8",
} as const;
const amount = { fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", fontWeight: 600 } as const;
const dd = { margin: 0, textAlign: "right", fontVariantNumeric: "tabular-nums" } as const;
const notice = { padding: 12, borderRadius: 10, background: "#fbf7ea", border: "1px solid #e8d9a8" } as const;
const mark = {
  fontSize: 12,
  fontWeight: 700,
  padding: "1px 6px",
  borderRadius: 6,
  background: "#fff1c2",
  color: "#6b4e00",
} as const;
const card = {
  display: "grid",
  gap: 12,
  padding: 16,
  borderRadius: 12,
  border: "1px solid #e6e2d8",
  background: "#fff",
} as const;
const inputStyle = {
  font: "inherit",
  padding: "10px 12px",
  minHeight: 44,
  borderRadius: 8,
  border: "1px solid #cfc9bb",
} as const;
const primary = {
  font: "inherit",
  fontWeight: 700,
  minHeight: 48,
  borderRadius: 10,
  border: 0,
  background: "#1f6f43",
  color: "#fff",
  cursor: "pointer",
} as const;
const secondary = { ...primary, background: "#fff", color: "#1f1d1a", border: "1px solid #cfc9bb" } as const;

const field = { font: "inherit", padding: "8px 10px", borderRadius: 8, border: "1px solid #c9c4ba" } as const;

/** Where the booking stands and the one thing the client should do next (FR-5.1). */
function BookingProgress({
  title,
  steps,
  next,
}: {
  title: string;
  steps: { label: string; done: boolean }[];
  next: { text: string; href?: string } | null;
}) {
  return (
    <section
      aria-label={title}
      style={{ margin: "18px 0", padding: 14, borderRadius: 12, background: "#fff", border: "1px solid #e6e2d8" }}
    >
      <ol style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", gap: 8, flexWrap: "wrap" }}>
        {steps.map((s) => (
          <li
            key={s.label}
            data-done={s.done}
            style={{
              padding: "4px 10px",
              borderRadius: 999,
              fontSize: 14,
              background: s.done ? "#eaf6ee" : "#f4f1ea",
              color: s.done ? "#1e6b3a" : "var(--color-muted)",
              fontWeight: s.done ? 600 : 400,
            }}
          >
            {s.done ? "✓ " : "○ "}
            {s.label}
          </li>
        ))}
      </ol>
      {next && (
        <p style={{ margin: "12px 0 0", fontWeight: 600 }}>
          👉 {next.href ? <a href={next.href}>{next.text}</a> : next.text}
        </p>
      )}
    </section>
  );
}

const payButton = {
  minHeight: 48,
  padding: "0 20px",
  borderRadius: 10,
  border: 0,
  background: "var(--color-brand, #1f4e8c)",
  color: "var(--color-on-brand, #fff)",
  fontWeight: 600,
  fontSize: 16,
  cursor: "pointer",
} as const;

const contactBtn = {
  display: "inline-flex",
  alignItems: "center",
  minHeight: 48,
  padding: "0 18px",
  borderRadius: 10,
  border: "1px solid var(--color-border, #c9d2dc)",
  fontWeight: 600,
  textDecoration: "none",
  color: "inherit",
} as const;
