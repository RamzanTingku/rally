import { getTranslations } from "next-intl/server";
import { LanguageLink } from "./language-link";

export const LEGAL_PAGES = { privacy: "/privacy", terms: "/terms", deletion: "/data-deletion" } as const;
type LegalPage = keyof typeof LEGAL_PAGES;

/** Privacy policy, terms and data deletion (NFR-07): public, the same for every agency, linked from forms. */
export async function LegalPageView({ page }: { page: LegalPage }) {
  const t = await getTranslations("legal");
  const sections = t.raw(`${page}.sections`) as { h: string; p: string }[];
  return (
    <main style={{ maxWidth: 680, margin: "0 auto", padding: "32px 20px 48px", lineHeight: 1.6 }}>
      <p style={{ margin: 0, fontWeight: 700, color: "var(--color-brand)" }}>Rally</p>
      <h1 style={{ fontFamily: "var(--font-heading)", margin: "4px 0 4px", fontSize: 30 }}>{t(`${page}.title`)}</h1>
      <p style={{ marginTop: 0, color: "var(--color-muted)", fontSize: 14 }}>{t("updated")}</p>
      {sections.map((s) => (
        <section key={s.h}>
          <h2 style={{ fontSize: 18, margin: "24px 0 6px" }}>{s.h}</h2>
          <p style={{ margin: 0 }}>{s.p}</p>
        </section>
      ))}
      <div style={{ marginTop: 32, display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
        <LegalLinks />
        <LanguageLink back={LEGAL_PAGES[page]} />
      </div>
    </main>
  );
}

/** The footer links to the three pages, for forms and quotes. */
export async function LegalLinks() {
  const t = await getTranslations("legal.links");
  return (
    <nav aria-label="Legal" style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 13 }}>
      {(Object.keys(LEGAL_PAGES) as LegalPage[]).map((k) => (
        <a key={k} href={LEGAL_PAGES[k]} style={{ color: "var(--color-muted)" }}>
          {t(k)}
        </a>
      ))}
    </nav>
  );
}
