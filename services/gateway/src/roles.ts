import { AppError, isDemoUser } from "@rally/service-kit";

/**
 * Role limits for the MVP (FR-2.10, SRS §3.2), applied at the gateway before a request reaches a service.
 * Everyone may read their agency's data; what each role may change is listed here. Owners may change
 * everything (team changes are checked again in identity).
 *   planner: sells and plans (enquiries, quotes, catalogue, events, vendors, costs) but doesn't touch invoices
 *   finance: runs invoices, payments and costs, and sees the rest without changing it
 */
const CHANGES: Record<string, string[]> = {
  planner: [
    "/leads",
    "/reminders",
    "/forms",
    "/clients",
    "/catalog",
    "/quotes",
    "/events",
    "/vendors",
    "/bookings",
    "/expenses",
    "/auth",
  ],
  finance: ["/invoices", "/expenses", "/auth"],
};
const READ = new Set(["GET", "HEAD", "OPTIONS"]);

/** What a read-only agency may still change (FR-1.4): its own sign-in, and billing to pay its way back. */
const READ_ONLY_OPEN = ["/auth", "/billing"];

/** The AI helpers (FR-16) only answer with a draft and save nothing, so demo visitors may try them. */
const AI_DRAFTS = /^\/(quotes\/ai-(listen|draft)|leads\/\w+\/ai-reply|expenses\/read-receipt|reports\/ask)$/;

/** A demo visitor asking the AI for a draft. */
export const isDemoAi = (p: { userId?: string; readOnly?: boolean }, method: string, path: string): boolean =>
  isDemoUser(p.userId) && Boolean(p.readOnly) && method === "POST" && AI_DRAFTS.test(path);

/**
 * Demo visitors only look (FR-1.15): no change reaches a service, except leaving and the AI's drafts. Identity makes every visitor's
 * token read-only; the bundle's own token, which fills the demo, isn't.
 */
export function checkDemo(p: { userId?: string; readOnly?: boolean }, method: string, path: string): void {
  if (!isDemoUser(p.userId) || !p.readOnly || READ.has(method) || path === "/auth/logout") return;
  if (isDemoAi(p, method, path)) return;
  throw new AppError("forbidden", "This is the demo, so nothing can be changed. Sign up free to try it yourself.");
}

/** Throws 402 plan-limit when a read-only agency tries a change; reading and exports stay open. */
export function checkReadOnly(readOnly: boolean | undefined, method: string, path: string): void {
  if (!readOnly || READ.has(method)) return;
  if (READ_ONLY_OPEN.some((p) => path === p || path.startsWith(`${p}/`))) return;
  throw new AppError(
    "plan-limit",
    "Your free trial has ended, so Rally is read-only: you can see and export everything, but not change it. Choose a plan to carry on.",
  );
}

/** Throws 403 when the role may not make this change. No role (an agency not chosen yet) is left to the services. */
export function checkRole(role: string | undefined, method: string, path: string, roles: string[] = []): void {
  if (!role || role === "owner" || READ.has(method)) return;
  // Several roles (FR-2.10): the change is allowed when any of them allows it.
  const all = [role, ...roles.filter((r) => r !== role)];
  if (all.includes("owner")) return;
  const allowed = all.flatMap((r) => CHANGES[r] ?? []);
  if (!allowed.length) throw new AppError("forbidden", "Your role can't make changes here");
  if (!allowed.some((p) => path === p || path.startsWith(`${p}/`)))
    throw new AppError("forbidden", `A ${all.join(" and ")} can't make this change; ask an owner`);
}
