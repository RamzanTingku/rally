import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";

const Branding = z.object({
  color: z.string().nullable(),
  logoUrl: z.string().nullable(),
  senderName: z.string().nullable(),
  footer: z.string().nullable(),
  contactPhone: z.string().nullable(),
});
type Branding = z.infer<typeof Branding>;
const NONE: Branding = { color: null, logoUrl: null, senderName: null, footer: null, contactPhone: null };

/**
 * A phone number in +international form, for wa.me links and the dialler. Spaces and dashes are dropped;
 * a Bangladeshi mobile written locally (01711-223344) gets +880 in front.
 */
export function normalisePhone(raw: string): string | null {
  const s = raw.replace(/[\s().-]/g, "");
  if (/^01[3-9]\d{8}$/.test(s)) return `+88${s}`;
  if (/^\+[1-9]\d{7,14}$/.test(s)) return s;
  if (/^00[1-9]\d{7,14}$/.test(s)) return `+${s.slice(2)}`;
  return null;
}
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

async function load(pool: DbPool, tenantId: string): Promise<Branding & { name: string }> {
  const { rows } = await pool.query<{
    name: string;
    color: string | null;
    logo_url: string | null;
    sender_name: string | null;
    footer: string | null;
    contact_phone: string | null;
  }>(
    `SELECT t.name, b.color, b.logo_url, b.sender_name, b.footer, b.contact_phone FROM tenants t
     LEFT JOIN branding b ON b.tenant_id = t.id WHERE t.id = $1 AND t.status NOT IN ('closed', 'suspended')`,
    [tenantId],
  );
  const r = rows[0];
  if (!r) throw new AppError("not-found", "No such agency");
  return {
    name: r.name,
    color: r.color,
    logoUrl: r.logo_url,
    senderName: r.sender_name,
    footer: r.footer,
    contactPhone: r.contact_phone,
  };
}

/** Branding settings (FR-1.6). The admin warns about colours that fail WCAG AA; the API keeps what the owner chose. */
export function brandingRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const tags = ["tenancy"];
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "tenancy has no database connection");
    return deps.pool;
  };
  const agency = (req: { rallyContext?: { userId?: string; tenantId?: string } }) => {
    if (!req.rallyContext?.userId) throw new AppError("unauthenticated", "Sign in first");
    const tenantId = req.rallyContext.tenantId;
    if (!tenantId) throw new AppError("forbidden", "Choose an agency first");
    return tenantId;
  };

  v1.get(
    "/tenant/branding",
    { schema: { tags, summary: "The agency's branding", response: { 200: Branding } } },
    async (req) => {
      const { name: _name, ...b } = await load(pool(), agency(req));
      return b;
    },
  );

  v1.put(
    "/tenant/branding",
    {
      schema: {
        tags,
        summary: "Change the agency's branding (owner only)",
        body: z.object({
          color: z
            .string()
            .regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #1f4e8c")
            .nullish()
            .transform((v) => v?.toLowerCase() ?? null),
          // Empty clears the logo.
          logoUrl: z
            .union([
              z.literal(""),
              z.url({ protocol: /^https$/, message: "Use an https:// link to the logo image" }).max(500),
            ])
            .nullish()
            .transform((v) => v || null),
          senderName: optional(80),
          footer: optional(300),
          // Empty clears it.
          contactPhone: z
            .string()
            .trim()
            .max(24)
            .nullish()
            .transform((v, ctx) => {
              if (!v) return null;
              const p = normalisePhone(v);
              if (!p) ctx.addIssue({ code: "custom", message: "Use a phone number like +8801711223344" });
              return p;
            }),
        }),
        response: { 200: Branding },
      },
    },
    async (req) => {
      const tenantId = agency(req);
      if (req.rallyContext?.role !== "owner") throw new AppError("forbidden", "Only the owner can change branding");
      const b = req.body;
      await pool().query(
        `INSERT INTO branding (tenant_id, color, logo_url, sender_name, footer, contact_phone)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (tenant_id) DO UPDATE SET color = EXCLUDED.color, logo_url = EXCLUDED.logo_url,
           sender_name = EXCLUDED.sender_name, footer = EXCLUDED.footer, contact_phone = EXCLUDED.contact_phone,
           updated_at = now()`,
        [tenantId, b.color, b.logoUrl, b.senderName, b.footer, b.contactPhone ?? null],
      );
      const { name: _name, ...saved } = await load(pool(), tenantId);
      return saved;
    },
  );

  v1.get(
    "/public/branding/:tenantId",
    {
      schema: {
        tags,
        summary: "An agency's name and branding, for its client-facing pages",
        params: z.object({ tenantId: z.string().length(26) }),
        response: { 200: Branding.extend({ name: z.string() }) },
      },
    },
    async (req) => {
      const b = await load(pool(), req.params.tenantId);
      return { ...NONE, ...b, senderName: null };
    },
  );
}
