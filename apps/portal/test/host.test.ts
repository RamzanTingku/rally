import { describe, expect, it } from "vitest";
import { isPlatformHost, rewriteForHost } from "../lib/host";
import { apiDirectory, seedDirectory } from "../lib/tenant";

const dir = seedDirectory();

describe("tenant from the URL or the host (TDD §19.2)", () => {
  it("resolves /{agency} on the platform's own hosts", async () => {
    expect(await rewriteForHost("localhost:3001", "/alpha-events/f/wedding", dir)).toBeNull();
    expect(await rewriteForHost("rally.app", "/alpha-events", dir)).toBeNull();
    expect(await rewriteForHost("pr-12-rally.vercel.app", "/x", dir)).toBeNull();
    expect((await dir.bySlug("alpha-events"))?.tenantId).toBe("01J0ALPHAEVENTS0000000000A");
    expect(await dir.bySlug("nobody")).toBeNull();
  });

  it("rewrites an agency's own domain to its /{agency} paths", async () => {
    expect(await rewriteForHost("events.alpha.test", "/f/wedding", dir)).toBe("/alpha-events/f/wedding");
    expect(await rewriteForHost("Book.BetaWeddings.test:443", "/", dir)).toBe("/beta-weddings");
    expect(await rewriteForHost("unknown.example", "/f/x", dir)).toBe("unknown");
    expect(await rewriteForHost("events.alpha.test", "/_next/static/a.js", dir)).toBeNull();
    // The legal pages are Rally's own, on every domain (NFR-07).
    expect(await rewriteForHost("events.alpha.test", "/privacy", dir)).toBeNull();
    expect(await rewriteForHost("events.alpha.test", "/data-deletion", dir)).toBeNull();
  });

  it("matches platform hosts exactly or by wildcard", () => {
    expect(isPlatformHost("rally.app", ["*.rally.app"])).toBe(false);
    expect(isPlatformHost("x.rally.app", ["*.rally.app"])).toBe(true);
    expect(isPlatformHost("evilrally.app", ["*.rally.app"])).toBe(false);
  });

  it("asks tenancy through the gateway when the API is configured", async () => {
    const calls: string[] = [];
    const api = apiDirectory("https://api.test", (async (url: string) => {
      calls.push(url);
      return url.endsWith("/hosts/events.alpha.test")
        ? new Response(JSON.stringify({ tenantId: "T", slug: "alpha-events", name: "Alpha", hosts: [] }))
        : new Response("{}", { status: 404 });
    }) as typeof fetch);
    expect((await api.byHost("Events.Alpha.test"))?.slug).toBe("alpha-events");
    expect(await api.bySlug("ghost")).toBeNull();
    expect(calls).toEqual([
      "https://api.test/v1/public/hosts/events.alpha.test",
      "https://api.test/v1/public/agencies/ghost",
    ]);
  });
});
