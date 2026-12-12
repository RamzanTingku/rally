import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

/** English and Bangla (SRS §6.1). Every key needs both; TypeScript enforces it. */
const en = {
  "app.name": "Rally",
  "nav.dashboard": "Dashboard",
  "nav.inbox": "Inbox",
  "nav.pipeline": "Pipeline",
  "nav.forms": "Forms",
  "nav.clients": "Clients",
  "nav.catalogue": "Catalogue",
  "nav.quotes": "Quotes",
  "nav.events": "Events",
  "nav.vendors": "Vendors",
  "nav.finance": "Finance",
  "nav.marketing": "Marketing",
  "nav.messages": "Messages",
  "nav.reports": "Reports",
  "nav.settings": "Settings",
  "nav.account": "My account",
  "nav.signOut": "Sign out",
  "nav.main": "Main navigation",
  "lang.switch": "বাংলা",
  "signIn.title": "Sign in to Rally",
  "signIn.notYet": "Sign-in with email and Google arrives with the identity service.",
  "signIn.demo": "Continue as a demo planner",
  "page.comingSoon": "This screen arrives with its feature tickets.",
  "notFound.title": "Page not found",
  "notFound.back": "Back to the dashboard",
} as const;

type Key = keyof typeof en;

const bn: Record<Key, string> = {
  "app.name": "Rally",
  "nav.dashboard": "ড্যাশবোর্ড",
  "nav.inbox": "ইনবক্স",
  "nav.pipeline": "পাইপলাইন",
  "nav.forms": "ফর্ম",
  "nav.clients": "ক্লায়েন্ট",
  "nav.catalogue": "ক্যাটালগ",
  "nav.quotes": "কোটেশন",
  "nav.events": "ইভেন্ট",
  "nav.vendors": "ভেন্ডর",
  "nav.finance": "হিসাব",
  "nav.marketing": "মার্কেটিং",
  "nav.messages": "মেসেজ",
  "nav.reports": "রিপোর্ট",
  "nav.settings": "সেটিংস",
  "nav.account": "আমার অ্যাকাউন্ট",
  "nav.signOut": "সাইন আউট",
  "nav.main": "প্রধান মেনু",
  "lang.switch": "English",
  "signIn.title": "Rally-তে সাইন ইন করুন",
  "signIn.notYet": "ইমেইল ও Google দিয়ে সাইন ইন আইডেন্টিটি সার্ভিসের সাথে আসবে।",
  "signIn.demo": "ডেমো প্ল্যানার হিসেবে চালিয়ে যান",
  "page.comingSoon": "এই স্ক্রিনটি এর ফিচার টিকেটের সাথে আসবে।",
  "notFound.title": "পেজটি পাওয়া যায়নি",
  "notFound.back": "ড্যাশবোর্ডে ফিরে যান",
};

export type Lang = "en" | "bn";
export const dictionaries: Record<Lang, Record<Key, string>> = { en, bn };
export type MessageKey = Key;

interface I18n {
  lang: Lang;
  t: (key: Key) => string;
  setLang: (lang: Lang) => void;
}

const Ctx = createContext<I18n | null>(null);
const STORAGE_KEY = "rally.lang";

export function I18nProvider({ children, initial }: { children: ReactNode; initial?: Lang }) {
  const [lang, setLangState] = useState<Lang>(
    () => initial ?? (window.localStorage.getItem(STORAGE_KEY) === "bn" ? "bn" : "en"),
  );
  const setLang = useCallback((l: Lang) => {
    window.localStorage.setItem(STORAGE_KEY, l);
    document.documentElement.lang = l;
    setLangState(l);
  }, []);
  const value = useMemo(() => ({ lang, setLang, t: (k: Key) => dictionaries[lang][k] }), [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error("useI18n outside I18nProvider");
  return v;
}
