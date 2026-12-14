import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { agencyOr404 } from "../../../../lib/agency";
import { loadForm } from "../../../../lib/forms";
import { LanguageLink } from "../../../language-link";
import { LegalLinks } from "../../../legal";
import { EnquiryForm } from "./enquiry-form";
import { brandingFor, brandVars } from "../../../../lib/branding";
import { BrandFooter, BrandLogo } from "../../../brand";

/** This page's own address, from the request (agencies may use their own domain). */
async function pageUrl(path: string): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3001";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}${path}`;
}

/** The link preview WhatsApp and Facebook show (FR-3.4): title, agency, a line about the form, and the image. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ agency: string; form: string }>;
}): Promise<Metadata> {
  const { agency: slug, form: formSlug } = await params;
  const agency = await agencyOr404(slug);
  const form = await loadForm(agency.tenantId, formSlug);
  const title = form && form !== "offline" ? form.title : formSlug;
  const lang = form && form !== "offline" && form.language === "bn" ? "bn" : "en";
  const t = await getTranslations({ locale: lang, namespace: "form" });
  const description = t("intro", { agency: agency.name });
  const url = await pageUrl(`/${agency.slug}/f/${formSlug}`);
  return {
    metadataBase: new URL(url),
    title: `${title} · ${agency.name}`,
    description,
    openGraph: { title, description, siteName: agency.name, type: "website", url },
    twitter: { card: "summary_large_image", title, description },
  };
}

/** An agency's public form (TDD §19.2, FR-3.4): rendered on the server, small enough for in-app browsers. */
export default async function FormPage({
  params,
  searchParams,
}: {
  params: Promise<{ agency: string; form: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { agency: slug, form: formSlug } = await params;
  const agency = await agencyOr404(slug);
  const [form, brand] = await Promise.all([loadForm(agency.tenantId, formSlug), brandingFor(agency.tenantId)]);
  if (form === null) notFound();
  // A visitor who picked a language keeps it; anyone else sees the form in the agency's chosen language.
  const picked = (await cookies()).get("NEXT_LOCALE")?.value;
  const lang: "en" | "bn" =
    picked === "bn" || picked === "en"
      ? picked
      : form !== "offline" && form.language
        ? form.language
        : (await getLocale()) === "bn"
          ? "bn"
          : "en";
  const t = await getTranslations({ locale: lang, namespace: "form" });
  const shut = form !== "offline" && form.state && form.state !== "open" ? form.state : null;
  // Prefill and campaign tags from the link (?name=…&utm_source=facebook).
  const shareUrl = await pageUrl(`/${agency.slug}/f/${formSlug}?utm_source=whatsapp&utm_medium=share`);
  const prefill = Object.fromEntries(
    Object.entries(await searchParams).flatMap(([k, v]) => (typeof v === "string" ? [[k, v.slice(0, 200)]] : [])),
  );
  return (
    <main
      style={{ maxWidth: 560, margin: "0 auto", padding: "24px 20px 48px", ...brandVars(brand) }}
      data-tenant={agency.tenantId}
    >
      <BrandLogo brand={brand} />
      <p style={{ color: "var(--color-muted)", margin: 0, fontWeight: 600 }}>{agency.name}</p>
      <h1 style={{ fontFamily: "var(--font-heading)", margin: "4px 0 8px", fontSize: 30 }}>
        {form === "offline" ? formSlug : form.title}
      </h1>
      {!shut && <p style={{ marginTop: 0, color: "var(--color-muted)" }}>{t("intro", { agency: agency.name })}</p>}
      {form === "offline" ? (
        <p role="status">{t("offline")}</p>
      ) : shut ? (
        <div
          role="status"
          style={{
            marginTop: 16,
            padding: "18px 20px",
            borderRadius: 14,
            background: "#fff",
            border: "1px solid #e5e2da",
          }}
        >
          <p style={{ margin: 0, fontWeight: 650 }}>
            {shut === "not-yet" && form.opensAt
              ? t("notYet", {
                  date: new Date(form.opensAt).toLocaleString(lang === "bn" ? "bn-BD" : "en-GB", {
                    dateStyle: "long",
                    timeStyle: "short",
                    timeZone: "Asia/Dhaka",
                  }),
                })
              : t(shut === "full" ? "full" : "closed")}
          </p>
          <p style={{ margin: "6px 0 0", color: "var(--color-muted)" }}>{t("shutBody", { agency: agency.name })}</p>
        </div>
      ) : (
        <EnquiryForm
          tenantId={agency.tenantId}
          formSlug={formSlug}
          form={form}
          lang={lang}
          prefill={prefill}
          // When the page was made, for the time trap (FR-3.6).
          startedAt={Date.now()}
          text={{
            send: t("send"),
            sending: t("sending"),
            sent: t("sent"),
            sentBody: t("sentBody", { agency: agency.name }),
          }}
        />
      )}
      <div style={{ marginTop: 24, display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
        {!shut && form !== "offline" && (
          <a
            href={`https://wa.me/?text=${encodeURIComponent(`${t("shareText", { agency: agency.name })} ${shareUrl}`)}`}
            target="_blank"
            rel="noreferrer"
            style={{ fontWeight: 600 }}
          >
            {t("share")}
          </a>
        )}
        <LanguageLink back={`/${agency.slug}/f/${formSlug}`} />
        <LegalLinks />
      </div>
      <BrandFooter brand={brand} />
    </main>
  );
}
