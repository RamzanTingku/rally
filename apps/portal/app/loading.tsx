import { getTranslations } from "next-intl/server";

/**
 * Shown while a page waits for the API (BRD R6): on the free hosting plan the API sleeps when idle and
 * takes up to a minute to wake, so visitors from WhatsApp or Facebook see why instead of a blank page.
 */
export default async function Loading() {
  const t = await getTranslations("wake");
  return (
    <main
      role="status"
      aria-live="polite"
      style={{ maxWidth: 560, margin: "0 auto", padding: "64px 20px", textAlign: "center" }}
    >
      <div
        aria-hidden
        style={{
          width: 36,
          height: 36,
          margin: "0 auto 18px",
          borderRadius: "50%",
          border: "4px solid var(--color-line, #e5e2da)",
          borderTopColor: "var(--color-brand)",
          animation: "rally-spin 0.9s linear infinite",
        }}
      />
      <style>{"@keyframes rally-spin{to{transform:rotate(360deg)}}"}</style>
      <p style={{ margin: 0, fontWeight: 650, fontSize: 18 }}>{t("title")}</p>
      <p style={{ margin: "6px 0 0", color: "var(--color-muted)" }}>{t("body")}</p>
    </main>
  );
}
