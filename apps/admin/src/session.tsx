import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, isWaking, refreshTokens, tokenTenant, type Agency, type Me, type Tokens } from "./api";

/** Who is signed in. The access token stays in memory only; the refresh token is an HTTP-only cookie (TDD §17.1). */
export interface Session {
  userId: string;
  name: string;
  email?: string;
  /** The agency's name; empty until the user has created or joined one. */
  agency: string;
  tenantId?: string;
  agencySlug?: string;
  trialEndsAt?: string | null;
  /** trialing, active, read_only… (FR-1.4) */
  agencyStatus?: string;
  /** Looking around the public demo, where nothing can be changed (FR-1.15). */
  demo?: boolean;
  accessToken: string;
}

interface SessionState {
  session: Session | null;
  /** True until the first check of the refresh cookie has finished. */
  restoring: boolean;
  signIn: (s: Session) => void;
  /** Opens the public demo, waiting while a sleeping server wakes up. */
  startDemo: () => Promise<void>;
  /** Signs in with email and password. */
  login: (email: string, password: string) => Promise<void>;
  signOut: () => void;
  /** After creating an agency: waits until the user is its owner, then acts in it. */
  enterAgency: (tenantId: string) => Promise<void>;
}

const Ctx = createContext<SessionState | null>(null);

async function withAgency(base: Omit<Session, "agency">): Promise<Session> {
  if (!base.tenantId) return { ...base, agency: "" };
  const a = await api<Agency>("/tenant", { token: base.accessToken });
  return { ...base, agency: a.name, agencySlug: a.slug, trialEndsAt: a.trialEndsAt, agencyStatus: a.status };
}

/** Builds the session from fresh tokens, moving into the user's first agency if the token has none yet. */
async function sessionFrom(tokens: Tokens): Promise<Session> {
  const me = await api<Me>("/auth/me", { token: tokens.accessToken });
  let accessToken = tokens.accessToken;
  let tenantId = tokenTenant(accessToken);
  const first = me.memberships[0]?.tenantId;
  if (!tenantId && first) {
    accessToken = (await api<Tokens>("/auth/switch-agency", { body: { tenantId: first }, token: accessToken }))
      .accessToken;
    tenantId = first;
  }
  return withAgency({
    userId: me.id,
    name: me.name,
    email: me.email,
    accessToken,
    ...(me.demo ? { demo: true } : {}),
    ...(tenantId ? { tenantId } : {}),
  });
}

export function SessionProvider({ children, initial }: { children: ReactNode; initial?: Session | null }) {
  const [session, setSession] = useState<Session | null>(initial ?? null);
  const [restoring, setRestoring] = useState(initial === undefined);

  // A reload loses the in-memory token: swap the cookie for a new one, if there is a cookie.
  useEffect(() => {
    if (initial !== undefined) return;
    let live = true;
    refreshTokens()
      .then(sessionFrom)
      .then((s) => live && setSession(s))
      .catch(() => undefined)
      .finally(() => live && setRestoring(false));
    return () => {
      live = false;
    };
  }, [initial]);

  // Access changed (FR-2.10): swap the token for one with the new roles and status, then reload what is
  // on screen. If the member was removed or suspended the refresh fails and they are signed out.
  const queryClient = useQueryClient();
  useEffect(() => {
    let busy = false;
    const onChange = () => {
      if (busy) return;
      busy = true;
      refreshTokens()
        .then(sessionFrom)
        .then((s) => {
          setSession(s);
          return queryClient.invalidateQueries();
        })
        .catch(() => setSession(null))
        .finally(() => {
          busy = false;
        });
    };
    window.addEventListener("rally:access-changed", onChange);
    return () => window.removeEventListener("rally:access-changed", onChange);
  }, [queryClient]);

  // Keep the 15-minute access token fresh while the tab is open.
  useEffect(() => {
    if (!session?.accessToken) return;
    const id = window.setInterval(() => {
      refreshTokens()
        .then((t) => setSession((s) => (s ? { ...s, accessToken: t.accessToken } : s)))
        // A server that naps or restarts isn't a sign-out: the next turn tries again.
        .catch((e: unknown) => !isWaking(e) && setSession(null));
    }, 12 * 60_000);
    return () => window.clearInterval(id);
  }, [session?.accessToken]);

  const login = useCallback(async (email: string, password: string) => {
    setSession(await sessionFrom(await api<Tokens>("/auth/login", { body: { email, password } })));
  }, []);

  const startDemo = useCallback(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        setSession(await sessionFrom(await api<Tokens>("/auth/demo", { method: "POST" })));
        return;
      } catch (e) {
        // 502 to 504: the free server is still starting, or the demo is being filled.
        if (!isWaking(e) || attempt >= 24) throw e;
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }, []);

  const signOut = useCallback(() => {
    const token = session?.accessToken;
    setSession(null);
    if (token) void api("/auth/logout", { body: {}, token }).catch(() => undefined);
  }, [session?.accessToken]);

  const enterAgency = useCallback(
    async (tenantId: string) => {
      if (!session) return;
      // identity makes the owner when it handles tenant.created, a moment after the agency exists.
      for (let attempt = 0; ; attempt++) {
        try {
          const t = await api<Tokens>("/auth/switch-agency", { body: { tenantId }, token: session.accessToken });
          setSession(await withAgency({ ...session, accessToken: t.accessToken, tenantId }));
          return;
        } catch (e) {
          if (attempt >= 20) throw e;
          await new Promise((r) => setTimeout(r, 300));
        }
      }
    },
    [session],
  );

  const value = useMemo(
    () => ({ session, restoring, signIn: setSession, login, startDemo, signOut, enterAgency }),
    [session, restoring, login, startDemo, signOut, enterAgency],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}

/** Development builds can still open the shell without the API, as a demo planner. */
export const DEMO_SESSION: Session = {
  userId: "u_demo",
  name: "Demo Planner",
  agency: "Alpha Events",
  accessToken: "",
};
