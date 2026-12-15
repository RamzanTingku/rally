import { getTranslations } from "next-intl/server";
import { LanguageLink } from "./language-link";

/** The portal's own front page. Clients arrive through links from their agency, so it says just that. */
export default async function Home() {
  const t = await getTranslations("home");
  return (
    <main
      style={{ maxWidth: 560, margin: "0 auto", padding: "var(--space-7, 48px) var(--space-5, 24px)", lineHeight: 1.6 }}
    >
      <h1 style={{ fontFamily: "var(--font-heading)", color: "var(--color-brand)" }}>Rally</h1>
      <p style={{ fontSize: "1.25rem" }}>{t("intro")}</p>
      <p style={{ color: "var(--color-muted)" }}>{t("help")}</p>
      <p>
        <LanguageLink back="/" />
      </p>
    </main>
  );
}
