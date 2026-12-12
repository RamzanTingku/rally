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
import { DEMO_SESSION, SessionProvider, useSession, type Session } from "./session";

interface RouterContext {
  signedIn: boolean;
}

const root = createRootRouteWithContext<RouterContext>()({
  component: () => <Outlet />,
  notFoundComponent: NotFound,
});

const signIn = createRoute({
  getParentRoute: () => root,
  path: "/sign-in",
  beforeLoad: ({ context }) => {
    if (context.signedIn) throw redirect({ to: "/" });
  },
  component: SignIn,
});

/** Everything else needs a session; without one the visitor goes to /sign-in. */
const signedIn = createRoute({
  getParentRoute: () => root,
  id: "signed-in",
  beforeLoad: ({ context }) => {
    if (!context.signedIn) throw redirect({ to: "/sign-in" });
  },
  component: Shell,
});

const sections = [...NAV, ACCOUNT].map((item) =>
  createRoute({ getParentRoute: () => signedIn, path: item.path, component: () => <Section item={item} /> }),
);

const routeTree = root.addChildren([signIn, signedIn.addChildren(sections)]);

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, context: { signedIn: false }, ...(history ? { history } : {}) });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

function SignIn() {
  const { t } = useI18n();
  const { signIn } = useSession();
  return (
    <main style={{ maxWidth: 420, margin: "10vh auto", padding: "var(--space-6)" }}>
      <h1 style={{ fontFamily: "var(--font-heading)" }}>{t("signIn.title")}</h1>
      <p style={{ color: "var(--color-muted)" }}>{t("signIn.notYet")}</p>
      {import.meta.env.DEV && (
        <button type="button" style={button} onClick={() => signIn(DEMO_SESSION)}>
          {t("signIn.demo")}
        </button>
      )}
      <LanguageSwitch />
    </main>
  );
}

function Shell() {
  const { t } = useI18n();
  const { session, signOut } = useSession();
  return (
    <div style={{ display: "grid", gridTemplateColumns: "232px 1fr", minHeight: "100vh" }}>
      <nav aria-label={t("nav.main")} style={sidebar}>
        <div style={{ fontFamily: "var(--font-heading)", fontSize: 22, padding: "var(--space-4)" }}>
          {t("app.name")}
        </div>
        <div style={{ padding: "0 var(--space-4) var(--space-4)", color: "#b9bcc2", fontSize: 13 }}>
          {session?.agency}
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
        <SessionProvider initial={props.session ?? null}>
          <RouterInvalidator router={router} />
        </SessionProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}

function RouterInvalidator({ router }: { router: ReturnType<typeof createAppRouter> }) {
  const { session } = useSession();
  useEffect(() => {
    void router.invalidate();
  }, [session, router]);
  return <RouterProvider router={router} context={{ signedIn: session !== null }} />;
}

export { createMemoryHistory };

const button = {
  minHeight: "var(--touch-min)",
  padding: "0 var(--space-5)",
  background: "var(--color-blue)",
  color: "var(--color-surface)",
  border: 0,
  borderRadius: "var(--radius-control)",
  font: "inherit",
  fontWeight: 600,
  cursor: "pointer",
  marginRight: "var(--space-3)",
} as const;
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
