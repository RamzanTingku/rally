import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, refreshTokens, type Me, type Tokens } from "./api";

/** Who is signed in. The access token stays in memory only; the refresh token is an HTTP-only cookie (TDD §17.1). */
export interface Session {
  userId: string;
  name: string;
  email?: string;
  agency: string;
  accessToken: string;
}

interface SessionState {
  session: Session | null;
  /** True until the first check of the refresh cookie has finished. */
  restoring: boolean;
  signIn: (s: Session) => void;
  /** Signs in with email and password. */
  login: (email: string, password: string) => Promise<void>;
  signOut: () => void;
}

const Ctx = createContext<SessionState | null>(null);

async function sessionFrom(tokens: Tokens): Promise<Session> {
  const me = await api<Me>("/auth/me", { token: tokens.accessToken });
  return { userId: me.id, name: me.name, email: me.email, agency: "", accessToken: tokens.accessToken };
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

  // Keep the 15-minute access token fresh while the tab is open.
  useEffect(() => {
    if (!session?.accessToken) return;
    const id = window.setInterval(() => {
      refreshTokens()
        .then((t) => setSession((s) => (s ? { ...s, accessToken: t.accessToken } : s)))
        .catch(() => setSession(null));
    }, 12 * 60_000);
    return () => window.clearInterval(id);
  }, [session?.accessToken]);

  const login = useCallback(async (email: string, password: string) => {
    setSession(await sessionFrom(await api<Tokens>("/auth/login", { body: { email, password } })));
  }, []);

  const signOut = useCallback(() => {
    const token = session?.accessToken;
    setSession(null);
    if (token) void api("/auth/logout", { body: {}, token }).catch(() => undefined);
  }, [session?.accessToken]);

  const value = useMemo(
    () => ({ session, restoring, signIn: setSession, login, signOut }),
    [session, restoring, login, signOut],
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
