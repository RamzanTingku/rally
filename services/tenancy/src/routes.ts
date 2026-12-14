import { z } from "zod";
import { ulid } from "ulid";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { tenantStore } from "./db/tenants.js";
import { planTrial } from "./trial.js";

export const TRIAL_DAYS = 14;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/;
/** Addresses Rally keeps for itself. */
const RESERVED = new Set([
  "www",
  "app",
  "api",
  "admin",
  "console",
  "help",
  "status",
  "mail",
  "rally",
  "static",
  "cdn",
  "blog",
  // the portal's own pages
  "privacy",
  "terms",
  "data-deletion",
  "lang",
  "q",
  "style-guide",
]);

const Tenant = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  country: z.string(),
  currency: z.string(),
  plan: z.string(),
  status: z.string(),
  trialEndsAt: z.iso.datetime().nullable(),
});

function slugProblem(slug: string): string | null {
  if (!SLUG.test(slug))
    return "Use 3–40 lowercase letters, digits or hyphens, starting and ending with a letter or digit";
  if (RESERVED.has(slug)) return "That address is reserved";
  return null;
}

const signedIn = (req: { rallyContext?: { userId?: string; tenantId?: string } }) => {
  const userId = req.rallyContext?.userId;
  if (!userId) throw new AppError("unauthenticated", "Sign in first");
  return { userId, tenantId: req.rallyContext?.tenantId };
};

export function tenantRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined; now?: () => Date }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const store = () => {
    if (!deps.pool) throw new AppError("internal", "tenancy has no database connection");
    return tenantStore(deps.pool);
  };
  const now = deps.now ?? (() => new Date());

  // The portal's agency lookup (TDD §5.2): only what a public page may show.
  v1.get(
    "/public/agencies/:slug",
    {
      schema: {
        tags: ["tenancy"],
        summary: "An agency's public identity, for its public pages",
        params: z.object({ slug: z.string().max(60) }),
        response: {
          200: z.object({ tenantId: z.string(), slug: z.string(), name: z.string(), hosts: z.array(z.string()) }),
        },
      },
    },
    async (req) => {
      const t = await store().findBySlug(req.params.slug.toLowerCase());
      if (!t || t.status === "suspended") throw new AppError("not-found", "No such agency");
      return { tenantId: t.id, slug: t.slug, name: t.name, hosts: [] };
    },
  );

  v1.get(
    "/tenant/slug-available",
    {
      schema: {
        tags: ["tenancy"],
        summary: "Whether an agency address is free",
        querystring: z.object({ slug: z.string().max(60) }),
        response: { 200: z.object({ available: z.boolean(), reason: z.string().optional() }) },
      },
    },
    async (req) => {
      signedIn(req);
      const slug = req.query.slug.trim().toLowerCase();
      const problem = slugProblem(slug);
      if (problem) return { available: false, reason: problem };
      return (await store().slugTaken(slug))
        ? { available: false, reason: "That address is taken" }
        : { available: true };
    },
  );

  v1.post(
    "/tenant",
    {
      schema: {
        tags: ["tenancy"],
        summary: "Sign an agency up on a 14-day Pro trial",
        description: "The signed-in user becomes the owner once identity has handled tenant.created.",
        body: z.object({
          name: z.string().trim().min(2).max(120),
          slug: z.string().trim().toLowerCase(),
          country: z.string().length(2).toUpperCase(),
          currency: z.string().length(3).toUpperCase(),
          contactEmail: z.email().max(254),
          businessType: z.enum(["events", "travel", "both"]).default("events"),
        }),
        response: { 201: Tenant },
      },
    },
    async (req, reply) => {
      const { userId } = signedIn(req);
      const b = req.body;
      const problem = slugProblem(b.slug);
      if (problem) throw new AppError("validation", problem, { errors: [{ path: "slug", message: problem }] });
      const id = ulid();
      const trialEndsAt = new Date(now().getTime() + TRIAL_DAYS * 86_400_000);
      try {
        const row = await store().create({ id, ...b, trialEndsAt, ownerUserId: userId });
        await planTrial(deps.pool!, id, trialEndsAt, 0, now().getTime());
        return reply.code(201).send(row);
      } catch (e) {
        if ((e as { code?: string }).code === "23505") {
          throw new AppError("conflict", "That address is taken", {
            errors: [{ path: "slug", message: "That address is taken" }],
          });
        }
        throw e;
      }
    },
  );

  v1.get(
    "/tenant",
    { schema: { tags: ["tenancy"], summary: "The agency you are acting in", response: { 200: Tenant } } },
    async (req) => {
      const { tenantId } = signedIn(req);
      if (!tenantId) throw new AppError("not-found", "Choose or create an agency first");
      const row = await store().find(tenantId);
      if (!row) throw new AppError("not-found", "Agency not found");
      return row;
    },
  );
}
