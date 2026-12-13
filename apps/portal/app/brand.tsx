import type { Branding } from "../lib/branding";

/** The agency's logo at the top of a client page (FR-1.6). */
export function BrandLogo({ brand }: { brand: Branding | null }) {
  if (!brand?.logoUrl) return null;
  return <img src={brand.logoUrl} alt={brand.name} style={{ height: 40, maxWidth: 180, objectFit: "contain" }} />;
}

/** The agency's footer at the bottom of a client page (FR-1.6). */
export function BrandFooter({ brand }: { brand: Branding | null }) {
  if (!brand?.footer) return null;
  return (
    <footer
      data-testid="brand-footer"
      style={{
        marginTop: 32,
        paddingTop: 12,
        borderTop: "1px solid #e4e1d8",
        fontSize: 13,
        color: "var(--color-muted)",
      }}
    >
      {brand.footer}
    </footer>
  );
}
