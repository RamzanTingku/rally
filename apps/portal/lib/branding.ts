import type { CSSProperties } from "react";
import { textOn } from "@rally/shared";

/** An agency's branding for its client pages (FR-1.6). */
export interface Branding {
  name: string;
  color: string | null;
  logoUrl: string | null;
  footer: string | null;
  /** +international, for the WhatsApp and Call buttons (FR-5.6) */
  contactPhone?: string | null;
}

/** Asks tenancy through the gateway; without the API (local pages and tests) pages use Rally's own look. */
export async function brandingFor(tenantId: string, env: NodeJS.ProcessEnv = process.env): Promise<Branding | null> {
  if (!env.RALLY_API_URL) return null;
  try {
    const res = await fetch(`${env.RALLY_API_URL}/v1/public/branding/${encodeURIComponent(tenantId)}`, {
      next: { revalidate: 300 },
    } as RequestInit);
    return res.ok ? ((await res.json()) as Branding) : null;
  } catch {
    return null;
  }
}

/** The brand colour as CSS variables, with black or white text that reads on it. */
export function brandVars(b: Branding | null): CSSProperties {
  if (!b?.color) return {};
  return { "--color-brand": b.color, "--color-on-brand": textOn(b.color) } as CSSProperties;
}

/** Links for the booking page's contact buttons (FR-5.6): WhatsApp with the booking named, and the dialler. */
export function contactLinks(
  phone: string | null | undefined,
  message: string,
): { whatsapp: string; call: string } | null {
  if (!phone || !/^\+[1-9]\d{7,14}$/.test(phone)) return null;
  return {
    whatsapp: `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(message)}`,
    call: `tel:${phone}`,
  };
}
