import type { ReactNode } from "react";
import { getLocale } from "next-intl/server";
import { celebration, themeCss } from "@rally/ui";
// Self-hosted Bangla font with font-display: swap (TDD §19.2); no request to a font CDN.
import "@fontsource/noto-sans-bengali/400.css";
import "@fontsource/noto-sans-bengali/600.css";

export const metadata = { title: "Rally" };

// The portal is for clients and guests: the "celebration" theme (docs/design/README.md).
const base = `${themeCss(celebration)}:root { --font-bangla: "Noto Sans Bengali", system-ui, sans-serif; }
body { margin: 0; background: var(--color-ivory); color: var(--color-ink); font-family: var(--font-body); }
:lang(bn) body, body:lang(bn) { font-family: "Noto Sans Bengali", var(--font-body); }
@media print { .no-print { display: none !important; } body { background: #fff; } @page { size: A4; margin: 14mm; } }`;

export default async function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang={await getLocale()}>
      <head>
        <style dangerouslySetInnerHTML={{ __html: base }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
