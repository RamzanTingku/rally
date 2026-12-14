import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { directory } from "../../../../lib/tenant";
import { loadForm } from "../../../../lib/forms";
import { brandingFor } from "../../../../lib/branding";

/** The picture WhatsApp and Facebook show when a form link is shared (FR-3.4): agency, form title, brand colour. */
export const alt = "Enquiry form";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const fontDir = join(process.cwd(), "node_modules/@fontsource/noto-sans-bengali/files");
const fonts = Promise.all(
  ["latin", "bengali"].map(async (subset) => ({
    name: "Noto Sans Bengali",
    data: await readFile(join(fontDir, `noto-sans-bengali-${subset}-700-normal.woff`)),
    weight: 700 as const,
    style: "normal" as const,
  })),
);

export default async function Image({ params }: { params: Promise<{ agency: string; form: string }> }) {
  const { agency: slug, form: formSlug } = await params;
  const agency = await directory().bySlug(slug);
  const [form, brand] = agency
    ? await Promise.all([loadForm(agency.tenantId, formSlug), brandingFor(agency.tenantId)])
    : [null, null];
  const title = form && form !== "offline" ? form.title : "Enquiry form";
  const color = brand?.color ?? "#1f6f5c";
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 72,
        background: "#faf8f3",
        borderTop: `24px solid ${color}`,
        fontFamily: "Noto Sans Bengali",
      }}
    >
      <div style={{ fontSize: 40, color: "#6b6558" }}>{agency?.name ?? "Rally"}</div>
      <div style={{ fontSize: 84, color: "#1c1a16", lineHeight: 1.15 }}>{title}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
        <div style={{ background: color, color: "#fff", fontSize: 36, padding: "16px 32px", borderRadius: 16 }}>
          {form && form !== "offline" && form.language === "bn" ? "ফর্ম পূরণ করুন →" : "Fill in the form →"}
        </div>
      </div>
    </div>,
    { ...size, fonts: await fonts },
  );
}
