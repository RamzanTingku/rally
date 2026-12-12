import { getLocale, getTranslations } from "next-intl/server";

/** A plain link (no client JavaScript) that switches between Bangla and English. */
export async function LanguageLink({ back }: { back: string }) {
  const locale = await getLocale();
  const t = await getTranslations("lang");
  const to = locale === "bn" ? "en" : "bn";
  return (
    <a href={`/lang?to=${to}&back=${encodeURIComponent(back)}`} lang={to} style={{ color: "var(--color-brand)" }}>
      {t("switch")}
    </a>
  );
}
