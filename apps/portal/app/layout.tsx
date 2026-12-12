import type { ReactNode } from "react";
import { celebration, themeCss } from "@rally/ui";

export const metadata = { title: "Rally" };

// The portal is for clients and guests: the "celebration" theme (docs/design/README.md).
const base = `${themeCss(celebration)}body { margin: 0; background: var(--color-ivory); color: var(--color-ink); font-family: var(--font-body); }`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <style dangerouslySetInnerHTML={{ __html: base }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
