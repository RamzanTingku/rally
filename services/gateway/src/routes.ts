/** The services behind the gateway (TDD §2.3). */
export const SERVICES = [
  "identity",
  "tenancy",
  "leads",
  "sales",
  "events",
  "logistics",
  "money",
  "comms",
  "marketing",
  "reports",
] as const;
export type ServiceName = (typeof SERVICES)[number];

/**
 * Who may call a route:
 * - public: anyone (forms, storefront, booking and vendor links, webhooks, sign-in itself); limited per IP
 * - user: a signed-in agency or console user; limited per user and per agency
 */
export type Access = "public" | "user";

export interface Route {
  /** Path under /v1. `:x` matches one segment; the route matches that path and anything below it. */
  path: string;
  service: ServiceName;
  access: Access;
}

/**
 * Which service owns which paths (TDD §7.2). The most specific path wins, so
 * `/events/:id/pnl` goes to money while the rest of `/events` goes to events.
 */
export const ROUTES: Route[] = [
  // identity
  { path: "/auth/register", service: "identity", access: "public" },
  { path: "/auth/login", service: "identity", access: "public" },
  { path: "/auth/demo", service: "identity", access: "public" },
  { path: "/auth/google", service: "identity", access: "public" },
  { path: "/auth/refresh", service: "identity", access: "public" },
  { path: "/auth/two-step/email/verify", service: "identity", access: "public" },
  { path: "/auth/verify-email", service: "identity", access: "public" },
  { path: "/auth/password/forgot", service: "identity", access: "public" },
  { path: "/auth/password/reset", service: "identity", access: "public" },
  { path: "/auth", service: "identity", access: "user" },
  // tenancy and the platform console
  { path: "/tenant", service: "tenancy", access: "user" },
  { path: "/public/agencies", service: "tenancy", access: "public" },
  { path: "/public/branding", service: "tenancy", access: "public" },
  { path: "/billing", service: "tenancy", access: "user" },
  { path: "/team", service: "identity", access: "user" },
  { path: "/public/invites", service: "identity", access: "public" },
  { path: "/platform", service: "tenancy", access: "user" },
  // leads
  { path: "/forms", service: "leads", access: "user" },
  { path: "/public/forms", service: "leads", access: "public" },
  { path: "/leads", service: "leads", access: "user" },
  { path: "/reminders", service: "leads", access: "user" },
  { path: "/mentions", service: "leads", access: "user" },
  { path: "/conversations", service: "leads", access: "user" },
  // sales: quotes, storefront and booking page
  { path: "/ai", service: "sales", access: "user" },
  { path: "/clients", service: "sales", access: "user" },
  { path: "/catalog", service: "sales", access: "user" },
  { path: "/quotes", service: "sales", access: "user" },
  { path: "/quote-approvals", service: "sales", access: "user" },
  { path: "/quote-settings", service: "sales", access: "user" },
  { path: "/offers", service: "sales", access: "user" },
  { path: "/public/stores", service: "sales", access: "public" },
  { path: "/public/offers", service: "sales", access: "public" },
  { path: "/public/quotes", service: "sales", access: "public" },
  { path: "/public/bookings", service: "sales", access: "public" },
  { path: "/bookings/:id/link", service: "sales", access: "user" },
  // events and vendors
  { path: "/events", service: "events", access: "user" },
  { path: "/vendors", service: "events", access: "user" },
  { path: "/bookings", service: "events", access: "user" },
  { path: "/bills", service: "events", access: "user" },
  { path: "/vendor-link", service: "events", access: "public" },
  { path: "/guests", service: "events", access: "user" },
  { path: "/agenda", service: "events", access: "user" },
  { path: "/ticket-types", service: "events", access: "user" },
  { path: "/event-templates", service: "events", access: "user" },
  { path: "/public/rsvp", service: "events", access: "public" },
  { path: "/public/documents", service: "events", access: "public" },
  { path: "/public/agenda", service: "events", access: "public" },
  // logistics and operations
  { path: "/venues", service: "logistics", access: "user" },
  { path: "/places", service: "logistics", access: "user" },
  { path: "/events/:id/itineraries", service: "logistics", access: "user" },
  { path: "/itineraries", service: "logistics", access: "user" },
  { path: "/vehicles", service: "logistics", access: "user" },
  { path: "/runs", service: "logistics", access: "user" },
  { path: "/events/:id/shifts", service: "logistics", access: "user" },
  { path: "/shifts", service: "logistics", access: "user" },
  { path: "/events/:id/pack", service: "logistics", access: "user" },
  { path: "/checkins", service: "logistics", access: "user" },
  { path: "/events/:id/checkins", service: "logistics", access: "user" },
  { path: "/incidents", service: "logistics", access: "user" },
  { path: "/events/:id/broadcast", service: "logistics", access: "user" },
  // money
  { path: "/providers", service: "money", access: "user" },
  { path: "/invoices", service: "money", access: "user" },
  { path: "/public/invoices", service: "money", access: "public" },
  { path: "/public/payments", service: "money", access: "public" },
  { path: "/orders", service: "money", access: "user" },
  { path: "/payments", service: "money", access: "user" },
  { path: "/promo-codes", service: "money", access: "user" },
  { path: "/reconciliation", service: "money", access: "user" },
  { path: "/expenses", service: "money", access: "user" },
  { path: "/expense-limits", service: "money", access: "user" },
  { path: "/ledger", service: "money", access: "user" },
  { path: "/budgets", service: "money", access: "user" },
  { path: "/reimbursements", service: "money", access: "user" },
  { path: "/settle-up", service: "money", access: "user" },
  { path: "/events/:id/pnl", service: "money", access: "user" },
  { path: "/webhooks/stripe", service: "money", access: "public" },
  { path: "/webhooks/stripe-connect", service: "money", access: "public" },
  { path: "/webhooks/sslcommerz", service: "money", access: "public" },
  // marketing
  { path: "/meta", service: "marketing", access: "user" },
  { path: "/marketing", service: "marketing", access: "user" },
  { path: "/webhooks/meta", service: "leads", access: "public" },
  // comms
  { path: "/templates", service: "comms", access: "user" },
  { path: "/announcements", service: "comms", access: "user" },
  { path: "/notification-preferences", service: "comms", access: "user" },
  // reports
  { path: "/dashboard", service: "reports", access: "user" },
  { path: "/reports", service: "reports", access: "user" },
  { path: "/audit-log", service: "reports", access: "user" },
  { path: "/search", service: "reports", access: "user" },
];

interface Compiled extends Route {
  parts: string[];
}

const split = (path: string): string[] => path.split("/").filter(Boolean);

/** Builds a matcher over `routes`. Returns the most specific route for a path under /v1, or undefined. */
export function routeMatcher(routes: Route[] = ROUTES): (path: string) => Route | undefined {
  // More segments first; at equal length, literal segments beat `:params`.
  const score = (parts: string[]) => parts.length * 100 - parts.filter((p) => p.startsWith(":")).length;
  const compiled: Compiled[] = routes
    .map((r) => ({ ...r, parts: split(r.path) }))
    .sort((a, b) => score(b.parts) - score(a.parts));

  return (path) => {
    const parts = split(path);
    const hit = compiled.find(
      (r) => r.parts.length <= parts.length && r.parts.every((p, i) => p.startsWith(":") || p === parts[i]),
    );
    if (!hit) return undefined;
    const { parts: _parts, ...route } = hit;
    return route;
  };
}
