import { tenantCreated } from "@rally/contracts";
import { publish } from "@rally/service-kit";
import { withTransaction, type DbPool } from "@rally/service-kit/db";

export interface TenantRow {
  id: string;
  slug: string;
  name: string;
  country: string;
  currency: string;
  plan: string;
  status: string;
  trialEndsAt: string | null;
}
type Raw = Omit<TenantRow, "trialEndsAt"> & { trial_ends_at: Date | null };
const COLS = "id, slug, name, country, currency, plan, status, trial_ends_at";
const toRow = ({ trial_ends_at, ...r }: Raw): TenantRow => ({
  ...r,
  trialEndsAt: trial_ends_at?.toISOString() ?? null,
});

/** Reads and writes rally_tenancy.tenants. */
export function tenantStore(pool: DbPool) {
  return {
    async slugTaken(slug: string): Promise<boolean> {
      return ((await pool.query("SELECT 1 FROM tenants WHERE slug = $1", [slug])).rowCount ?? 0) > 0;
    },

    async findBySlug(slug: string): Promise<TenantRow | undefined> {
      const { rows } = await pool.query<Raw>(`SELECT ${COLS} FROM tenants WHERE slug = $1 AND status <> 'closed'`, [
        slug,
      ]);
      return rows[0] && toRow(rows[0]);
    },

    async find(id: string): Promise<TenantRow | undefined> {
      const { rows } = await pool.query<Raw>(`SELECT ${COLS} FROM tenants WHERE id = $1`, [id]);
      return rows[0] && toRow(rows[0]);
    },

    /** Inserts the agency and its tenant.created event in one transaction. Throws code 23505 when the slug is taken. */
    async create(t: {
      id: string;
      slug: string;
      name: string;
      country: string;
      currency: string;
      contactEmail: string;
      businessType: string;
      trialEndsAt: Date;
      ownerUserId: string;
    }): Promise<TenantRow> {
      return withTransaction(pool, async (tx) => {
        const { rows } = await tx.query<Raw>(
          `INSERT INTO tenants (id, slug, name, country, currency, contact_email, business_type, plan, status, trial_ends_at, owner_user_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'pro', 'trialing', $8, $9) RETURNING ${COLS}`,
          [t.id, t.slug, t.name, t.country, t.currency, t.contactEmail, t.businessType, t.trialEndsAt, t.ownerUserId],
        );
        await publish(
          tx,
          tenantCreated,
          {
            tenantId: t.id,
            slug: t.slug,
            ownerEmail: t.contactEmail,
            businessType: t.businessType,
            plan: "pro",
            ownerUserId: t.ownerUserId,
            name: t.name,
            trialEndsAt: t.trialEndsAt.toISOString(),
          },
          { tenantId: t.id },
        );
        return toRow(rows[0]!);
      });
    },
  };
}
