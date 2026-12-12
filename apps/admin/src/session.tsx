import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

/** Who is signed in. The access token stays in memory only (TDD §17.1). */
export interface Session {
  userId: string;
  name: string;
  agency: string;
  accessToken: string;
}

interface SessionState {
  session: Session | null;
  signIn: (s: Session) => void;
  signOut: () => void;
}

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children, initial = null }: { children: ReactNode; initial?: Session | null }) {
  const [session, setSession] = useState<Session | null>(initial);
  const value = useMemo(() => ({ session, signIn: setSession, signOut: () => setSession(null) }), [session]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}

/** Until the identity service issues tokens, development builds can open the shell as a demo planner. */
export const DEMO_SESSION: Session = {
  userId: "u_demo",
  name: "Demo Planner",
  agency: "Alpha Events",
  accessToken: "",
};
