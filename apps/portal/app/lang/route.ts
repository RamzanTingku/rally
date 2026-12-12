import { NextResponse, type NextRequest } from "next/server";

/** /lang?to=bn&back=/alpha-events: remembers the language for a year and goes back (same site only). */
export function GET(req: NextRequest) {
  const to = req.nextUrl.searchParams.get("to") === "bn" ? "bn" : "en";
  const back = req.nextUrl.searchParams.get("back") ?? "/";
  const safe = back.startsWith("/") && !back.startsWith("//") ? back : "/";
  const res = NextResponse.redirect(new URL(safe, req.url), 303);
  res.cookies.set("NEXT_LOCALE", to, { maxAge: 60 * 60 * 24 * 365, sameSite: "lax", path: "/" });
  return res;
}
