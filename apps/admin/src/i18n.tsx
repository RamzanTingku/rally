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
  "page.comingSoon": "This screen arrives with its feature tickets.",
  "notFound.title": "Page not found",
  "notFound.back": "Back to the dashboard",
  "signIn.title": "Sign in",
  "signIn.welcome": "Welcome back. New agency?",
  "signIn.trial": "Start a 14-day trial",
  "signIn.submit": "Sign in",
  "signIn.forgot": "Forgot password?",
  "signIn.demo": "Continue as a demo planner",
  "auth.tagline": "From the first WhatsApp message to the final profit report.",
  "auth.steps": "Enquiry · Quote · Deposit · Event day",
  "auth.email": "Work email",
  "auth.password": "Password",
  "auth.name": "Your name",
  "auth.newPassword": "New password",
  "auth.passwordHint": "At least 8 characters. We check it against known data breaches.",
  "auth.working": "Please wait…",
  "auth.backToSignIn": "Back to sign-in",
  "signUp.title": "Start your 14-day trial",
  "signUp.lead": "No card needed. Already have an account?",
  "signUp.submit": "Create account",
  "checkEmail.title": "Check your email",
  "checkEmail.body": "We sent a link to {email}. Open it to confirm your address, then sign in.",
  "verify.title": "Confirming your email…",
  "verify.done": "Email confirmed",
  "verify.doneBody": "You can sign in now.",
  "verify.failed": "That link didn’t work",
  "forgot.title": "Reset your password",
  "forgot.lead": "We’ll email you a link that works once, for one hour.",
  "forgot.submit": "Email me a link",
  "forgot.sent": "If that email has an account, a reset link is on its way.",
  "reset.title": "Choose a new password",
  "reset.submit": "Save password",
  "reset.done": "Password changed. You were signed out on every device; sign in again.",
  "agency.title": "Create your agency",
  "agency.lead": "Your 14-day Pro trial starts now. No card needed.",
  "agency.name": "Agency name",
  "agency.slug": "Agency address",
  "agency.slugFree": "is free",
  "agency.country": "Country",
  "agency.currency": "Base currency",
  "agency.submit": "Start my trial",
  "trial.endsOn": "Pro trial · ends {date}",
  "inbox.lead": "Every enquiry from your forms, newest first.",
  "inbox.share": "Your enquiry form",
  "inbox.copy": "Copy link",
  "inbox.copied": "Copied",
  "inbox.whatsapp": "Share on WhatsApp",
  "inbox.empty": "No enquiries yet. Share your form link to get the first one.",
  "inbox.when": "Received",
  "inbox.who": "Contact",
  "inbox.what": "Event",
  "inbox.stage": "Stage",
  "inbox.guests": "guests",
  "inbox.new": "New",
  "inbox.failed": "The inbox didn’t load. Retrying…",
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
  "page.comingSoon": "এই স্ক্রিনটি এর ফিচার টিকেটের সাথে আসবে।",
  "notFound.title": "পেজটি পাওয়া যায়নি",
  "notFound.back": "ড্যাশবোর্ডে ফিরে যান",
  "signIn.title": "সাইন ইন",
  "signIn.welcome": "আবার স্বাগতম। নতুন এজেন্সি?",
  "signIn.trial": "১৪ দিনের ট্রায়াল শুরু করুন",
  "signIn.submit": "সাইন ইন",
  "signIn.forgot": "পাসওয়ার্ড ভুলে গেছেন?",
  "signIn.demo": "ডেমো প্ল্যানার হিসেবে চালিয়ে যান",
  "auth.tagline": "প্রথম WhatsApp মেসেজ থেকে শেষ লাভের রিপোর্ট পর্যন্ত।",
  "auth.steps": "জিজ্ঞাসা · কোটেশন · অগ্রিম · ইভেন্টের দিন",
  "auth.email": "কাজের ইমেইল",
  "auth.password": "পাসওয়ার্ড",
  "auth.name": "আপনার নাম",
  "auth.newPassword": "নতুন পাসওয়ার্ড",
  "auth.passwordHint": "অন্তত ৮ অক্ষর। জানা ডেটা ফাঁসের তালিকার সাথে মিলিয়ে দেখা হয়।",
  "auth.working": "একটু অপেক্ষা করুন…",
  "auth.backToSignIn": "সাইন ইনে ফিরে যান",
  "signUp.title": "১৪ দিনের ট্রায়াল শুরু করুন",
  "signUp.lead": "কার্ড লাগবে না। আগে থেকেই অ্যাকাউন্ট আছে?",
  "signUp.submit": "অ্যাকাউন্ট খুলুন",
  "checkEmail.title": "ইমেইল দেখুন",
  "checkEmail.body": "{email}-এ একটি লিংক পাঠানো হয়েছে। ঠিকানা নিশ্চিত করতে লিংকটি খুলুন, তারপর সাইন ইন করুন।",
  "verify.title": "ইমেইল নিশ্চিত করা হচ্ছে…",
  "verify.done": "ইমেইল নিশ্চিত হয়েছে",
  "verify.doneBody": "এখন সাইন ইন করতে পারেন।",
  "verify.failed": "লিংকটি কাজ করেনি",
  "forgot.title": "পাসওয়ার্ড রিসেট করুন",
  "forgot.lead": "এক ঘণ্টার জন্য একবার কাজ করে এমন একটি লিংক ইমেইলে পাঠাব।",
  "forgot.submit": "লিংক পাঠান",
  "forgot.sent": "ওই ইমেইলে অ্যাকাউন্ট থাকলে রিসেট লিংক পাঠানো হয়েছে।",
  "reset.title": "নতুন পাসওয়ার্ড দিন",
  "reset.submit": "পাসওয়ার্ড সেভ করুন",
  "reset.done": "পাসওয়ার্ড বদলানো হয়েছে। সব ডিভাইস থেকে সাইন আউট করা হয়েছে; আবার সাইন ইন করুন।",
  "agency.title": "আপনার এজেন্সি তৈরি করুন",
  "agency.lead": "আপনার ১৪ দিনের Pro ট্রায়াল এখনই শুরু। কার্ড লাগবে না।",
  "agency.name": "এজেন্সির নাম",
  "agency.slug": "এজেন্সির ঠিকানা",
  "agency.slugFree": "খালি আছে",
  "agency.country": "দেশ",
  "agency.currency": "মূল মুদ্রা",
  "agency.submit": "ট্রায়াল শুরু করুন",
  "trial.endsOn": "Pro ট্রায়াল · শেষ {date}",
  "inbox.lead": "আপনার ফর্ম থেকে আসা সব জিজ্ঞাসা, নতুনগুলো আগে।",
  "inbox.share": "আপনার জিজ্ঞাসা ফর্ম",
  "inbox.copy": "লিংক কপি করুন",
  "inbox.copied": "কপি হয়েছে",
  "inbox.whatsapp": "WhatsApp-এ শেয়ার করুন",
  "inbox.empty": "এখনও কোনো জিজ্ঞাসা নেই। প্রথমটি পেতে ফর্মের লিংক শেয়ার করুন।",
  "inbox.when": "পাওয়া গেছে",
  "inbox.who": "যোগাযোগ",
  "inbox.what": "ইভেন্ট",
  "inbox.stage": "ধাপ",
  "inbox.guests": "অতিথি",
  "inbox.new": "নতুন",
  "inbox.failed": "ইনবক্স লোড হয়নি। আবার চেষ্টা করা হচ্ছে…",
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
