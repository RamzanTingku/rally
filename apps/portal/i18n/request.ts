import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";

export const LOCALES = ["en", "bn"] as const;
export type Locale = (typeof LOCALES)[number];

/** Bangla or English from the NEXT_LOCALE cookie, else the browser's Accept-Language; English by default. */
export default getRequestConfig(async () => {
  const cookie = (await cookies()).get("NEXT_LOCALE")?.value;
  const accept = (await headers()).get("accept-language") ?? "";
  const locale: Locale = cookie === "bn" || cookie === "en" ? cookie : /^bn\b/i.test(accept) ? "bn" : "en";
  return { locale, messages: (await import(`../messages/${locale}.json`)).default };
});
