import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { brandContrast, HEX_COLOR, textOn } from "@rally/shared";
import { useAgency } from "./agency";
import { api } from "./api";
import { useI18n } from "./i18n";
import { useSession } from "./session";
import { field, input, primaryBtn } from "./ui";

interface Branding {
  color: string | null;
  logoUrl: string | null;
  senderName: string | null;
  footer: string | null;
  contactPhone: string | null;
}

/**
 * Branding (FR-1.6): colour, logo, sender name and footer for everything clients see. A colour that fails WCAG
 * AA contrast shows a warning with the ratio, and the preview shows how it will look.
 */
export function BrandingSettings() {
  const { t } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const saved = useQuery({
    queryKey: ["branding"],
    queryFn: () => api<Branding>("/tenant/branding", { token }),
    enabled: Boolean(token),
  });
  const [f, setF] = useState({ color: "#1f4e8c", logoUrl: "", senderName: "", footer: "", contactPhone: "" });
  useEffect(() => {
    const b = saved.data;
    if (b)
      setF({
        color: b.color ?? "#1f4e8c",
        logoUrl: b.logoUrl ?? "",
        senderName: b.senderName ?? "",
        footer: b.footer ?? "",
        contactPhone: b.contactPhone ?? "",
      });
  }, [saved.data]);
  const save = useMutation({
    mutationFn: () => api<Branding>("/tenant/branding", { token, method: "PUT", body: f }),
    onSuccess: (b) => qc.setQueryData(["branding"], b),
  });
  const valid = HEX_COLOR.test(f.color);
  const contrast = valid ? brandContrast(f.color) : null;
  const on = valid ? textOn(f.color) : "#ffffff";
  const agency = useAgency().data?.name ?? "";

  return (
    <section className="r-card" style={{ padding: 20, display: "grid", gap: 12 }} aria-labelledby="set-brand">
      <h2 id="set-brand" style={{ margin: 0, fontSize: 18 }}>
        {t("brand.title")}
      </h2>
      <p style={{ margin: 0, fontSize: 14, color: "var(--color-muted)" }}>{t("brand.help")}</p>
      <form
        style={{ display: "grid", gap: 10, maxWidth: 560 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) save.mutate();
        }}
      >
        <label style={field}>
          {t("brand.color")}
          <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type="color"
              aria-label={t("brand.colorPick")}
              value={valid ? f.color : "#1f4e8c"}
              onChange={(e) => setF({ ...f, color: e.target.value })}
            />
            <input
              aria-label={t("brand.colorCode")}
              value={f.color}
              maxLength={7}
              onChange={(e) => setF({ ...f, color: e.target.value.trim() })}
              style={{ ...input, width: 110, fontFamily: "monospace" }}
            />
          </span>
        </label>
        {contrast && !contrast.passes && (
          <p role="alert" style={{ margin: 0, color: "#a05a00", fontSize: 14 }}>
            ⚠ {t("brand.lowContrast").replace("{ratio}", Math.min(contrast.onWhite, contrast.button).toFixed(1))}
          </p>
        )}
        <label style={field}>
          {t("brand.logo")}
          <input
            type="url"
            placeholder="https://…"
            value={f.logoUrl}
            maxLength={500}
            onChange={(e) => setF({ ...f, logoUrl: e.target.value })}
            style={input}
          />
        </label>
        <label style={field}>
          {t("brand.sender")}
          <input
            value={f.senderName}
            maxLength={80}
            placeholder={agency}
            onChange={(e) => setF({ ...f, senderName: e.target.value })}
            style={input}
          />
        </label>
        <label style={field}>
          {t("brand.footer")}
          <textarea
            value={f.footer}
            maxLength={300}
            rows={2}
            onChange={(e) => setF({ ...f, footer: e.target.value })}
            style={{ ...input, height: "auto", padding: "8px 10px" }}
          />
        </label>
        <label style={field}>
          {t("brand.phone")}
          <input
            type="tel"
            value={f.contactPhone}
            maxLength={24}
            placeholder="+8801711223344"
            autoComplete="tel"
            onChange={(e) => setF({ ...f, contactPhone: e.target.value })}
            style={input}
          />
          <span style={{ fontSize: 13, color: "var(--color-muted)" }}>{t("brand.phoneHelp")}</span>
        </label>
        <div>
          <button type="submit" style={primaryBtn} disabled={!valid || save.isPending}>
            {t("brand.save")}
          </button>{" "}
          {save.isSuccess && <span role="status">{t("brand.saved")}</span>}
          {save.isError && (
            <span role="alert" style={{ color: "#b3261e" }}>
              {save.error.message}
            </span>
          )}
        </div>
      </form>
      <figure style={{ margin: 0 }} aria-label={t("brand.preview")}>
        <figcaption style={{ fontSize: 13, color: "var(--color-muted)", marginBottom: 6 }}>
          {t("brand.preview")}
        </figcaption>
        <div
          data-testid="brand-preview"
          style={{ border: "1px solid #e4e1d8", borderRadius: 10, padding: 14, background: "#fff", maxWidth: 420 }}
        >
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            {f.logoUrl.startsWith("https://") && (
              <img src={f.logoUrl} alt="" style={{ height: 32, maxWidth: 120, objectFit: "contain" }} />
            )}
            <b style={{ color: valid ? f.color : undefined, fontSize: 17 }}>{agency}</b>
          </div>
          <span
            style={{
              display: "inline-block",
              marginTop: 10,
              padding: "6px 14px",
              borderRadius: 6,
              background: valid ? f.color : "#1f4e8c",
              color: on,
              fontWeight: 600,
            }}
          >
            {t("brand.sampleButton")}
          </span>
          {f.footer && <p style={{ margin: "10px 0 0", fontSize: 12, color: "#5d6b7a" }}>{f.footer}</p>}
        </div>
      </figure>
    </section>
  );
}
