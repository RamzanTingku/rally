import { ulid } from "ulid";
import { leadCreated } from "@rally/contracts";
import { publish } from "@rally/service-kit";
import { withTransaction, type DbClient, type DbPool, type Queryable } from "@rally/service-kit/db";
import { DEFAULT_ENQUIRY, type FormField } from "../forms.js";
import { assignNewLead } from "./assignment.js";

export interface FormRow {
  id: string;
  tenantId: string;
  slug: string;
  title: string;
  fields: FormField[];
  version: number;
  status: string;
  opensAt: string | null;
  closesAt: string | null;
  capacity: number | null;
  onePerPhone: boolean;
  language: string;
  submissions: number;
  /** Whether it takes entries now (FR-3.2): open, not-yet (before opensAt), closed, or full. */
  state: FormState;
}
export type FormState = "open" | "not-yet" | "closed" | "full";

/** Every form column plus its entry count and whether it takes entries now, by the database clock. */
const FORM_SELECT = `
  SELECT f.id, f.tenant_id, f.slug, f.title, f.fields, f.version, f.status, f.opens_at, f.closes_at, f.capacity,
         f.one_per_phone, f.language, n.submissions,
         CASE WHEN f.status <> 'open' OR (f.closes_at IS NOT NULL AND f.closes_at <= now()) THEN 'closed'
              WHEN f.opens_at IS NOT NULL AND f.opens_at > now() THEN 'not-yet'
              WHEN f.capacity IS NOT NULL AND n.submissions >= f.capacity THEN 'full'
              ELSE 'open' END AS state
  FROM forms f
  CROSS JOIN LATERAL (SELECT count(*)::int AS submissions FROM leads l WHERE l.form_id = f.id AND l.tenant_id = f.tenant_id) n`;

interface FormDbRow {
  id: string;
  tenant_id: string;
  slug: string;
  title: string;
  fields: FormField[];
  version: number;
  status: string;
  opens_at: Date | null;
  closes_at: Date | null;
  capacity: number | null;
  one_per_phone: boolean;
  language: string;
  submissions: number;
  state: FormState;
}
const toForm = (r: FormDbRow): FormRow => ({
  id: r.id,
  tenantId: r.tenant_id,
  slug: r.slug,
  title: r.title,
  fields: r.fields,
  version: r.version,
  status: r.status,
  opensAt: r.opens_at?.toISOString() ?? null,
  closesAt: r.closes_at?.toISOString() ?? null,
  capacity: r.capacity,
  onePerPhone: r.one_per_phone,
  language: r.language,
  submissions: r.submissions,
  state: r.state,
});

/** Columns updateForm may set, by their API name. */
const FORM_COLUMNS: Record<string, string> = {
  title: "title",
  status: "status",
  opensAt: "opens_at",
  closesAt: "closes_at",
  capacity: "capacity",
  onePerPhone: "one_per_phone",
  language: "language",
};

export const STAGES = ["new", "contacted", "qualified", "quoted", "won", "lost"] as const;
export type Stage = (typeof STAGES)[number];

export interface TimelineEntry {
  id: string;
  kind: string;
  data: Record<string, unknown>;
  actorUserId: string | null;
  createdAt: string;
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
  utm: Record<string, string>;
  lostReason: string | null;
  createdAt: string;
  /** When the agency first answered: moved the enquiry on from New, or sent a quote (FR-3.18). */
  firstReplyAt: string | null;
  /** FR-3.17 */
  assigneeUserId: string | null;
  tags: string[];
}

/** FR-3.17: what a bulk action does to every chosen enquiry. */
export type BulkAction =
  | { action: "stage"; stage: Stage; lostReason?: string | undefined }
  | { action: "assign"; userId: string | null }
  | { action: "tag" | "untag"; tag: string };

/** FR-3.17: one row of an import, already checked. */
export interface ImportRow {
  name: string;
  phone: string;
  email: string | undefined;
  stage: Stage;
  tags: string[];
  answers?: Record<string, unknown>;
}

/**
 * What counts as the agency's first reply to an enquiry (FR-3.18): a team member moving it to another
 * stage, or a quote going out. Notes are internal and don't count.
 */
const FIRST_REPLY = `(SELECT min(e.created_at) FROM lead_events e
   WHERE e.lead_id = l.id AND ((e.kind = 'stage-changed' AND e.actor_user_id IS NOT NULL) OR e.kind = 'quote-sent'))`;

/** Gives an agency its default enquiry form; does nothing if it already has one. */
export async function createDefaultForm(db: Queryable | DbClient, tenantId: string): Promise<void> {
  await db.query(
    `INSERT INTO forms (id, tenant_id, slug, title, fields, status) VALUES ($1, $2, $3, $4, $5, 'open')
     ON CONFLICT (tenant_id, slug) DO NOTHING`,
    [ulid(), tenantId, DEFAULT_ENQUIRY.slug, DEFAULT_ENQUIRY.title, JSON.stringify(DEFAULT_ENQUIRY.fields)],
  );
}

/** Puts "quote drafted" on an enquiry's timeline. Does nothing for an enquiry of another agency. */
export async function linkQuote(
  db: Queryable | DbClient,
  tenantId: string,
  leadId: string,
  quoteId: string,
  number: number,
): Promise<void> {
  await db.query(
    `INSERT INTO lead_events (id, tenant_id, lead_id, kind, data)
     SELECT $1, $2, id, 'quote-drafted', $4 FROM leads WHERE tenant_id = $2 AND id = $3`,
    [ulid(), tenantId, leadId, JSON.stringify({ quoteId, number })],
  );
}

/**
 * A quote event reaches the enquiry's timeline (FR-4.5, FR-4.6), and moves the enquiry to `to` when it is
 * at one of the `from` stages. Sent: New, Contacted or Qualified → Quoted. Accepted: anything open → Won.
 */
export async function recordQuoteEvent(
  db: Queryable | DbClient,
  tenantId: string,
  leadId: string,
  kind: "quote-sent" | "quote-accepted" | "changes-requested",
  data: Record<string, unknown>,
  move?: { from: readonly string[]; to: string },
): Promise<void> {
  const { rows } = await db.query<{ stage: string }>(
    "SELECT stage FROM leads WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
    [tenantId, leadId],
  );
  const from = rows[0]?.stage;
  if (from === undefined) return;
  await db.query("INSERT INTO lead_events (id, tenant_id, lead_id, kind, data) VALUES ($1, $2, $3, $4, $5)", [
    ulid(),
    tenantId,
    leadId,
    kind,
    JSON.stringify(data),
  ]);
  if (move && move.from.includes(from)) {
    await db.query("UPDATE leads SET stage = $3 WHERE tenant_id = $1 AND id = $2", [tenantId, leadId, move.to]);
    await db.query(
      "INSERT INTO lead_events (id, tenant_id, lead_id, kind, data) VALUES ($1, $2, $3, 'stage-changed', $4)",
      [ulid(), tenantId, leadId, JSON.stringify({ from, to: move.to })],
    );
  }
}

/** A lead typed or imported by the agency; a known phone number keeps its contact. */
async function insertByHand(
  tx: DbClient,
  c: { tenantId: string; row: ImportRow; actorUserId: string; channel: "import" | "manual" },
): Promise<string> {
  const { row: r } = c;
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO contacts (id, tenant_id, name, phone, email) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (tenant_id, phone) DO UPDATE SET email = COALESCE(contacts.email, EXCLUDED.email)
     RETURNING id`,
    [ulid(), c.tenantId, r.name, r.phone, r.email ?? null],
  );
  const leadId = ulid();
  await tx.query(
    `INSERT INTO leads (id, tenant_id, contact_id, channel, stage, answers, tags)
     VALUES ($1, $2, $3, 'manual', $4, $5, $6::varchar[])`,
    [leadId, c.tenantId, rows[0]!.id, r.stage, JSON.stringify(r.answers ?? {}), r.tags],
  );
  await tx.query(
    "INSERT INTO lead_events (id, tenant_id, lead_id, kind, data, actor_user_id) VALUES ($1, $2, $3, 'submitted', $4, $5)",
    [ulid(), c.tenantId, leadId, JSON.stringify({ channel: c.channel }), c.actorUserId],
  );
  await publish(tx, leadCreated, { leadId, channel: "manual" }, { tenantId: c.tenantId });
  return leadId;
}

/** Reads and writes rally_leads. Every query names the tenant. */
export function leadStore(pool: DbPool) {
  return {
    async findForm(tenantId: string, slug: string): Promise<FormRow | undefined> {
      const { rows } = await pool.query<FormDbRow>(`${FORM_SELECT} WHERE f.tenant_id = $1 AND f.slug = $2`, [
        tenantId,
        slug,
      ]);
      return rows[0] && toForm(rows[0]);
    },

    async listForms(tenantId: string): Promise<FormRow[]> {
      const { rows } = await pool.query<FormDbRow>(`${FORM_SELECT} WHERE f.tenant_id = $1 ORDER BY f.created_at`, [
        tenantId,
      ]);
      return rows.map(toForm);
    },

    /** Changes a form's title and settings (FR-3.2). Returns the form, or undefined if the agency has none such. */
    async updateForm(tenantId: string, id: string, changes: Record<string, unknown>): Promise<FormRow | undefined> {
      const set = Object.entries(changes).filter(([k, v]) => v !== undefined && FORM_COLUMNS[k]);
      const assignments = set.map(([k], i) => FORM_COLUMNS[k] + " = $" + String(i + 3));
      const { rows } = await pool.query<{ slug: string }>(
        "UPDATE forms SET " +
          (assignments.join(", ") || "id = id") +
          " WHERE tenant_id = $1 AND id = $2 RETURNING slug",
        [tenantId, id, ...set.map(([, v]) => v)],
      );
      return rows[0] ? this.findForm(tenantId, rows[0].slug) : undefined;
    },

    /** True when this phone number already sent this form (for "one per phone"). */
    /** New leads this calendar month in Dhaka, for the plan's monthly limit (FR-1.2). */
    async leadsThisMonth(tenantId: string): Promise<number> {
      const { rows } = await pool.query<{ n: string }>(
        `SELECT count(*) AS n FROM leads WHERE tenant_id = $1
           AND created_at >= (date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka')`,
        [tenantId],
      );
      return Number(rows[0]!.n);
    },

    /** How busy a form is right now (FR-3.6): this phone's enquiries in the last hour, the form's in the last minute. */
    async recentSubmissions(
      tenantId: string,
      formId: string,
      phone: string,
    ): Promise<{ phoneHour: number; formMinute: number }> {
      const { rows } = await pool.query<{ phone_hour: string; form_minute: string }>(
        `SELECT
           (SELECT count(*) FROM leads l JOIN contacts c ON c.id = l.contact_id
             WHERE c.tenant_id = $1 AND c.phone = $3 AND l.created_at > now() - interval '1 hour') AS phone_hour,
           (SELECT count(*) FROM leads
             WHERE tenant_id = $1 AND form_id = $2 AND created_at > now() - interval '1 minute') AS form_minute`,
        [tenantId, formId, phone],
      );
      return { phoneHour: Number(rows[0]!.phone_hour), formMinute: Number(rows[0]!.form_minute) };
    },

    async alreadySent(tenantId: string, formId: string, phone: string): Promise<boolean> {
      const { rows } = await pool.query(
        `SELECT 1 FROM leads l JOIN contacts c ON c.id = l.contact_id
         WHERE l.tenant_id = $1 AND l.form_id = $2 AND c.phone = $3 LIMIT 1`,
        [tenantId, formId, phone],
      );
      return rows.length > 0;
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
        await tx.query(
          "INSERT INTO lead_events (id, tenant_id, lead_id, kind, data) VALUES ($1, $2, $3, 'submitted', $4)",
          [ulid(), s.tenantId, leadId, JSON.stringify({ form: s.form.title, channel: "form" })],
        );
        await publish(
          tx,
          leadCreated,
          { leadId, channel: "form", formId: s.form.id, ...(s.utm ? { utm: s.utm } : {}) },
          { tenantId: s.tenantId },
        );
        await assignNewLead(tx, { tenantId: s.tenantId, leadId, formId: s.form.id });
        return { leadId, contactId };
      });
    },

    async listLeads(
      tenantId: string,
      limit = 100,
      onlyId?: string,
      filter: { stage?: string | undefined; formId?: string | undefined; q?: string | undefined } = {},
    ): Promise<LeadListItem[]> {
      // A search matches the name, or the phone by its digits ("01712" finds +8801712…).
      const digits = filter.q?.replace(/\D/g, "") ?? "";
      const { rows } = await pool.query<{
        id: string;
        name: string;
        phone: string;
        email: string | null;
        stage: string;
        channel: string;
        form_title: string | null;
        answers: Record<string, unknown>;
        utm: Record<string, string> | null;
        lost_reason: string | null;
        created_at: Date;
        first_reply_at: Date | null;
        assignee_user_id: string | null;
        tags: string[];
      }>(
        `SELECT l.id, c.name, c.phone, c.email, l.stage, l.channel, f.title AS form_title, l.answers, l.utm, l.lost_reason, l.created_at,
                l.assignee_user_id, l.tags,
                ${FIRST_REPLY} AS first_reply_at
         FROM leads l JOIN contacts c ON c.id = l.contact_id LEFT JOIN forms f ON f.id = l.form_id
         WHERE l.tenant_id = $1 AND ($3::char(26) IS NULL OR l.id = $3)
           AND (l.merged_into IS NULL OR $3::char(26) IS NOT NULL)
           AND ($4::text IS NULL OR l.stage = $4)
           AND ($5::char(26) IS NULL OR l.form_id = $5)
           AND ($6::text IS NULL OR c.name ILIKE '%' || $6 || '%' OR ($7 <> '' AND c.phone LIKE '%' || ltrim($7, '0') || '%'))
         ORDER BY l.created_at DESC, l.id DESC LIMIT $2`,
        [
          tenantId,
          limit,
          onlyId ?? null,
          filter.stage ?? null,
          filter.formId ?? null,
          filter.q?.trim() || null,
          digits,
        ],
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
        utm: r.utm ?? {},
        lostReason: r.lost_reason,
        createdAt: r.created_at.toISOString(),
        firstReplyAt: r.first_reply_at?.toISOString() ?? null,
        assigneeUserId: r.assignee_user_id?.trim() ?? null,
        tags: r.tags ?? [],
      }));
    },

    /**
     * FR-3.17: one action on many enquiries, in one transaction with set-based updates (200 in well under
     * 5 s). Stage moves are recorded in each timeline. Returns how many enquiries changed.
     */
    async bulk(c: { tenantId: string; ids: string[]; actorUserId: string } & BulkAction): Promise<number> {
      return withTransaction(pool, async (tx) => {
        const live = `tenant_id = $1 AND id = ANY($2::char(26)[]) AND merged_into IS NULL`;
        if (c.action === "stage") {
          const { rows } = await tx.query<{ id: string; stage: string }>(
            `SELECT id, stage FROM leads WHERE ${live} AND stage <> $3 FOR UPDATE`,
            [c.tenantId, c.ids, c.stage],
          );
          if (!rows.length) return 0;
          const ids = rows.map((r) => r.id);
          await tx.query(`UPDATE leads SET stage = $3, lost_reason = $4 WHERE ${live}`, [
            c.tenantId,
            ids,
            c.stage,
            c.stage === "lost" ? (c.lostReason ?? null) : null,
          ]);
          await tx.query(
            `INSERT INTO lead_events (id, tenant_id, lead_id, kind, data, actor_user_id)
             SELECT e.id, $1, e.lead_id, 'stage-changed', e.data::jsonb, $5
             FROM unnest($2::char(26)[], $3::char(26)[], $4::text[]) AS e(id, lead_id, data)`,
            [
              c.tenantId,
              rows.map(() => ulid()),
              ids,
              rows.map((r) =>
                JSON.stringify({
                  from: r.stage,
                  to: c.stage,
                  ...(c.stage === "lost" ? { reason: c.lostReason } : {}),
                }),
              ),
              c.actorUserId,
            ],
          );
          return rows.length;
        }
        if (c.action === "assign") {
          const r = await tx.query(
            `UPDATE leads SET assignee_user_id = $3 WHERE ${live} AND assignee_user_id IS DISTINCT FROM $3`,
            [c.tenantId, c.ids, c.userId],
          );
          return r.rowCount ?? 0;
        }
        const r =
          c.action === "tag"
            ? await tx.query(`UPDATE leads SET tags = array_append(tags, $3) WHERE ${live} AND NOT ($3 = ANY(tags))`, [
                c.tenantId,
                c.ids,
                c.tag,
              ])
            : await tx.query(`UPDATE leads SET tags = array_remove(tags, $3) WHERE ${live} AND $3 = ANY(tags)`, [
                c.tenantId,
                c.ids,
                c.tag,
              ]);
        return r.rowCount ?? 0;
      });
    },

    /**
     * FR-3.17: imported enquiries, all or none. Contacts are matched by phone like form submissions;
     * each enquiry starts its timeline with "Imported".
     */
    async importLeads(c: { tenantId: string; rows: ImportRow[]; actorUserId: string }): Promise<number> {
      return withTransaction(pool, async (tx) => {
        for (const r of c.rows) await insertByHand(tx, { ...c, row: r, channel: "import" });
        return c.rows.length;
      });
    },

    /** One enquiry that came by phone, in person or as a chat message. */
    async addLead(c: { tenantId: string; row: ImportRow; actorUserId: string }): Promise<string> {
      return withTransaction(pool, (tx) => insertByHand(tx, { ...c, channel: "manual" }));
    },

    /**
     * How fast the agency answers (FR-3.18): the median time to the first reply over enquiries of the
     * last `days` days, how many were answered, and how many open ones still wait.
     */
    async replyTime(tenantId: string, days: number) {
      const { rows } = await pool.query<{ median_s: number | null; replied: string; waiting: string }>(
        `WITH f AS (
           SELECT l.created_at, l.stage, ${FIRST_REPLY} AS replied_at
           FROM leads l WHERE l.tenant_id = $1 AND l.created_at > now() - make_interval(days => $2)
             AND l.merged_into IS NULL
         )
         SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM replied_at - created_at))
                  FILTER (WHERE replied_at IS NOT NULL) AS median_s,
                count(*) FILTER (WHERE replied_at IS NOT NULL) AS replied,
                count(*) FILTER (WHERE replied_at IS NULL AND stage NOT IN ('won', 'lost')) AS waiting
         FROM f`,
        [tenantId, days],
      );
      const r = rows[0];
      return {
        days,
        medianMinutes: r?.median_s == null ? null : Math.round(Number(r.median_s) / 60),
        replied: Number(r?.replied ?? 0),
        waiting: Number(r?.waiting ?? 0),
      };
    },

    /**
     * Moves a lead to another stage and records it in the timeline, in one transaction. Returns the
     * stage it was in, or undefined when the agency has no such lead.
     */
    async changeStage(c: {
      tenantId: string;
      leadId: string;
      stage: Stage;
      lostReason?: string | undefined;
      actorUserId: string;
    }) {
      return withTransaction(pool, async (tx) => {
        const { rows } = await tx.query<{ stage: string }>(
          "SELECT stage FROM leads WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
          [c.leadId, c.tenantId],
        );
        const from = rows[0]?.stage;
        if (from === undefined) return undefined;
        if (from === c.stage) return from;
        await tx.query("UPDATE leads SET stage = $3, lost_reason = $4 WHERE id = $1 AND tenant_id = $2", [
          c.leadId,
          c.tenantId,
          c.stage,
          c.stage === "lost" ? (c.lostReason ?? null) : null,
        ]);
        await tx.query(
          "INSERT INTO lead_events (id, tenant_id, lead_id, kind, data, actor_user_id) VALUES ($1, $2, $3, 'stage-changed', $4, $5)",
          [
            ulid(),
            c.tenantId,
            c.leadId,
            JSON.stringify({ from, to: c.stage, ...(c.stage === "lost" ? { reason: c.lostReason } : {}) }),
            c.actorUserId,
          ],
        );
        return from;
      });
    },

    /**
     * Possible duplicates of a lead (FR-3.14): other enquiries from the same contact (phones are stored in E.164,
     * so 017… and +88017… are one contact) or with the same email.
     */
    async duplicates(tenantId: string, id: string) {
      const { rows } = await pool.query<{
        id: string;
        name: string;
        phone: string;
        email: string | null;
        stage: string;
        channel: string;
        created_at: Date;
        same_contact: boolean;
      }>(
        `SELECT l.id, c.name, c.phone, c.email, l.stage, l.channel, l.created_at, l.contact_id = me.contact_id AS same_contact
         FROM leads me JOIN contacts mc ON mc.id = me.contact_id
         JOIN leads l ON l.tenant_id = me.tenant_id AND l.id <> me.id AND l.merged_into IS NULL
         JOIN contacts c ON c.id = l.contact_id
         WHERE me.tenant_id = $1 AND me.id = $2
           AND (l.contact_id = me.contact_id OR (mc.email IS NOT NULL AND lower(c.email) = lower(mc.email)))
         ORDER BY l.created_at DESC LIMIT 20`,
        [tenantId, id],
      );
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        phone: r.phone,
        email: r.email,
        stage: r.stage,
        channel: r.channel,
        createdAt: r.created_at.toISOString(),
        reason: r.same_contact ? ("same-phone" as const) : ("same-email" as const),
      }));
    },

    /**
     * Merges one lead into another (FR-3.14), in one transaction. Every timeline entry, reminder and mention moves
     * to the kept lead, which also records what the merged one was; the merged lead is hidden from lists.
     */
    async merge(
      tenantId: string,
      keepId: string,
      dropId: string,
      actorUserId: string,
    ): Promise<"ok" | "not-found" | "merged"> {
      return withTransaction(pool, async (tx) => {
        const { rows } = await tx.query<{
          id: string;
          contact_id: string;
          merged_into: string | null;
          channel: string;
          stage: string;
          answers: unknown;
          created_at: Date;
        }>(
          `SELECT id, contact_id, merged_into, channel, stage, answers, created_at FROM leads
           WHERE tenant_id = $1 AND id IN ($2, $3) ORDER BY id FOR UPDATE`,
          [tenantId, keepId, dropId],
        );
        const keep = rows.find((r) => r.id === keepId);
        const drop = rows.find((r) => r.id === dropId);
        if (!keep || !drop) return "not-found";
        if (keep.merged_into || drop.merged_into) return "merged";
        for (const table of ["lead_events", "reminders", "mentions"])
          await tx.query(`UPDATE ${table} SET lead_id = $3 WHERE tenant_id = $1 AND lead_id = $2`, [
            tenantId,
            dropId,
            keepId,
          ]);
        const { rows: who } = await tx.query<{ name: string; phone: string; email: string | null }>(
          "SELECT name, phone, email FROM contacts WHERE tenant_id = $1 AND id = $2",
          [tenantId, drop.contact_id],
        );
        if (drop.contact_id !== keep.contact_id)
          await tx.query(`UPDATE contacts SET email = COALESCE(email, $3) WHERE tenant_id = $1 AND id = $2`, [
            tenantId,
            keep.contact_id,
            who[0]?.email ?? null,
          ]);
        await tx.query("UPDATE leads SET merged_into = $3 WHERE tenant_id = $1 AND id = $2", [
          tenantId,
          dropId,
          keepId,
        ]);
        await tx.query(
          `INSERT INTO lead_events (id, tenant_id, lead_id, kind, data, actor_user_id) VALUES ($1, $2, $3, 'merged', $4, $5)`,
          [
            ulid(),
            tenantId,
            keepId,
            JSON.stringify({
              fromLeadId: dropId,
              name: who[0]?.name,
              phone: who[0]?.phone,
              email: who[0]?.email,
              channel: drop.channel,
              stage: drop.stage,
              answers: drop.answers,
              submittedAt: drop.created_at.toISOString(),
            }),
            actorUserId,
          ],
        );
        return "ok";
      });
    },

    async findLead(tenantId: string, id: string): Promise<LeadListItem | undefined> {
      return (await this.listLeads(tenantId, 1, id))[0];
    },

    /** A note in the timeline. Returns false when the agency has no such lead. */
    /** A note in the timeline; each person @mentioned in it (not the author) gets a mention to see (FR-3.13). */
    async addNote(c: { tenantId: string; leadId: string; text: string; actorUserId: string; mentions?: string[] }) {
      const mentioned = [...new Set(c.mentions ?? [])].filter((u) => u !== c.actorUserId);
      return withTransaction(pool, async (tx) => {
        const { rowCount } = await tx.query(
          `INSERT INTO lead_events (id, tenant_id, lead_id, kind, data, actor_user_id)
           SELECT $1, $2, id, 'note', $4, $5 FROM leads WHERE id = $3 AND tenant_id = $2`,
          [
            ulid(),
            c.tenantId,
            c.leadId,
            JSON.stringify({ text: c.text, ...(mentioned.length ? { mentions: mentioned } : {}) }),
            c.actorUserId,
          ],
        );
        if (rowCount !== 1) return false;
        for (const userId of mentioned) {
          await tx.query(
            "INSERT INTO mentions (id, tenant_id, lead_id, user_id, by_user_id, text) VALUES ($1, $2, $3, $4, $5, $6)",
            [ulid(), c.tenantId, c.leadId, userId, c.actorUserId, c.text.slice(0, 300)],
          );
        }
        return true;
      });
    },

    /** Mentions of this person they haven't marked seen, newest first. */
    async unseenMentions(tenantId: string, userId: string) {
      const { rows } = await pool.query<{
        id: string;
        lead_id: string;
        name: string;
        by_user_id: string;
        text: string;
        created_at: Date;
      }>(
        `SELECT m.id, m.lead_id, c.name, m.by_user_id, m.text, m.created_at
           FROM mentions m JOIN leads l ON l.id = m.lead_id JOIN contacts c ON c.id = l.contact_id
          WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.seen_at IS NULL
          ORDER BY m.created_at DESC LIMIT 50`,
        [tenantId, userId],
      );
      return rows.map((r) => ({
        id: r.id,
        leadId: r.lead_id,
        leadName: r.name,
        byUserId: r.by_user_id,
        text: r.text,
        at: r.created_at.toISOString(),
      }));
    },

    async seeMention(tenantId: string, userId: string, id: string) {
      const { rowCount } = await pool.query(
        "UPDATE mentions SET seen_at = now() WHERE id = $1 AND tenant_id = $2 AND user_id = $3 AND seen_at IS NULL",
        [id, tenantId, userId],
      );
      return rowCount === 1;
    },

    /** A reminder for its author, also noted in the timeline. Undefined when there is no such lead. */
    async addReminder(c: { tenantId: string; leadId: string; userId: string; dueAt: Date; text: string }) {
      return withTransaction(pool, async (tx) => {
        const lead = await tx.query("SELECT 1 FROM leads WHERE id = $1 AND tenant_id = $2", [c.leadId, c.tenantId]);
        if (lead.rowCount !== 1) return undefined;
        const id = ulid();
        await tx.query(
          "INSERT INTO reminders (id, tenant_id, lead_id, user_id, due_at, text) VALUES ($1, $2, $3, $4, $5, $6)",
          [id, c.tenantId, c.leadId, c.userId, c.dueAt, c.text],
        );
        await tx.query(
          "INSERT INTO lead_events (id, tenant_id, lead_id, kind, data, actor_user_id) VALUES ($1, $2, $3, 'reminder-set', $4, $5)",
          [ulid(), c.tenantId, c.leadId, JSON.stringify({ text: c.text, dueAt: c.dueAt.toISOString() }), c.userId],
        );
        return id;
      });
    },

    /** This user's open reminders that are due by `until`, oldest first, with the lead's name. */
    async dueReminders(tenantId: string, userId: string, until: Date) {
      const { rows } = await pool.query<{ id: string; lead_id: string; name: string; due_at: Date; text: string }>(
        `SELECT r.id, r.lead_id, c.name, r.due_at, r.text
           FROM reminders r JOIN leads l ON l.id = r.lead_id JOIN contacts c ON c.id = l.contact_id
          WHERE r.tenant_id = $1 AND r.user_id = $2 AND r.done_at IS NULL AND r.due_at <= $3
          ORDER BY r.due_at LIMIT 50`,
        [tenantId, userId, until],
      );
      return rows.map((r) => ({
        id: r.id,
        leadId: r.lead_id,
        leadName: r.name,
        dueAt: r.due_at.toISOString(),
        text: r.text,
      }));
    },

    async completeReminder(tenantId: string, userId: string, id: string) {
      const { rowCount } = await pool.query(
        "UPDATE reminders SET done_at = now() WHERE id = $1 AND tenant_id = $2 AND user_id = $3 AND done_at IS NULL",
        [id, tenantId, userId],
      );
      return rowCount === 1;
    },

    /** Clients (FR-4.1): every contact with how many enquiries, the latest and whether any was won. */
    async listClients(tenantId: string, q?: string) {
      const digits = q?.replace(/\D/g, "") ?? "";
      const { rows } = await pool.query<{
        id: string;
        name: string;
        phone: string;
        email: string | null;
        enquiries: string;
        won: string;
        last_at: Date;
      }>(
        `SELECT c.id, c.name, c.phone, c.email, count(l.id) AS enquiries,
                count(l.id) FILTER (WHERE l.stage = 'won') AS won, max(l.created_at) AS last_at
           FROM contacts c JOIN leads l ON l.contact_id = c.id AND l.merged_into IS NULL
          WHERE c.tenant_id = $1
            AND ($2::text IS NULL OR c.name ILIKE '%' || $2 || '%' OR ($3 <> '' AND c.phone LIKE '%' || ltrim($3, '0') || '%'))
          GROUP BY c.id ORDER BY max(l.created_at) DESC LIMIT 500`,
        [tenantId, q?.trim() || null, digits],
      );
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        phone: r.phone,
        email: r.email,
        enquiries: Number(r.enquiries),
        won: Number(r.won),
        lastEnquiryAt: r.last_at.toISOString(),
      }));
    },

    async timeline(tenantId: string, leadId: string): Promise<TimelineEntry[]> {
      const { rows } = await pool.query<{
        id: string;
        kind: string;
        data: Record<string, unknown>;
        actor_user_id: string | null;
        created_at: Date;
      }>(
        "SELECT id, kind, data, actor_user_id, created_at FROM lead_events WHERE tenant_id = $1 AND lead_id = $2 ORDER BY created_at, id",
        [tenantId, leadId],
      );
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        data: r.data,
        actorUserId: r.actor_user_id,
        createdAt: r.created_at.toISOString(),
      }));
    },
  };
}

export type LeadStore = ReturnType<typeof leadStore>;
