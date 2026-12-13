import { getTranslations } from "next-intl/server";
import { agencyOr404 } from "../../lib/agency";
import { LanguageLink } from "../language-link";
import { brandingFor, brandVars } from "../../lib/branding";
import { BrandFooter, BrandLogo } from "../brand";

/** The agency's storefront home (TDD §19.2). Offers arrive with the storefront tickets. */
export default async function Storefront({ params }: { params: Promise<{ agency: string }> }) {
  const { agency: slug } = await params;
  const agency = await agencyOr404(slug);
  const t = await getTranslations("storefront");
  const brand = await brandingFor(agency.tenantId);
  return (
    <main
      style={{ maxWidth: 720, margin: "0 auto", padding: "var(--space-6)", ...brandVars(brand) }}
      data-tenant={agency.tenantId}
    >
      <BrandLogo brand={brand} />
      <h1 style={{ fontFamily: "var(--font-heading)", color: "var(--color-brand)" }}>
        {t("title", { agency: agency.name })}
      </h1>
      <p style={{ color: "var(--color-muted)" }}>{t("intro", { agency: agency.name })}</p>
      <LanguageLink back={`/${agency.slug}`} />
      <BrandFooter brand={brand} />
    </main>
  );
}
