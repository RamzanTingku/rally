import { NextResponse, type NextRequest } from "next/server";
import { DEFAULT_PLATFORM_HOSTS, rewriteForHost } from "./lib/host";
import { directory } from "./lib/tenant";

const platformHosts = process.env.PORTAL_PLATFORM_HOSTS?.split(",").map((h) => h.trim()) ?? DEFAULT_PLATFORM_HOSTS;

/** Custom domains: the agency comes from the host, so its paths drop the /{agency} segment (TDD §19.2). */
export async function proxy(req: NextRequest) {
  const host = req.headers.get("host") ?? "";
  const to = await rewriteForHost(host, req.nextUrl.pathname, directory(), platformHosts);
  if (to === null) return NextResponse.next();
  if (to === "unknown") return new NextResponse("Not found", { status: 404 });
  const url = req.nextUrl.clone();
  url.pathname = to;
  return NextResponse.rewrite(url);
}

export const config = { matcher: ["/((?!_next/|favicon.ico|icon.svg|apple-icon.png).*)"] };
