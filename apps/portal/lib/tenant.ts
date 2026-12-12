/** An agency as the portal needs it: who it is and how its pages look (TDD §5.2). */
export interface Agency {
  tenantId: string;
  slug: string;
  name: string;
  /** Custom domains that serve this agency's pages without the /{agency} segment. */
  hosts: string[];
}

export interface TenantDirectory {
  bySlug(slug: string): Promise<Agency | null>;
  byHost(host: string): Promise<Agency | null>;
}

/** The agencies seeded for development and tests (TEST-PLAN: Alpha Events and Beta Weddings). */
export const SEED_AGENCIES: Agency[] = [
  { tenantId: "01J0ALPHAEVENTS0000000000A", slug: "alpha-events", name: "Alpha Events", hosts: ["events.alpha.test"] },
  {
    tenantId: "01J0BETAWEDDINGS000000000B",
    slug: "beta-weddings",
    name: "Beta Weddings",
    hosts: ["book.betaweddings.test"],
  },
];

export function seedDirectory(agencies: Agency[] = SEED_AGENCIES): TenantDirectory {
  return {
    bySlug: async (slug) => agencies.find((a) => a.slug === slug) ?? null,
    byHost: async (host) => agencies.find((a) => a.hosts.includes(host.toLowerCase())) ?? null,
  };
}

/**
 * Asks tenancy through the gateway (public routes); answers are cached for 10 minutes like the API's
 * own host cache. A 404 means no such agency; other failures throw so the page shows an error.
 */
export function apiDirectory(baseUrl: string, fetcher: typeof fetch = fetch): TenantDirectory {
  const get = async (path: string): Promise<Agency | null> => {
    const res = await fetcher(`${baseUrl}${path}`, { next: { revalidate: 600 } } as RequestInit);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Agency lookup failed with ${res.status}`);
    return (await res.json()) as Agency;
  };
  return {
    bySlug: (slug) => get(`/v1/public/agencies/${encodeURIComponent(slug)}`),
    byHost: (host) => get(`/v1/public/hosts/${encodeURIComponent(host.toLowerCase())}`),
  };
}

/** The API when RALLY_API_URL is set; the seeded agencies otherwise (local development and tests). */
export function directory(env: NodeJS.ProcessEnv = process.env): TenantDirectory {
  return env.RALLY_API_URL ? apiDirectory(env.RALLY_API_URL) : seedDirectory();
}
