import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { loadInvitation } from "../../../lib/rsvp";
import { LanguageLink } from "../../language-link";
import { LegalLinks } from "../../legal";
import { brandingFor, brandVars } from "../../../lib/branding";
import { BrandFooter, BrandLogo } from "../../brand";
import { answer } from "./actions";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** A guest's own RSVP page (FR-6.6): coming or not, plus-ones, dietary and access notes. */
export default async function RsvpPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const q = await searchParams;
  const inv = await loadInvitation(token);
  if (!inv) notFound();
  const brand = await brandingFor(inv.tenantId);
  const t = await getTranslations("rsvp");
  const lang = (await getLocale()) === "bn" ? "bn-BD" : "en-GB";
  const date = inv.startDate
    ? new Date(`${inv.startDate}T00:00:00`).toLocaleDateString(lang, { dateStyle: "full" })
    : null;
  const field = { display: "grid", gap: 6, fontWeight: 600 } as const;
  const box = {
    padding: "12px 14px",
    borderRadius: "var(--radius-field)",
    border: "1px solid var(--color-line)",
    font: "inherit",
    fontSize: 16,
  } as const;
  return (
    <main style={{ maxWidth: 560, margin: "0 auto", padding: "24px 20px 48px", ...brandVars(brand) }}>
      <BrandLogo brand={brand} />
      <p style={{ color: "var(--color-muted)", margin: 0, fontWeight: 600 }}>{t("hello", { name: inv.guestName })}</p>
      <h1 style={{ fontFamily: "var(--font-heading)", margin: "4px 0 8px", fontSize: 30 }}>{inv.eventName}</h1>
      <p style={{ marginTop: 0, color: "var(--color-muted)" }}>{[date, inv.venue].filter(Boolean).join(" · ")}</p>
      {q.done && (
        <p role="status" style={{ padding: "12px 14px", borderRadius: 14, background: "var(--color-leaf-bg)" }}>
          {t(inv.rsvp === "no" ? "thanksNo" : "thanks")}
        </p>
      )}
      {q.error && (
        <p role="alert" style={{ color: "var(--color-danger)" }}>
          {t("error")}
        </p>
      )}
      <form action={answer.bind(null, token)} style={{ display: "grid", gap: 16, marginTop: 16 }}>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 8 }}>
          <legend style={{ fontWeight: 600, marginBottom: 8 }}>{t("question")}</legend>
          {(["yes", "maybe", "no"] as const).map((r) => (
            <label key={r} style={{ ...box, display: "flex", gap: 10, alignItems: "center", minHeight: 44 }}>
              <input type="radio" name="rsvp" value={r} defaultChecked={inv.rsvp === r} required />
              {t(r)}
            </label>
          ))}
        </fieldset>
        <label style={field}>
          {t("plusOnes")}
          <input type="number" name="plusOnes" min={0} max={20} defaultValue={inv.plusOnes} style={box} />
        </label>
        <label style={field}>
          {t("notes")}
          <textarea name="notes" maxLength={500} rows={3} defaultValue={inv.notes ?? ""} style={box} />
        </label>
        <button
          type="submit"
          style={{
            minHeight: "var(--touch-phone-primary)",
            borderRadius: "var(--radius-button)",
            border: 0,
            background: "var(--color-brand)",
            color: "var(--color-on-brand, #fff)",
            font: "inherit",
            fontWeight: 700,
            fontSize: 17,
          }}
        >
          {t("send")}
        </button>
      </form>
      <div style={{ marginTop: 24, display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
        <LanguageLink back={`/r/${token}`} />
        <LegalLinks />
      </div>
      <BrandFooter brand={brand} />
    </main>
  );
}
