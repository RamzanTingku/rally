import type { MessageKey } from "./i18n";

/** The admin's sections (SRS §5.1), in sidebar order. */
export const NAV: { path: string; label: MessageKey; purpose: string }[] = [
  {
    path: "/",
    label: "nav.dashboard",
    purpose: "KPI tiles, needs-reply list, today's tasks, upcoming events, overdue invoices",
  },
  { path: "/inbox", label: "nav.inbox", purpose: "All enquiries and conversations, with the 24-hour window timer" },
  {
    path: "/pipeline",
    label: "nav.pipeline",
    purpose: "Sales stages as a board, with value per stage and lost reasons",
  },
  {
    path: "/forms",
    label: "nav.forms",
    purpose: "Build and share enquiry forms: logic, share panel, analytics, versions",
  },
  { path: "/clients", label: "nav.clients", purpose: "Client records with history and revenue" },
  { path: "/catalogue", label: "nav.catalogue", purpose: "Items and packages with price, cost, markup and vendor" },
  { path: "/quotes", label: "nav.quotes", purpose: "Price an event: sections, lines, guest count, margin, versions" },
  { path: "/events", label: "nav.events", purpose: "All events as a calendar and a list, and each event's workspace" },
  {
    path: "/vendors",
    label: "nav.vendors",
    purpose: "Vendor directory with categories, ratings and masked payment details",
  },
  { path: "/finance", label: "nav.finance", purpose: "Invoices, ledger, reconciliation, reimbursements and settle-up" },
  { path: "/marketing", label: "nav.marketing", purpose: "Meta connections, ROI report, ad drafts, Page posts" },
  { path: "/messages", label: "nav.messages", purpose: "Templates, announcements and delivery stats" },
  { path: "/reports", label: "nav.reports", purpose: "Reports with filters and exports" },
  {
    path: "/settings",
    label: "nav.settings",
    purpose: "Agency profile, branding, team, roles, payments, billing, audit log",
  },
];

export const ACCOUNT = {
  path: "/account",
  label: "nav.account" as MessageKey,
  purpose: "Profile, language, two-step sign-in, devices, sessions",
};
