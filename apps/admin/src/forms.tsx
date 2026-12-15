import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "./api";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { btn, field, input, primaryBtn } from "./ui";

export interface FormSettings {
  id: string;
  slug: string;
  title: string;
  status: string;
  submissions: number;
  opensAt: string | null;
  closesAt: string | null;
  capacity: number | null;
  onePerPhone: boolean;
  language: string;
  state: "open" | "not-yet" | "closed" | "full";
}

const PORTAL = ((import.meta.env.VITE_PORTAL_URL as string | undefined) ?? "http://localhost:3001").replace(/\/+$/, "");

/** A share link tagged with where it was shared (FR-3.4), so the Inbox can show "via facebook". */
export const tagged = (link: string, source: "whatsapp" | "facebook") =>
  `${link}?utm_source=${source}&utm_medium=social`;
const STATE_COLOR: Record<FormSettings["state"], string> = {
  open: "#1e8e3e",
  "not-yet": "#2f5fe0",
  full: "#a05a00",
  closed: "#5d6b7a",
};

/** Forms (FR-3.2): each form's share link, how many entries it has, and when and how it takes them. */
export function FormsPage() {
  const { t } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const forms = useQuery({
    queryKey: ["forms", session?.tenantId],
    queryFn: () => api<{ forms: FormSettings[] }>("/forms", { token }),
    enabled: Boolean(token),
  });
  return (
    <main className="r-page" style={{ maxWidth: 1080 }}>
      <header>
        <div>
          <h1>{t("nav.forms")}</h1>
          <p className="r-sub">{t("forms.sub")}</p>
        </div>
      </header>
      {forms.error && <p style={{ color: "#b3261e" }}>{forms.error.message}</p>}
      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "minmax(0, 1fr)" }}>
        {forms.data?.forms.map((f) => (
          <FormCard key={f.id} form={f} agencySlug={session?.agencySlug} />
        ))}
      </div>
    </main>
  );
}

function FormCard({ form, agencySlug }: { form: FormSettings; agencySlug: string | undefined }) {
  const { t, lang } = useI18n();
  const locale = lang === "bn" ? "bn-BD" : "en-GB";
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const link = agencySlug ? `${PORTAL}/${agencySlug}/f/${form.slug}` : null;
  const c = STATE_COLOR[form.state];
  const date = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const stateLabel =
    form.state === "not-yet" && form.opensAt
      ? t("forms.state.not-yet").replace("{date}", date(form.opensAt))
      : t(`forms.state.${form.state}` as MessageKey);
  return (
    <section className="r-card" style={{ padding: 20 }} aria-label={form.title}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 16, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 320px", minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h2 style={{ fontSize: 18, margin: 0 }}>{form.title}</h2>
            <span
              data-testid={`state-${form.slug}`}
              style={{
                padding: "3px 10px",
                borderRadius: 999,
                background: `${c}14`,
                color: c,
                fontSize: 12,
                fontWeight: 650,
              }}
            >
              {stateLabel}
            </span>
          </div>
          <div style={{ color: "var(--color-muted)", fontSize: 13, marginTop: 6 }}>
            {[
              form.capacity
                ? t("forms.entriesOf").replace("{n}", String(form.submissions)).replace("{max}", String(form.capacity))
                : t("forms.entries").replace("{n}", String(form.submissions)),
              form.closesAt && form.state !== "closed" && t("forms.closesOn").replace("{date}", date(form.closesAt)),
              form.onePerPhone && t("forms.onePerPhone"),
              form.language === "bn" ? "বাংলা" : "English",
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
          {link && (
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12, flexWrap: "wrap" }}>
              <code
                style={{
                  padding: "6px 10px",
                  borderRadius: 8,
                  background: "var(--surface-2, #f4f2ec)",
                  fontSize: 13,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  maxWidth: "100%",
                }}
              >
                {link}
              </code>
              <button
                type="button"
                style={btn}
                onClick={() => {
                  void navigator.clipboard?.writeText(link).then(() => setCopied(true));
                }}
              >
                {copied ? t("forms.copied") : t("forms.copy")}
              </button>
              <a
                style={{ ...btn, textDecoration: "none", color: "inherit" }}
                href={`https://wa.me/?text=${encodeURIComponent(tagged(link, "whatsapp"))}`}
                target="_blank"
                rel="noreferrer"
              >
                {t("forms.shareWhatsApp")}
              </a>
              <a
                style={{ ...btn, textDecoration: "none", color: "inherit" }}
                href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(tagged(link, "facebook"))}`}
                target="_blank"
                rel="noreferrer"
              >
                {t("forms.shareFacebook")}
              </a>
              <a href={link} target="_blank" rel="noreferrer" style={{ fontSize: 14 }}>
                {t("forms.openForm")}
              </a>
            </div>
          )}
        </div>
        <button type="button" style={btn} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {t("forms.settings")}
        </button>
      </div>
      {open && <Settings form={form} onDone={() => setOpen(false)} />}
    </section>
  );
}

/** datetime-local works in the browser's time zone; the API takes ISO times. */
const toLocal = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : null);

function Settings({ form, onDone }: { form: FormSettings; onDone: () => void }) {
  const { t } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const [taking, setTaking] = useState(form.status === "open");
  const [opensAt, setOpensAt] = useState(toLocal(form.opensAt));
  const [closesAt, setClosesAt] = useState(toLocal(form.closesAt));
  const [capacity, setCapacity] = useState(form.capacity ? String(form.capacity) : "");
  const [onePerPhone, setOnePerPhone] = useState(form.onePerPhone);
  const [language, setLanguage] = useState(form.language);
  const save = useMutation({
    mutationFn: () =>
      api<FormSettings>(`/forms/${form.id}`, {
        method: "PATCH",
        token,
        body: {
          status: taking ? "open" : "closed",
          opensAt: fromLocal(opensAt),
          closesAt: fromLocal(closesAt),
          capacity: capacity ? Number(capacity) : null,
          onePerPhone,
          language,
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["forms"] });
      onDone();
    },
  });
  return (
    <form
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
        gap: 12,
        marginTop: 16,
        paddingTop: 16,
        borderTop: "1px solid var(--line)",
      }}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <label style={{ ...field, flexDirection: "row", alignItems: "center", gap: 8, gridColumn: "1 / -1" }}>
        <input type="checkbox" checked={taking} onChange={(e) => setTaking(e.target.checked)} />
        {t("forms.taking")}
      </label>
      <label style={field}>
        {t("forms.opensAt")}
        <input type="datetime-local" value={opensAt} onChange={(e) => setOpensAt(e.target.value)} style={input} />
      </label>
      <label style={field}>
        {t("forms.closesAt")}
        <input type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} style={input} />
      </label>
      <label style={field}>
        {t("forms.capacity")}
        <input
          type="number"
          min={1}
          placeholder={t("forms.noLimit")}
          value={capacity}
          onChange={(e) => setCapacity(e.target.value)}
          style={input}
        />
      </label>
      <label style={field}>
        {t("account.language")}
        <select value={language} onChange={(e) => setLanguage(e.target.value)} style={input}>
          <option value="en">English</option>
          <option value="bn" lang="bn">
            বাংলা
          </option>
        </select>
      </label>
      <label style={{ ...field, flexDirection: "row", alignItems: "center", gap: 8, gridColumn: "1 / -1" }}>
        <input type="checkbox" checked={onePerPhone} onChange={(e) => setOnePerPhone(e.target.checked)} />
        {t("forms.onePerPhoneLong")}
      </label>
      <div style={{ gridColumn: "1 / -1", display: "flex", gap: 10, alignItems: "center" }}>
        <button type="submit" style={primaryBtn} disabled={save.isPending}>
          {t("account.save")}
        </button>
        <button type="button" style={btn} onClick={onDone}>
          {t("forms.cancel")}
        </button>
        {save.error && <span style={{ color: "#b3261e" }}>{save.error.message}</span>}
      </div>
      <p style={{ gridColumn: "1 / -1", margin: 0, fontSize: 13, color: "var(--color-muted)" }}>
        {t("forms.settingsHint")}
      </p>
    </form>
  );
}
