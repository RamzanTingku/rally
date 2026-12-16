import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { api, type Me } from "./api";
import { PasswordInput } from "./password-input";
import { askYes } from "./question";
import { useI18n, type Lang } from "./i18n";
import { useSession } from "./session";
import { btn, field, input, primaryBtn } from "./ui";

interface Device {
  id: string;
  current: boolean;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string;
}

/** My account (FR-2.6, FR-2.7): your name, language and password, and the devices signed in as you. */
export function AccountPage() {
  const { t } = useI18n();
  return (
    <main className="r-page" style={{ maxWidth: 1080 }}>
      <header>
        <div>
          <h1>{t("account.title")}</h1>
          <p className="r-sub">{t("account.sub")}</p>
        </div>
      </header>
      <div style={{ display: "grid", gap: 16 }}>
        <Profile />
        <Devices />
        <Password />
      </div>
    </main>
  );
}

function Card({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="r-card" style={{ padding: 20 }} aria-label={title}>
      <div
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 12 }}
      >
        <h2 style={{ fontSize: 17, margin: 0 }}>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Profile() {
  const { t, lang, setLang } = useI18n();
  const { session, signIn } = useSession();
  const token = session?.accessToken ?? "";
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/auth/me", { token }), enabled: Boolean(token) });
  const [name, setName] = useState("");
  const [language, setLanguage] = useState<Lang>(lang);
  useEffect(() => {
    if (me.data) setName(me.data.name);
  }, [me.data]);
  const save = useMutation({
    mutationFn: () => api<Me>("/auth/me", { method: "PATCH", token, body: { name: name.trim(), language } }),
    onSuccess: (saved) => {
      setLang(language);
      if (session) signIn({ ...session, name: saved.name });
    },
  });
  return (
    <Card title={t("account.profile")}>
      <form
        style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <label style={field}>
          {t("account.name")}
          <input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} style={input} />
        </label>
        <label style={field}>
          {t("team.email")}
          <input
            value={me.data?.email ?? session?.email ?? ""}
            readOnly
            style={{ ...input, color: "var(--color-muted)" }}
          />
        </label>
        <label style={field}>
          {t("account.language")}
          <select value={language} onChange={(e) => setLanguage(e.target.value as Lang)} style={input}>
            <option value="en">English</option>
            <option value="bn" lang="bn">
              বাংলা
            </option>
          </select>
        </label>
        <div style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", gap: 12 }}>
          <button type="submit" style={primaryBtn} disabled={save.isPending || !name.trim()}>
            {t("account.save")}
          </button>
          {save.isSuccess && <span role="status">{t("account.saved")}</span>}
          {save.error && <span style={{ color: "#b3261e" }}>{save.error.message}</span>}
        </div>
      </form>
    </Card>
  );
}

function Devices() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["sessions"],
    queryFn: () => api<{ sessions: Device[] }>("/auth/sessions", { token }),
    enabled: Boolean(token),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["sessions"] });
  const one = useMutation({
    mutationFn: (id: string) => api(`/auth/sessions/${id}`, { method: "DELETE", token }),
    onSuccess: refresh,
  });
  const others = useMutation({
    mutationFn: () => api<{ signedOut: number }>("/auth/sessions/sign-out-others", { token, body: {} }),
    onSuccess: refresh,
  });
  const devices = list.data?.sessions ?? [];
  const hasOthers = devices.some((d) => !d.current);
  return (
    <Card
      title={t("account.devices")}
      action={
        hasOthers && (
          <button
            type="button"
            style={btn}
            disabled={others.isPending}
            onClick={async () => {
              if (await askYes(t("account.signOutOthersAsk"))) others.mutate();
            }}
          >
            {t("account.signOutOthers")}
          </button>
        )
      }
    >
      <p className="r-sub" style={{ margin: "0 0 8px", color: "var(--color-muted)" }}>
        {t("account.devicesSub")}
      </p>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {devices.map((d) => (
          <li
            key={d.id}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              padding: "10px 0",
              borderTop: "1px solid var(--line)",
            }}
          >
            <span aria-hidden="true" style={{ fontSize: 20, width: 28, textAlign: "center" }}>
              {/(iPhone|Android|Mobile|Rally)/i.test(d.userAgent ?? "") ? "📱" : "💻"}
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <b>{deviceName(d.userAgent, t("account.unknownDevice"), t("account.deviceOn"))}</b>
              <br />
              <small style={{ color: "var(--color-muted)" }}>
                {d.current
                  ? t("account.activeNow")
                  : t("account.lastActive").replace("{when}", relative(d.lastUsedAt, lang, t("account.justNow")))}
                {" · "}
                {t("account.signedInOn").replace(
                  "{date}",
                  new Date(d.createdAt).toLocaleDateString(lang === "bn" ? "bn-BD" : "en-GB", { dateStyle: "medium" }),
                )}
              </small>
            </div>
            {d.current ? (
              <span
                style={{
                  padding: "3px 10px",
                  borderRadius: 999,
                  background: "#1e8e3e14",
                  color: "#1e8e3e",
                  fontSize: 12,
                  fontWeight: 650,
                }}
              >
                {t("account.thisDevice")}
              </span>
            ) : (
              <button type="button" style={btn} disabled={one.isPending} onClick={() => one.mutate(d.id)}>
                {t("nav.signOut")}
              </button>
            )}
          </li>
        ))}
      </ul>
      {others.isSuccess && (
        <p role="status" style={{ margin: "8px 0 0" }}>
          {others.data?.signedOut === 1
            ? t("account.signedOutOne")
            : t("account.signedOutOthers").replace("{n}", String(others.data?.signedOut ?? 0))}
        </p>
      )}
      {(one.error ?? others.error) && <p style={{ color: "#b3261e" }}>{(one.error ?? others.error)?.message}</p>}
    </Card>
  );
}

function Password() {
  const { t } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const change = useMutation({
    mutationFn: () => api("/auth/password", { token, body: { currentPassword: current, newPassword: next } }),
    onSuccess: () => {
      setCurrent("");
      setNext("");
      void qc.invalidateQueries({ queryKey: ["sessions"] });
    },
  });
  return (
    <Card title={t("account.password")}>
      <form
        style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          change.mutate();
        }}
      >
        <label style={field}>
          {t("account.currentPassword")}
          <PasswordInput
            label={t("account.currentPassword")}
            autoComplete="current-password"
            required
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            style={input}
          />
        </label>
        <label style={field}>
          {t("auth.newPassword")}
          <PasswordInput
            label={t("auth.newPassword")}
            autoComplete="new-password"
            required
            minLength={8}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            style={input}
          />
          <small style={{ fontWeight: 400, color: "var(--color-muted)" }}>{t("auth.passwordHint")}</small>
        </label>
        <div style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", gap: 12 }}>
          <button type="submit" style={primaryBtn} disabled={change.isPending}>
            {t("account.changePassword")}
          </button>
          {change.isSuccess && <span role="status">{t("account.passwordChanged")}</span>}
          {change.error && <span style={{ color: "#b3261e" }}>{change.error.message}</span>}
        </div>
      </form>
    </Card>
  );
}

/** "Chrome on macOS" from a user-agent string; good enough to recognise your own devices. */
export function deviceName(ua: string | null, unknown: string, pattern: string): string {
  if (!ua) return unknown;
  const browser = /Rally/i.test(ua)
    ? "Rally app"
    : /Edg\//.test(ua)
      ? "Edge"
      : /OPR\//.test(ua)
        ? "Opera"
        : /Firefox\//.test(ua)
          ? "Firefox"
          : /Chrome\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : undefined;
  const os = /iPhone|iPad/.test(ua)
    ? "iPhone"
    : /Android/.test(ua)
      ? "Android"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS X|Macintosh/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : undefined;
  if (browser && os) return pattern.replace("{browser}", browser).replace("{os}", os);
  return browser ?? os ?? ua.slice(0, 40);
}

function relative(iso: string, lang: Lang, justNow: string): string {
  const mins = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
  if (Math.abs(mins) < 2) return justNow;
  const fmt = new Intl.RelativeTimeFormat(lang === "bn" ? "bn-BD" : "en-GB", { numeric: "auto" });
  if (Math.abs(mins) < 60) return fmt.format(mins, "minute");
  if (Math.abs(mins) < 24 * 60) return fmt.format(Math.round(mins / 60), "hour");
  return fmt.format(Math.round(mins / (24 * 60)), "day");
}
