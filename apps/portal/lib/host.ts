import type { TenantDirectory } from "./tenant";

/** Hosts that serve every agency under /{agency}/…; anything else may be an agency's own domain. */
export function isPlatformHost(host: string, platformHosts: string[]): boolean {
  const h = host.toLowerCase().replace(/:\d+$/, "");
  return platformHosts.some((p) => (p.startsWith("*.") ? h.endsWith(p.slice(1)) : h === p));
}

/** Pages that are the same on every host, an agency's own domain included (privacy, terms, data deletion). */
const SHARED_PATHS = new Set(["/privacy", "/terms", "/data-deletion", "/lang"]);

export const DEFAULT_PLATFORM_HOSTS = ["localhost", "127.0.0.1", "rally.app", "*.rally.app", "*.vercel.app"];

/**
 * Where a request on a custom domain really goes (TDD §19.2): events.alpha.com/f/wedding is
 * /{agency}/f/wedding. Returns the rewritten path, null when nothing changes, or "unknown" for a host
 * no agency owns.
 */
export async function rewriteForHost(
  host: string,
  pathname: string,
  dir: TenantDirectory,
  platformHosts: string[] = DEFAULT_PLATFORM_HOSTS,
): Promise<string | null | "unknown"> {
  if (!host || isPlatformHost(host, platformHosts)) return null;
  if (pathname.startsWith("/_next/") || pathname === "/favicon.ico" || SHARED_PATHS.has(pathname)) return null;
  const agency = await dir.byHost(host.replace(/:\d+$/, ""));
  if (!agency) return "unknown";
  return `/${agency.slug}${pathname === "/" ? "" : pathname}`;
}
