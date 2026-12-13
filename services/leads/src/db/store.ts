import { ulid } from "ulid";
import { leadCreated } from "@rally/contracts";
import { publish } from "@rally/service-kit";
import { withTransaction, type DbClient, type DbPool, type Queryable } from "@rally/service-kit/db";
import { DEFAULT_ENQUIRY, type FormField } from "../forms.js";

export interface FormRow {
  id: string;
  tenantId: string;
  slug: string;
  title: string;
  fields: FormField[];
  version: number;
  status: string;
}

export interface LeadListItem {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  stage: string;
  channel: string;
  formTitle: string | null;
  answers: Record<string, unknown>;
  createdAt: string;
}

/** Gives an agency its default enquiry form; does nothing if it already has one. */
export async function createDefaultForm(db: Queryable | DbClient, tenantId: string): Promise<void> {
  await db.query(
    `INSERT INTO forms (id, tenant_id, slug, title, fields, status) VALUES ($1, $2, $3, $4, $5, 'open')
     ON CONFLICT (tenant_id, slug) DO NOTHING`,
    [ulid(), tenantId, DEFAULT_ENQUIRY.slug, DEFAULT_ENQUIRY.title, JSON.stringify(DEFAULT_ENQUIRY.fields)],
  );
}

/** Reads and writes rally_leads. Every query names the tenant. */
export function leadStore(pool: DbPool) {
  return {
    async findForm(tenantId: string, slug: string): Promise<FormRow | undefined> {
      const { rows } = await pool.query<FormRow & { tenant_id: string }>(
        "SELECT id, tenant_id, slug, title, fields, version, status FROM forms WHERE tenant_id = $1 AND slug = $2",
        [tenantId, slug],
      );
      const r = rows[0];
      return (
        r && {
          id: r.id,
          tenantId: r.tenant_id,
          slug: r.slug,
          title: r.title,
          fields: r.fields,
          version: r.version,
          status: r.status,
        }
      );
    },

    async listForms(tenantId: string) {
      const { rows } = await pool.query<{
        id: string;
        slug: string;
        title: string;
        status: string;
        submissions: string;
      }>(
        `SELECT f.id, f.slug, f.title, f.status, count(l.id) AS submissions
         FROM forms f LEFT JOIN leads l ON l.form_id = f.id AND l.tenant_id = f.tenant_id
         WHERE f.tenant_id = $1 GROUP BY f.id ORDER BY f.created_at`,
        [tenantId],
      );
      return rows.map((r) => ({ ...r, submissions: Number(r.submissions) }));
    },

    /**
     * The submission pipeline after validation (TDD §14.2): find or create the contact by phone, create the
     * lead with its consent, and announce it, all in one transaction.
     */
    async submit(s: {
      tenantId: string;
      form: FormRow;
      name: string;
      phone: string;
      email: string | undefined;
      answers: Record<string, unknown>;
      utm: Record<string, string> | undefined;
      consentText: string;
    }): Promise<{ leadId: string; contactId: string }> {
      return withTransaction(pool, async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO contacts (id, tenant_id, name, phone, email) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (tenant_id, phone) DO UPDATE SET name = EXCLUDED.name, email = COALESCE(EXCLUDED.email, contacts.email)
           RETURNING id`,
          [ulid(), s.tenantId, s.name, s.phone, s.email ?? null],
        );
        const contactId = rows[0]!.id;
        const leadId = ulid();
        await tx.query(
          `INSERT INTO leads (id, tenant_id, contact_id, form_id, form_version, channel, stage, answers, utm, consent_text, consent_at)
           VALUES ($1, $2, $3, $4, $5, 'form', 'new', $6, $7, $8, now())`,
          [
            leadId,
            s.tenantId,
            contactId,
            s.form.id,
            s.form.version,
            JSON.stringify(s.answers),
            s.utm ? JSON.stringify(s.utm) : null,
            s.consentText,
          ],
        );
        await publish(
          tx,
          leadCreated,
          { leadId, channel: "form", formId: s.form.id, ...(s.utm ? { utm: s.utm } : {}) },
          { tenantId: s.tenantId },
        );
        return { leadId, contactId };
      });
    },

    async listLeads(tenantId: string, limit = 100): Promise<LeadListItem[]> {
      const { rows } = await pool.query<{
        id: string;
        name: string;
        phone: string;
        email: string | null;
        stage: string;
        channel: string;
        form_title: string | null;
        answers: Record<string, unknown>;
        created_at: Date;
      }>(
        `SELECT l.id, c.name, c.phone, c.email, l.stage, l.channel, f.title AS form_title, l.answers, l.created_at
         FROM leads l JOIN contacts c ON c.id = l.contact_id LEFT JOIN forms f ON f.id = l.form_id
         WHERE l.tenant_id = $1 ORDER BY l.created_at DESC, l.id DESC LIMIT $2`,
        [tenantId, limit],
      );
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        phone: r.phone,
        email: r.email,
        stage: r.stage,
        channel: r.channel,
        formTitle: r.form_title,
        answers: r.answers,
        createdAt: r.created_at.toISOString(),
      }));
    },
  };
}

export type LeadStore = ReturnType<typeof leadStore>;
