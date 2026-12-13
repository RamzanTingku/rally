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
import { useEffect } from "react";
import { I18nProvider, useI18n, type Lang } from "./i18n";
import { ACCOUNT, NAV } from "./nav";
import { SessionProvider, useSession, type Session } from "./session";
import { InboxPage } from "./inbox";
import { PipelinePage } from "./pipeline";
import { LiveUpdates, ReminderAlerts } from "./live";
import {
  CreateAgencyPage,
  ForgotPasswordPage,
  ResetPasswordPage,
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
      item.path === "/inbox" ? InboxPage : item.path === "/pipeline" ? PipelinePage : () => <Section item={item} />,
  }),
);

const routeTree = root.addChildren([
  signIn,
  signUp,
  forgot,
  verifyEmail,
  resetPassword,
  createAgency,
  signedIn.addChildren(sections),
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
  return (
    <div style={{ display: "grid", gridTemplateColumns: "232px 1fr", minHeight: "100vh" }}>
      <nav aria-label={t("nav.main")} style={sidebar}>
        <div style={{ fontFamily: "var(--font-heading)", fontSize: 22, padding: "var(--space-4)" }}>
          {t("app.name")}
        </div>
        <div style={{ padding: "0 var(--space-4) var(--space-4)", color: "#b9bcc2", fontSize: 13 }}>
          {session?.agency}
          {session?.trialEndsAt && (
            <div
              style={{
                marginTop: 6,
                display: "inline-block",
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
        {NAV.map((n) => (
          <Link
            key={n.path}
            to={n.path as "/"}
            style={navLink}
            activeProps={{ style: { ...navLink, ...active } }}
            activeOptions={{ exact: true }}
          >
            {t(n.label)}
          </Link>
        ))}
        <div style={{ marginTop: "auto", borderTop: "1px solid #3a3f46" }}>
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
      <div style={{ background: "var(--color-paper)" }}>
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
    <main style={{ padding: "var(--space-6)" }}>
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
export function App(props: { history?: RouterHistory; session?: Session | null; lang?: Lang } = {}) {
  const router = createAppRouter(props.history);
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider {...(props.lang ? { initial: props.lang } : {})}>
        <SessionProvider {...(props.session !== undefined ? { initial: props.session } : {})}>
          <RouterInvalidator router={router} />
        </SessionProvider>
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
  if (restoring) return null;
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
  position: "sticky",
  top: 0,
  height: "100vh",
  overflowY: "auto",
} as const;
const navLink = {
  display: "block",
  color: "var(--color-surface)",
  textDecoration: "none",
  padding: "var(--space-2) var(--space-4)",
  minHeight: 36,
  font: "inherit",
  cursor: "pointer",
} as const;
const active = { background: "var(--color-blue)", fontWeight: 600 } as const;
