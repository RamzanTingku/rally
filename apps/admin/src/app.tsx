import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Link,
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  redirect,
  type RouterHistory,
} from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SLOW_MS } from "./api";
import { AskHost } from "./question";
import { I18nProvider, useI18n, type Lang } from "./i18n";
import type { MessageKey } from "./i18n";
import { ACCOUNT, NAV } from "./nav";
import { SessionProvider, useSession, type Session } from "./session";
import { Splash } from "./splash";
import { InboxPage } from "./inbox";
import { PipelinePage } from "./pipeline";
import { DashboardPage } from "./dashboard";
import { ClientsPage } from "./clients";
import { TeamPage } from "./team";
import { RequestStatus, ScreenError } from "./states";
import { AccountPage } from "./account";
import { AskPage } from "./ask";
import { FormsPage } from "./forms";
import { VendorsPage } from "./vendors";
import { CataloguePage } from "./catalogue";
import { FinancePage } from "./finance";
import { EventPage, EventsPage } from "./events";
import { QuoteEditorPage, QuotesPage } from "./quotes";
import { LiveUpdates, ReminderAlerts } from "./live";
import { Count, useSeconds, WakeGate } from "./wake";
import {
  CreateAgencyPage,
  DemoPage,
  ForgotPasswordPage,
  ResetPasswordPage,
  JoinPage,
  SignInPage,
  SignUpPage,
  VerifyEmailPage,
} from "./auth-pages";

interface RouterContext {
  signedIn: boolean;
  /** Signed in and acting in an agency. */
  hasAgency: boolean;
}

const root = createRootRouteWithContext<RouterContext>()({
  component: () => <Outlet />,
  notFoundComponent: NotFound,
  errorComponent: ScreenError,
});

/** Pages for visitors who aren't signed in; a signed-in user goes to the dashboard instead. */
const guestOnly = ({ context }: { context: RouterContext }) => {
  if (context.signedIn) throw redirect({ to: "/" });
};
const signIn = createRoute({
  getParentRoute: () => root,
  path: "/sign-in",
  beforeLoad: guestOnly,
  component: SignInPage,
});
const demo = createRoute({ getParentRoute: () => root, path: "/demo", beforeLoad: guestOnly, component: DemoPage });
const signUp = createRoute({
  getParentRoute: () => root,
  path: "/sign-up",
  beforeLoad: guestOnly,
  component: SignUpPage,
});
const forgot = createRoute({
  getParentRoute: () => root,
  path: "/forgot-password",
  beforeLoad: guestOnly,
  component: ForgotPasswordPage,
});
// Links from emails work whether or not someone is signed in on this browser.
const verifyEmail = createRoute({ getParentRoute: () => root, path: "/verify-email", component: VerifyEmailPage });
const createAgency = createRoute({
  getParentRoute: () => root,
  path: "/create-agency",
  beforeLoad: ({ context }) => {
    if (!context.signedIn) throw redirect({ to: "/sign-in" });
    if (context.hasAgency) throw redirect({ to: "/" });
  },
  component: CreateAgencyPage,
});
const join = createRoute({ getParentRoute: () => root, path: "/join", component: JoinPage });
const resetPassword = createRoute({
  getParentRoute: () => root,
  path: "/reset-password",
  component: ResetPasswordPage,
});

/** Everything else needs a session; without one the visitor goes to /sign-in. */
const signedIn = createRoute({
  getParentRoute: () => root,
  id: "signed-in",
  beforeLoad: ({ context }) => {
    if (!context.signedIn) throw redirect({ to: "/sign-in" });
    if (!context.hasAgency) throw redirect({ to: "/create-agency" });
  },
  component: Shell,
});

const sections = [...NAV, ACCOUNT].map((item) =>
  createRoute({
    getParentRoute: () => signedIn,
    path: item.path,
    component:
      item.path === "/"
        ? DashboardPage
        : item.path === "/inbox"
          ? InboxPage
          : item.path === "/pipeline"
            ? PipelinePage
            : item.path === "/clients"
              ? ClientsPage
              : item.path === "/catalogue"
                ? CataloguePage
                : item.path === "/quotes"
                  ? QuotesPage
                  : item.path === "/finance"
                    ? FinancePage
                    : item.path === "/events"
                      ? EventsPage
                      : item.path === "/settings"
                        ? TeamPage
                        : item.path === "/vendors"
                          ? VendorsPage
                          : item.path === "/account"
                            ? AccountPage
                            : item.path === "/forms"
                              ? FormsPage
                              : item.path === "/reports"
                                ? AskPage
                                : () => <Section item={item} />,
  }),
);

const eventPage = createRoute({
  getParentRoute: () => signedIn,
  path: "/events/$eventId",
  component: EventPage,
});

const quoteEditor = createRoute({
  getParentRoute: () => signedIn,
  path: "/quotes/$quoteId",
  component: QuoteEditorPage,
});

const routeTree = root.addChildren([
  signIn,
  demo,
  signUp,
  forgot,
  verifyEmail,
  resetPassword,
  join,
  createAgency,
  signedIn.addChildren([...sections, quoteEditor, eventPage]),
]);

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, context: { signedIn: false, hasAgency: false }, ...(history ? { history } : {}) });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

function Shell() {
  const { t, lang } = useI18n();
  const { session, signOut } = useSession();
  // On tablets and phones the menu is folded away behind a button; choosing a page folds it again.
  const [menu, setMenu] = useState(false);
  return (
    <div className="r-shell">
      <nav
        aria-label={t("nav.main")}
        style={sidebar}
        className={menu ? "r-nav r-open" : "r-nav"}
        onClick={(e) => {
          if ((e.target as Element).closest("a")) setMenu(false);
        }}
      >
        <div className="r-brand" style={{ display: "flex", alignItems: "center", gap: 10, padding: "20px 22px 6px" }}>
          <span
            aria-hidden="true"
            style={{
              width: 30,
              height: 30,
              borderRadius: 9,
              background: "linear-gradient(135deg, #f2a33a, #e2572b)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontWeight: 800,
              color: "#fff",
            }}
          >
            R
          </span>
          <span style={{ fontFamily: "var(--font-heading)", fontSize: 20, fontWeight: 750 }}>{t("app.name")}</span>
          <button type="button" className="r-menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            ☰ {t("nav.menu")}
          </button>
        </div>
        <div
          style={{
            margin: "10px 12px 8px",
            padding: "10px 12px",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "6px 10px",
            borderRadius: 10,
            background: "rgba(255,255,255,.06)",
            color: "#e7e9ec",
            fontSize: 14,
            fontWeight: 600,
          }}
        >
          {session?.agency}
          {session?.trialEndsAt && session.agencyStatus !== "read_only" && !session.demo && (
            <div
              style={{
                padding: "2px 8px",
                borderRadius: 999,
                background: "#f2a81d",
                color: "#1b1f24",
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {t("trial.endsOn").replace(
                "{date}",
                new Date(session.trialEndsAt).toLocaleDateString(lang === "bn" ? "bn-BD" : "en-GB", {
                  day: "numeric",
                  month: "short",
                }),
              )}
            </div>
          )}
        </div>
        {NAV.map((n) => [
          GROUP_BEFORE[n.path] && (
            <div key={`g-${n.path}`} className="r-group">
              {t(GROUP_BEFORE[n.path]!)}
            </div>
          ),
          <Link
            key={n.path}
            to={n.path as "/"}
            style={navLink}
            activeProps={{ style: { ...navLink, ...active } }}
            activeOptions={{ exact: true }}
          >
            {t(n.label)}
          </Link>,
        ])}
        <div style={{ marginTop: "auto", borderTop: "1px solid rgba(255,255,255,.08)", padding: "8px 0 12px" }}>
          <Link to={ACCOUNT.path as "/"} style={navLink} activeProps={{ style: { ...navLink, ...active } }}>
            {t(ACCOUNT.label)} · {session?.name}
          </Link>
          <LanguageSwitch dark />
          <button
            type="button"
            onClick={signOut}
            style={{ ...navLink, background: "none", border: 0, width: "100%", textAlign: "left" }}
          >
            {t("nav.signOut")}
          </button>
        </div>
      </nav>
      <div style={{ background: "var(--color-paper)", minWidth: 0 }}>
        <WakeNote />
        {session?.demo && (
          <p
            role="status"
            style={{ margin: 0, padding: "10px 24px", background: "#fdf3dc", color: "#5c4308", fontSize: 14 }}
          >
            <b>{t("demo.title")}</b> {t("demo.body")}{" "}
            <button
              type="button"
              onClick={signOut}
              style={{
                border: 0,
                background: "none",
                padding: 0,
                font: "inherit",
                fontWeight: 600,
                color: "inherit",
                textDecoration: "underline",
                cursor: "pointer",
              }}
            >
              {t("demo.leave")}
            </button>
          </p>
        )}
        {session?.agencyStatus === "read_only" && (
          <p
            role="status"
            data-testid="read-only"
            style={{ margin: 0, padding: "12px 24px", background: "#fdecea", color: "#7a1f1a", fontSize: 14 }}
          >
            <b>{t("readOnly.title")}</b> {t("readOnly.body")}
          </p>
        )}
        <PlanLimitNote />
        <Outlet />
      </div>
      <LiveUpdates />
      <ReminderAlerts />
    </div>
  );
}

function Section({ item }: { item: (typeof NAV)[number] }) {
  const { t } = useI18n();
  return (
    <main className="r-page">
      <h1 style={{ fontFamily: "var(--font-heading)", marginTop: 0 }}>{t(item.label)}</h1>
      <p>{item.purpose}</p>
      <p style={{ color: "var(--color-muted)" }}>{t("page.comingSoon")}</p>
    </main>
  );
}

function NotFound() {
  const { t } = useI18n();
  return (
    <main style={{ padding: "var(--space-6)" }}>
      <h1 style={{ fontFamily: "var(--font-heading)" }}>{t("notFound.title")}</h1>
      <Link to="/">{t("notFound.back")}</Link>
    </main>
  );
}

function LanguageSwitch({ dark = false }: { dark?: boolean }) {
  const { lang, setLang, t } = useI18n();
  return (
    <button
      type="button"
      lang={lang === "en" ? "bn" : "en"}
      onClick={() => setLang(lang === "en" ? "bn" : "en")}
      style={{
        ...(dark ? navLink : link),
        background: "none",
        border: 0,
        width: dark ? "100%" : "auto",
        textAlign: "left",
      }}
    >
      {t("lang.switch")}
    </button>
  );
}

/** Keeps the router's idea of the session in step and re-runs the guards when it changes. */
export function App(
  props: { history?: RouterHistory; session?: Session | null; lang?: Lang; waitForServer?: boolean } = {},
) {
  const router = createAppRouter(props.history);
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });
  const app = (
    <SessionProvider {...(props.session !== undefined ? { initial: props.session } : {})}>
      <RouterInvalidator router={router} />
      <RequestStatus />
      <AskHost />
    </SessionProvider>
  );
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider {...(props.lang ? { initial: props.lang } : {})}>
        {props.waitForServer ? <WakeGate>{app}</WakeGate> : app}
      </I18nProvider>
    </QueryClientProvider>
  );
}

function RouterInvalidator({ router }: { router: ReturnType<typeof createAppRouter> }) {
  const { session, restoring } = useSession();
  // Don't run the route guards before the cookie check has said whether someone is signed in.
  useEffect(() => {
    if (!restoring) void router.invalidate();
  }, [session, restoring, router]);
  if (restoring) return <Splash />;
  return (
    <RouterProvider router={router} context={{ signedIn: session !== null, hasAgency: Boolean(session?.agency) }} />
  );
}

export { createMemoryHistory };

const link = { color: "var(--color-blue)", font: "inherit", cursor: "pointer", padding: "var(--space-3)" } as const;
const sidebar = {
  background: "var(--color-nav)",
  color: "var(--color-surface)",
  display: "flex",
  flexDirection: "column",
} as const;
const navLink = {
  display: "block",
  color: "#c9ced4",
  textDecoration: "none",
  padding: "7px 12px",
  font: "inherit",
  fontSize: 14,
  cursor: "pointer",
} as const;
const active = { background: "rgba(47,95,224,.9)", color: "#fff", fontWeight: 600 } as const;
/** Section headings in the sidebar, shown before these items. */
const GROUP_BEFORE: Record<string, MessageKey> = {
  "/inbox": "nav.groupSell",
  "/catalogue": "nav.groupPlan",
  "/finance": "nav.groupRun",
};

/** FR-1.2: when the API refuses because of the plan, say so plainly and what to do, until it's closed. */
function PlanLimitNote() {
  const { t } = useI18n();
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setMessage((e as CustomEvent<string>).detail);
    window.addEventListener("rally:plan-limit", on);
    return () => window.removeEventListener("rally:plan-limit", on);
  }, []);
  if (!message) return null;
  return (
    <div
      role="alert"
      data-testid="plan-limit"
      style={{
        display: "flex",
        gap: 12,
        alignItems: "center",
        padding: "12px 24px",
        background: "#eef2fb",
        color: "#1f3a6e",
        fontSize: 14,
      }}
    >
      <span style={{ flex: 1 }}>
        <b>{t("plan.limitTitle")}</b> {message} {t("plan.upgradeHow")}
      </span>
      <button
        type="button"
        onClick={() => setMessage(null)}
        style={{ border: 0, background: "none", cursor: "pointer" }}
      >
        {t("plan.close")}
      </button>
    </div>
  );
}

/** On the free plan the API sleeps when idle; a call that waits over 4 s says so instead of looking stuck (BRD R6). */
function WakeNote() {
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    const on = (e: Event) => setWaiting((e as CustomEvent<number>).detail);
    window.addEventListener("rally:slow", on);
    return () => window.removeEventListener("rally:slow", on);
  }, []);
  return waiting > 0 ? <WakeBar /> : null;
}

function WakeBar() {
  const { t } = useI18n();
  // The bar shows only once a call has already waited this long.
  const seconds = useSeconds() + SLOW_MS / 1000;
  return (
    <p
      role="status"
      style={{
        margin: 0,
        padding: "10px 24px",
        background: "#fff4e0",
        color: "#7a4b00",
        fontSize: 14,
        fontWeight: 600,
      }}
    >
      {t("wake.note")} <Count seconds={seconds} size={18} />
    </p>
  );
}
