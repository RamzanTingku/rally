import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { api, ApiError } from "./api";
import { useI18n, type MessageKey } from "./i18n";
import { PasswordInput } from "./password-input";
import { DEMO_SESSION, useSession } from "./session";
import { RunSheet } from "./videos";
import { Count, useSeconds } from "./wake";

/** Split layout from the design (admin/SignIn): brand panel on the left, the form on the right. */
function AuthLayout({ children, tour = false }: { children: ReactNode; tour?: boolean }) {
  const { t, lang, setLang } = useI18n();
  return (
    <div style={{ display: "flex", flexWrap: "wrap", minHeight: "100vh", background: "var(--color-paper)" }}>
      <aside style={brand}>
        <div style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 26 }}>{t("app.name")}</div>
        {tour ? (
          <div className="r-tour">
            <p>{t("videos.lead")}</p>
            <RunSheet />
            <a href="/videos">{t("videos.all")}</a>
          </div>
        ) : (
          <div>
            <p style={{ fontFamily: "var(--font-heading)", fontSize: 38, lineHeight: 1.15, maxWidth: 440, margin: 0 }}>
              {t("auth.tagline")}
            </p>
            <p style={{ color: "#b9b6ae", marginTop: 24 }}>{t("auth.steps")}</p>
          </div>
        )}
        <button
          type="button"
          onClick={() => setLang(lang === "en" ? "bn" : "en")}
          lang={lang === "en" ? "bn" : "en"}
          style={{ ...linkButton, color: "#b9b6ae", padding: 0, alignSelf: "flex-start" }}
        >
          {t("lang.switch")}
        </button>
      </aside>
      <main style={{ flex: "1 1 420px", display: "flex", alignItems: "center", justifyContent: "center", padding: 40 }}>
        <div style={{ width: "100%", maxWidth: 380, display: "flex", flexDirection: "column", gap: 16 }}>
          {children}
        </div>
      </main>
    </div>
  );
}

/** Submits, shows "please wait", and turns API problems into an alert and per-field messages. */
function useForm(run: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await run();
    } catch (err) {
      if (err instanceof ApiError) {
        const f = Object.fromEntries((err.problem.errors ?? []).map((x) => [x.path.replace(/^body\./, ""), x.message]));
        setFields(f);
        setError(Object.keys(f).length ? null : err.message);
      } else setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, fields, onSubmit };
}

function Field(props: {
  label: string;
  type?: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  error?: string | undefined;
  hint?: string;
}) {
  const id = useRef(`f${Math.random().toString(36).slice(2)}`).current;
  const shared = {
    value: props.value,
    required: true,
    autoComplete: props.autoComplete,
    onChange: (e: ChangeEvent<HTMLInputElement>) => props.onChange(e.target.value),
    "aria-invalid": props.error ? true : undefined,
    "aria-describedby": props.error || props.hint ? id : undefined,
    style: { ...input, ...(props.error ? { borderColor: "var(--color-red, #c0392b)" } : {}) },
  };
  return (
    <label style={label}>
      {props.label}
      {props.type === "password" ? (
        <PasswordInput label={props.label} {...shared} />
      ) : (
        <input type={props.type ?? "text"} {...shared} />
      )}
      {(props.error ?? props.hint) && (
        <span
          id={id}
          style={{ fontWeight: 400, color: props.error ? "var(--color-red, #c0392b)" : "var(--color-muted)" }}
        >
          {props.error ?? props.hint}
        </span>
      )}
    </label>
  );
}

function Alert({ children, tone = "error" }: { children: ReactNode; tone?: "error" | "ok" }) {
  return (
    <div role={tone === "error" ? "alert" : "status"} style={{ ...alert, ...(tone === "ok" ? alertOk : {}) }}>
      {children}
    </div>
  );
}

const Submit = ({ busy, children }: { busy: boolean; children: ReactNode }) => {
  const { t } = useI18n();
  return (
    <button type="submit" disabled={busy} style={{ ...primary, opacity: busy ? 0.7 : 1 }}>
      {busy ? t("auth.working") : children}
    </button>
  );
};

export function SignInPage() {
  const { t } = useI18n();
  const { login, signIn } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const form = useForm(() => login(email, password));
  return (
    <AuthLayout tour>
      <h1 style={h1}>{t("signIn.title")}</h1>
      <p style={lead}>
        {t("signIn.welcome")} <Link to="/sign-up">{t("signIn.trial")}</Link>
      </p>
      <form onSubmit={form.onSubmit} style={stack} noValidate={false}>
        {form.error && <Alert>{form.error}</Alert>}
        <Field
          label={t("auth.email")}
          type="email"
          value={email}
          onChange={setEmail}
          autoComplete="username"
          error={form.fields.email}
        />
        <Field
          label={t("auth.password")}
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          error={form.fields.password}
        />
        <div style={{ textAlign: "right", fontSize: 14 }}>
          <Link to="/forgot-password">{t("signIn.forgot")}</Link>
        </div>
        <Submit busy={form.busy}>{t("signIn.submit")}</Submit>
      </form>
      <DemoLink />
      {import.meta.env.DEV && (
        <button type="button" style={secondary} onClick={() => signIn(DEMO_SESSION)}>
          {t("signIn.demo")}
        </button>
      )}
    </AuthLayout>
  );
}

/** Shown only where the public demo is open; the live environment has none. */
function DemoLink() {
  const { t } = useI18n();
  const demo = useQuery({
    queryKey: ["demo"],
    queryFn: () => api<{ ready: boolean }>("/auth/demo"),
    retry: false,
    staleTime: Infinity,
  });
  if (!demo.data) return null;
  return (
    <p style={{ margin: 0, textAlign: "center" }}>
      <Link
        to="/demo"
        style={{
          ...secondary,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxSizing: "border-box",
          textDecoration: "none",
        }}
      >
        {t("demo.open")}
      </Link>
      <small style={{ color: "var(--color-muted)" }}>{t("demo.noSignUp")}</small>
    </p>
  );
}

/** /demo: a link that opens the demo straight away (FR-1.15). */
export function DemoPage() {
  const { t } = useI18n();
  const { startDemo } = useSession();
  const seconds = useSeconds();
  const [error, setError] = useState<string | null>(null);
  const begun = useRef(false);
  const open = useCallback(() => {
    setError(null);
    startDemo().catch((e: Error) => setError(e.message));
  }, [startDemo]);
  useEffect(() => {
    if (begun.current) return;
    begun.current = true;
    open();
  }, [open]);
  return (
    <AuthLayout>
      <h1 style={h1}>{t("demo.opening")}</h1>
      {error ? (
        <>
          <Alert>{error}</Alert>
          <button type="button" style={primary} onClick={open}>
            {t("demo.again")}
          </button>
        </>
      ) : (
        <>
          <Count seconds={seconds} size={56} />
          <p role="status" style={lead}>
            {t("demo.wait")}
          </p>
        </>
      )}
      <Link to="/sign-in">{t("auth.backToSignIn")}</Link>
    </AuthLayout>
  );
}

export function SignUpPage() {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm(async () => {
    await api("/auth/register", { body: { name, email, password } });
    setSentTo(email);
  });
  if (sentTo) {
    return (
      <AuthLayout>
        <h1 style={h1}>{t("checkEmail.title")}</h1>
        <p style={lead}>{t("checkEmail.body").replace("{email}", sentTo)}</p>
        <Link to="/sign-in">{t("auth.backToSignIn")}</Link>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout tour>
      <h1 style={h1}>{t("signUp.title")}</h1>
      <p style={lead}>
        {t("signUp.lead")} <Link to="/sign-in">{t("signIn.submit")}</Link>
      </p>
      <form onSubmit={form.onSubmit} style={stack}>
        {form.error && <Alert>{form.error}</Alert>}
        <Field label={t("auth.name")} value={name} onChange={setName} autoComplete="name" error={form.fields.name} />
        <Field
          label={t("auth.email")}
          type="email"
          value={email}
          onChange={setEmail}
          autoComplete="email"
          error={form.fields.email}
        />
        <Field
          label={t("auth.password")}
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          error={form.fields.password}
          hint={t("auth.passwordHint")}
        />
        <Submit busy={form.busy}>{t("signUp.submit")}</Submit>
      </form>
    </AuthLayout>
  );
}

export function VerifyEmailPage() {
  const { t } = useI18n();
  const { token } = useSearch({ strict: false }) as { token?: string };
  const [state, setState] = useState<"working" | "done" | string>("working");
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    api("/auth/verify-email", { body: { token: token ?? "" } })
      .then(() => setState("done"))
      .catch((e: unknown) => setState(e instanceof Error ? e.message : String(e)));
  }, [token]);
  return (
    <AuthLayout>
      <h1 style={h1}>
        {state === "working" ? t("verify.title") : state === "done" ? t("verify.done") : t("verify.failed")}
      </h1>
      {state === "done" && <Alert tone="ok">{t("verify.doneBody")}</Alert>}
      {state !== "working" && state !== "done" && <Alert>{state}</Alert>}
      <Link to="/sign-in">{t("auth.backToSignIn")}</Link>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const form = useForm(async () => {
    await api("/auth/password/forgot", { body: { email } });
    setSent(true);
  });
  return (
    <AuthLayout>
      <h1 style={h1}>{t("forgot.title")}</h1>
      <p style={lead}>{t("forgot.lead")}</p>
      {sent ? (
        <Alert tone="ok">{t("forgot.sent")}</Alert>
      ) : (
        <form onSubmit={form.onSubmit} style={stack}>
          {form.error && <Alert>{form.error}</Alert>}
          <Field
            label={t("auth.email")}
            type="email"
            value={email}
            onChange={setEmail}
            autoComplete="email"
            error={form.fields.email}
          />
          <Submit busy={form.busy}>{t("forgot.submit")}</Submit>
        </form>
      )}
      <Link to="/sign-in">{t("auth.backToSignIn")}</Link>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { token } = useSearch({ strict: false }) as { token?: string };
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const form = useForm(async () => {
    await api("/auth/password/reset", { body: { token: token ?? "", password } });
    setDone(true);
  });
  return (
    <AuthLayout>
      <h1 style={h1}>{t("reset.title")}</h1>
      {done ? (
        <>
          <Alert tone="ok">{t("reset.done")}</Alert>
          <button type="button" style={primary} onClick={() => void navigate({ to: "/sign-in" })}>
            {t("signIn.submit")}
          </button>
        </>
      ) : (
        <form onSubmit={form.onSubmit} style={stack}>
          {form.error && <Alert>{form.error}</Alert>}
          <Field
            label={t("auth.newPassword")}
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            error={form.fields.password}
            hint={t("auth.passwordHint")}
          />
          <Submit busy={form.busy}>{t("reset.submit")}</Submit>
        </form>
      )}
    </AuthLayout>
  );
}

/** Joining an agency from an emailed invitation (FR-2.4). */
export function JoinPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { token } = useSearch({ strict: false }) as { token?: string };
  const [invite, setInvite] = useState<{ email: string; role: string; hasAccount: boolean } | null>(null);
  const [bad, setBad] = useState(false);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  useEffect(() => {
    api<{ email: string; role: string; hasAccount: boolean }>(`/public/invites/${encodeURIComponent(token ?? "")}`)
      .then(setInvite)
      .catch(() => setBad(true));
  }, [token]);
  const form = useForm(async () => {
    await api(`/public/invites/${encodeURIComponent(token ?? "")}/accept`, {
      body: invite?.hasAccount ? { password } : { name, password },
    });
    setDone(true);
  });
  return (
    <AuthLayout>
      <h1 style={h1}>{t("join.title")}</h1>
      {bad ? (
        <Alert>{t("join.bad")}</Alert>
      ) : !invite ? (
        <p>…</p>
      ) : done ? (
        <>
          <Alert tone="ok">{t("join.done")}</Alert>
          <button type="button" style={primary} onClick={() => void navigate({ to: "/sign-in" })}>
            {t("signIn.submit")}
          </button>
        </>
      ) : (
        <form onSubmit={form.onSubmit} style={stack}>
          <p style={{ margin: 0 }}>
            {t("join.as")
              .replace("{email}", invite.email)
              .replace("{role}", t(`team.role.${invite.role}` as MessageKey))}
          </p>
          {form.error && <Alert>{form.error}</Alert>}
          {!invite.hasAccount && (
            <Field
              label={t("auth.name")}
              value={name}
              onChange={setName}
              autoComplete="name"
              error={form.fields.name}
            />
          )}
          <Field
            label={invite.hasAccount ? t("auth.password") : t("auth.newPassword")}
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete={invite.hasAccount ? "current-password" : "new-password"}
            error={form.fields.password}
            {...(invite.hasAccount ? {} : { hint: t("auth.passwordHint") })}
          />
          <Submit busy={form.busy}>{t("join.submit")}</Submit>
        </form>
      )}
    </AuthLayout>
  );
}

const brand = {
  flex: "1 1 420px",
  background: "var(--color-nav)",
  color: "#e9e7e1",
  padding: 48,
  display: "flex",
  flexDirection: "column",
  justifyContent: "space-between",
  gap: 32,
} as const;
const h1 = { fontFamily: "var(--font-heading)", fontSize: 30, margin: 0 } as const;
const lead = { margin: 0, color: "var(--color-muted)", fontSize: 15 } as const;
const stack = { display: "flex", flexDirection: "column", gap: 16 } as const;
const label = { display: "flex", flexDirection: "column", gap: 6, fontSize: 13, fontWeight: 600 } as const;
const input = {
  height: 44,
  padding: "0 12px",
  border: "1.5px solid #d8d5cc",
  borderRadius: 8,
  font: "inherit",
  fontSize: 15,
  fontWeight: 400,
  background: "#fff",
} as const;
const primary = {
  height: 44,
  background: "var(--color-blue)",
  color: "#fff",
  border: 0,
  borderRadius: 8,
  font: "inherit",
  fontWeight: 600,
  cursor: "pointer",
} as const;
const secondary = {
  ...primary,
  background: "#fff",
  color: "var(--color-ink, #1b1f24)",
  border: "1.5px solid #d8d5cc",
} as const;
const linkButton = { background: "none", border: 0, font: "inherit", cursor: "pointer" } as const;
const alert = {
  padding: "10px 12px",
  borderRadius: 8,
  background: "#fdecea",
  color: "#8a1c12",
  fontSize: 14,
} as const;
const alertOk = { background: "#e6f4ea", color: "#1e5b2e" } as const;

/** Turns "Alpha Events Ltd." into "alpha-events-ltd". */
export const slugify = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/** FR-1.1: a signed-in user without an agency creates one, on a 14-day Pro trial. */
export function CreateAgencyPage() {
  const { t } = useI18n();
  const { session, enterAgency, signOut } = useSession();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [country, setCountry] = useState("BD");
  const [currency, setCurrency] = useState("BDT");
  const [slugState, setSlugState] = useState<{ available: boolean; reason?: string } | null>(null);
  const effectiveSlug = slugTouched ? slug : slugify(name);

  useEffect(() => {
    if (effectiveSlug.length < 3 || !session) return setSlugState(null);
    const id = window.setTimeout(() => {
      api<{ available: boolean; reason?: string }>(`/tenant/slug-available?slug=${encodeURIComponent(effectiveSlug)}`, {
        token: session.accessToken,
      })
        .then(setSlugState)
        .catch(() => setSlugState(null));
    }, 300);
    return () => window.clearTimeout(id);
  }, [effectiveSlug, session]);

  const form = useForm(async () => {
    if (!session) return;
    const agency = await api<{ id: string }>("/tenant", {
      token: session.accessToken,
      body: { name, slug: effectiveSlug, country, currency, contactEmail: session.email ?? "" },
    });
    await enterAgency(agency.id);
  });

  return (
    <AuthLayout>
      <h1 style={h1}>{t("agency.title")}</h1>
      <p style={lead}>{t("agency.lead")}</p>
      <form onSubmit={form.onSubmit} style={stack}>
        {form.error && <Alert>{form.error}</Alert>}
        <Field
          label={t("agency.name")}
          value={name}
          onChange={setName}
          autoComplete="organization"
          error={form.fields.name}
        />
        <Field
          label={t("agency.slug")}
          value={effectiveSlug}
          onChange={(v) => {
            setSlugTouched(true);
            setSlug(v.toLowerCase());
          }}
          autoComplete="off"
          error={form.fields.slug ?? (slugState && !slugState.available ? slugState.reason : undefined)}
          hint={
            slugState?.available
              ? `✓ ${effectiveSlug}.rally.app ${t("agency.slugFree")}`
              : `${effectiveSlug || "…"}.rally.app`
          }
        />
        <div style={{ display: "flex", gap: 12 }}>
          <label style={{ ...label, flex: 1 }}>
            {t("agency.country")}
            <select value={country} onChange={(e) => setCountry(e.target.value)} style={input}>
              <option value="BD">Bangladesh</option>
              <option value="IN">India</option>
              <option value="GB">United Kingdom</option>
              <option value="US">United States</option>
              <option value="AE">United Arab Emirates</option>
            </select>
          </label>
          <label style={{ ...label, flex: 1 }}>
            {t("agency.currency")}
            <select value={currency} onChange={(e) => setCurrency(e.target.value)} style={input}>
              {["BDT", "INR", "GBP", "USD", "AED"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        </div>
        <Submit busy={form.busy}>{t("agency.submit")}</Submit>
      </form>
      <button
        type="button"
        onClick={signOut}
        style={{ ...linkButton, color: "var(--color-blue)", textAlign: "left", padding: 0 }}
      >
        {t("nav.signOut")}
      </button>
    </AuthLayout>
  );
}
