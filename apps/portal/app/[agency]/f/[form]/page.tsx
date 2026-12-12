import { getTranslations } from "next-intl/server";
import { agencyOr404 } from "../../../../lib/agency";
import { LanguageLink } from "../../../language-link";

/** An agency's enquiry form (TDD §19.2). The form itself arrives with the forms tickets. */
export default async function FormPage({ params }: { params: Promise<{ agency: string; form: string }> }) {
  const { agency: slug, form } = await params;
  const agency = await agencyOr404(slug);
  const t = await getTranslations("form");
  return (
    <main style={{ maxWidth: 560, margin: "0 auto", padding: "var(--space-6)" }} data-tenant={agency.tenantId}>
      <p style={{ color: "var(--color-muted)", margin: 0 }}>{agency.name}</p>
      <h1 style={{ fontFamily: "var(--font-heading)" }}>{t("title", { form })}</h1>
      <p>{t("intro", { agency: agency.name })}</p>
      <LanguageLink back={`/${agency.slug}/f/${form}`} />
    </main>
  );
}
