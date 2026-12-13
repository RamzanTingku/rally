import { AppError } from "@rally/service-kit";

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

/** Throws 403 when the role may not make this change. No role (an agency not chosen yet) is left to the services. */
export function checkRole(role: string | undefined, method: string, path: string): void {
  if (!role || role === "owner" || READ.has(method)) return;
  const allowed = CHANGES[role];
  if (!allowed) throw new AppError("forbidden", "Your role can't make changes here");
  if (!allowed.some((p) => path === p || path.startsWith(`${p}/`)))
    throw new AppError("forbidden", `A ${role} can't make this change; ask an owner`);
}
