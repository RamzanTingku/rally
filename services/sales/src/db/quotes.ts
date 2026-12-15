import { ulid } from "ulid";
import { quoteTotals, type LineUnit, type QuoteTotals } from "@rally/shared";
import { randomBytes } from "node:crypto";
import { quoteAcceptedV2, quoteChangesRequested, quoteDrafted, quoteSent } from "@rally/contracts";
import { publish } from "@rally/service-kit";
import { withTransaction, type DbClient, type DbPool } from "@rally/service-kit/db";

export const QUOTE_STATUSES = ["draft", "sent", "accepted", "declined", "expired", "revised"] as const;

/** Today's date in Dhaka (UTC+6, no daylight saving), where a quote's "valid until" day is counted. */
export const dhakaToday = (now = new Date()) => new Date(now.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export interface QuoteLine {
  section: string | null;
  catalogItemId: string | null;
  name: string;
  description: string | null;
  unit: LineUnit;
  qtyMilli: number;
  unitPriceMinor: number;
  unitCostMinor: number;
  discountBp: number;
}

export interface QuoteFields {
  clientName: string;
  clientPhone: string | null;
  clientEmail: string | null;
  title: string;
  eventDate: string | null;
  guests: number;
  discountBp: number;
  vatBp: number;
  notes: string | null;
  terms: string | null;
  validUntil: string;
}

export interface Tracking {
  sentAt: string | null;
  sentVia: string | null;
  shareToken: string | null;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  openCount: number;
}

/** Versions (FR-4.6): each change the client asks for opens the next revision. */
export interface Revisions {
  revision: number;
  previousId: string | null;
  /** The revision made from this one, once the client asked for changes. */
  nextId: string | null;
  changeNote: string | null;
  changesRequestedAt: string | null;
  acceptedAt: string | null;
  acceptedName: string | null;
}

/** FR-4.4: the owner's approval of a quote below the agency's minimum margin. */
export interface MarginApproval {
  requestedAt: string | null;
  decision: "approved" | "rejected" | null;
  decidedVersion: number | null;
  note: string | null;
}

export interface Quote extends QuoteFields, Tracking, Revisions {
  id: string;
  marginApproval: MarginApproval;
  number: number;
  leadId: string | null;
  currency: string;
  status: QuoteStatus;
  version: number;
  lines: QuoteLine[];
  totals: QuoteTotals;
  createdAt: string;
  updatedAt: string;
}

export interface QuoteListItem {
  id: string;
  number: number;
  revision: number;
  clientName: string;
  title: string;
  eventDate: string | null;
  guests: number;
  currency: string;
  status: QuoteStatus;
  totalMinor: number;
  marginMinor: number;
  validUntil: string;
  updatedAt: string;
}

/** Bangladesh's standard VAT rate, the default on a new quote. */
export const DEFAULT_VAT_BP = 1500;
export const DEFAULT_VALID_DAYS = 14;

const totalsOf = (f: Pick<QuoteFields, "guests" | "discountBp" | "vatBp">, lines: QuoteLine[]) =>
  quoteTotals({ lines, guests: f.guests, discountBp: f.discountBp, vatBp: f.vatBp });

type Row = Record<string, unknown>;
const iso = (d: unknown) => (d as Date).toISOString();

function toQuote(r: Row, lines: QuoteLine[]): Quote {
  const q = {
    id: r.id as string,
    number: r.number as number,
    leadId: (r.lead_id as string | null) ?? null,
    clientName: r.client_name as string,
    clientPhone: (r.client_phone as string | null) ?? null,
    clientEmail: (r.client_email as string | null) ?? null,
    title: r.title as string,
    eventDate: (r.event_date as string | null) ?? null,
    guests: r.guests as number,
    currency: (r.currency as string).trim(),
    discountBp: r.discount_bp as number,
    vatBp: r.vat_bp as number,
    notes: (r.notes as string | null) ?? null,
    terms: (r.terms as string | null) ?? null,
    validUntil: r.valid_until as string,
    status: r.status as QuoteStatus,
    version: r.version as number,
    lines,
    sentAt: r.sent_at ? iso(r.sent_at) : null,
    sentVia: (r.sent_via as string | null) ?? null,
    shareToken: (r.share_token as string | null) ?? null,
    firstOpenedAt: r.first_opened_at ? iso(r.first_opened_at) : null,
    lastOpenedAt: r.last_opened_at ? iso(r.last_opened_at) : null,
    openCount: (r.open_count as number) ?? 0,
    revision: (r.revision as number) ?? 1,
    previousId: (r.previous_id as string | null)?.trim() ?? null,
    nextId: (r.next_id as string | null)?.trim() ?? null,
    changeNote: (r.change_note as string | null) ?? null,
    changesRequestedAt: r.changes_requested_at ? iso(r.changes_requested_at) : null,
    acceptedAt: r.accepted_at ? iso(r.accepted_at) : null,
    acceptedName: (r.accepted_name as string | null) ?? null,
    marginApproval: {
      requestedAt: r.margin_requested_at ? iso(r.margin_requested_at) : null,
      decision: (r.margin_decision as "approved" | "rejected" | null) ?? null,
      decidedVersion: (r.margin_decided_version as number | null) ?? null,
      note: (r.margin_decision_note as string | null) ?? null,
    },
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
  return { ...q, totals: totalsOf(q, lines) };
}

const toLine = (r: Row): QuoteLine => ({
  section: (r.section as string | null) ?? null,
  catalogItemId: (r.catalog_item_id as string | null)?.trim() ?? null,
  name: r.name as string,
  description: (r.description as string | null) ?? null,
  unit: r.unit as LineUnit,
  qtyMilli: r.qty_milli as number,
  unitPriceMinor: Number(r.unit_price_minor),
  unitCostMinor: Number(r.unit_cost_minor),
  discountBp: r.discount_bp as number,
});

/** Reads and writes quotes. Every query names the agency. */
/** How long a client's link keeps working after the event (FR-2.8). */
export const LINK_DAYS_AFTER_EVENT = 90;
/** A link works until 90 days after the event; a quote with no event date keeps its link. */
const LINK_LIVE = `(event_date IS NULL OR event_date::date >= current_date - ${LINK_DAYS_AFTER_EVENT})`;

/** True when the client's link would already be switched off for an event on this day. */
export const linkWouldBeDead = (eventDate: string | null, now = new Date()) =>
  !!eventDate && eventDate < new Date(now.getTime() - LINK_DAYS_AFTER_EVENT * 86_400_000).toISOString().slice(0, 10);

/** Closes a sent quote and opens its next revision as a draft copy. `note` is what the client asked for, if they did. */
async function openRevision(db: DbClient, r: Row, note: string | null): Promise<{ id: string; revision: number }> {
  const id = ulid();
  const revision = (r.revision as number) + 1;
  await db.query(
    `UPDATE quotes SET status = 'revised', updated_at = now(),
       changes_requested_at = CASE WHEN $2 THEN now() ELSE changes_requested_at END WHERE id = $1`,
    [r.id, note !== null],
  );
  // An expired quote gets a fresh two weeks; its old date would expire the copy at once.
  await db.query(
    `INSERT INTO quotes (id, tenant_id, number, revision, previous_id, change_note, lead_id, client_name,
       client_phone, client_email, title, event_date, guests, currency, discount_bp, vat_bp, notes, terms,
       valid_until, status, total_minor, margin_minor, created_by)
     SELECT $2, tenant_id, number, $3, id, $4, lead_id, client_name, client_phone, client_email, title,
       event_date, guests, currency, discount_bp, vat_bp, notes, terms,
       CASE WHEN $5 THEN $6 ELSE valid_until END, 'draft', total_minor, margin_minor, created_by
     FROM quotes WHERE id = $1`,
    [
      r.id,
      id,
      revision,
      note,
      r.status === "expired",
      new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10),
    ],
  );
  const lines = await db.query<Row>("SELECT * FROM quote_lines WHERE quote_id = $1 ORDER BY position", [r.id]);
  await writeLines(db, (r.tenant_id as string).trim(), id, lines.rows.map(toLine));
  return { id, revision };
}

export function quoteStore(pool: DbPool) {
  return {
    /**
     * Marks a quote sent and gives it a private link (FR-4.5). Sending again keeps the same link.
     * Returns the quote as sent, "empty" without lines, "locked" once accepted or declined.
     */
    async send(
      tenantId: string,
      id: string,
      via: "email" | "whatsapp" | "link",
    ): Promise<Quote | "empty" | "locked" | undefined> {
      const status = await withTransaction(pool, async (db) => {
        const { rows } = await db.query<{
          status: string;
          number: number;
          lead_id: string | null;
          lines: string;
          previous_id: string | null;
        }>(
          `SELECT status, number, lead_id, previous_id,
             (SELECT count(*) FROM quote_lines l WHERE l.quote_id = q.id) AS lines
           FROM quotes q WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [tenantId, id],
        );
        const cur = rows[0];
        if (!cur) return undefined;
        if (cur.status !== "draft" && cur.status !== "sent") return "locked" as const;
        if (Number(cur.lines) === 0) return "empty" as const;
        // A new revision takes over the client's link, so the link they have always shows the latest (FR-5.2).
        let token = randomBytes(24).toString("base64url");
        if (cur.previous_id) {
          const prev = await db.query<{ share_token: string | null }>(
            `UPDATE quotes p SET share_token = NULL FROM (SELECT share_token FROM quotes
               WHERE tenant_id = $1 AND id = $2 FOR UPDATE) old
             WHERE p.tenant_id = $1 AND p.id = $2 RETURNING old.share_token`,
            [tenantId, cur.previous_id],
          );
          token = prev.rows[0]?.share_token ?? token;
        }
        await db.query(
          `UPDATE quotes SET status = 'sent', sent_at = now(), sent_via = $3,
             share_token = coalesce(share_token, $4), updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, id, via, token],
        );
        await publish(
          db,
          quoteSent,
          { quoteId: id, number: cur.number, via, ...(cur.lead_id ? { leadId: cur.lead_id.trim() } : {}) },
          { tenantId },
        );
        return "ok" as const;
      });
      if (status !== "ok") return status;
      return this.get(tenantId, id);
    },

    /**
     * A new private link for the client (FR-2.8): the old one stops working at once. Only for a quote that
     * already has a link; the quote's other revisions never hold one at the same time.
     */
    async resetLink(tenantId: string, id: string): Promise<boolean> {
      const { rowCount } = await pool.query(
        `UPDATE quotes SET share_token = $3, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 AND share_token IS NOT NULL`,
        [tenantId, id, randomBytes(24).toString("base64url")],
      );
      return Boolean(rowCount);
    },

    /** The client's view by link: counts the open while the quote is out (not after it is decided). */
    async openByToken(
      token: string,
    ): Promise<(Quote & { tenantId: string; expired: boolean; previousLines: QuoteLine[] | null }) | undefined> {
      const { rows } = await pool.query<Row>(
        `UPDATE quotes SET open_count = open_count + CASE WHEN status = 'sent' THEN 1 ELSE 0 END,
           first_opened_at = CASE WHEN status = 'sent' THEN coalesce(first_opened_at, now()) ELSE first_opened_at END,
           last_opened_at = CASE WHEN status = 'sent' THEN now() ELSE last_opened_at END
         WHERE share_token = $1 AND ${LINK_LIVE} RETURNING tenant_id, id`,
        [token],
      );
      const r = rows[0];
      if (!r) return undefined;
      const q = await this.get(r.tenant_id as string, r.id as string);
      if (!q) return undefined;
      const previous = q.previousId ? await this.get(r.tenant_id as string, q.previousId) : undefined;
      return {
        ...q,
        tenantId: r.tenant_id as string,
        expired: q.status === "sent" && q.validUntil < dhakaToday(),
        previousLines: previous?.lines ?? null,
      };
    },

    /**
     * The client accepts by link (FR-4.6): typed name, time and IP are kept, and the quote locks.
     * Only a sent quote within its date can be accepted.
     */
    async accept(token: string, name: string, ip: string | null): Promise<"ok" | "expired" | "locked" | undefined> {
      return withTransaction(pool, async (db) => {
        const { rows } = await db.query<Row>(
          `SELECT * FROM quotes WHERE share_token = $1 AND ${LINK_LIVE} FOR UPDATE`,
          [token],
        );
        const r = rows[0];
        if (!r) return undefined;
        if (r.status === "accepted") return "ok"; // a double click
        if (r.status !== "sent") return "locked";
        if ((r.valid_until as string) < dhakaToday()) return "expired";
        await db.query(
          `UPDATE quotes SET status = 'accepted', accepted_at = now(), accepted_name = $2, accepted_ip = $3,
             updated_at = now() WHERE id = $1`,
          [r.id, name, ip],
        );
        const leadId = (r.lead_id as string | null)?.trim();
        const lineRows = await db.query<Row>("SELECT * FROM quote_lines WHERE quote_id = $1 ORDER BY position", [r.id]);
        const { costMinor, vatMinor } = toQuote(r, lineRows.rows.map(toLine)).totals;
        await publish(
          db,
          quoteAcceptedV2,
          {
            quoteId: r.id as string,
            number: r.number as number,
            revision: r.revision as number,
            acceptedName: name,
            total: { amountMinor: Number(r.total_minor), currency: (r.currency as string).trim() },
            ...(leadId ? { leadId } : {}),
            title: r.title as string,
            ...(r.event_date ? { eventDate: r.event_date as string } : {}),
            guests: r.guests as number,
            clientName: r.client_name as string,
            ...(r.client_phone ? { clientPhone: r.client_phone as string } : {}),
            ...(r.client_email ? { clientEmail: r.client_email as string } : {}),
            costMinor,
            vatMinor,
          },
          { tenantId: (r.tenant_id as string).trim() },
        );
        return "ok";
      });
    },

    /**
     * The client asks for changes (FR-4.6): this version is marked revised and the next revision opens as a
     * draft copy for the planner, with the client's note. The link moves to it once it is sent.
     */
    async requestChanges(token: string, comment: string): Promise<"ok" | "locked" | undefined> {
      return withTransaction(pool, async (db) => {
        const { rows } = await db.query<Row>(
          `SELECT * FROM quotes WHERE share_token = $1 AND ${LINK_LIVE} FOR UPDATE`,
          [token],
        );
        const r = rows[0];
        if (!r) return undefined;
        if (r.status !== "sent") return "locked";
        const tenantId = (r.tenant_id as string).trim();
        const { id, revision } = await openRevision(db, r, comment);
        const leadId = (r.lead_id as string | null)?.trim();
        await publish(
          db,
          quoteChangesRequested,
          {
            quoteId: id,
            previousId: r.id as string,
            number: r.number as number,
            revision,
            comment,
            ...(leadId ? { leadId } : {}),
          },
          { tenantId },
        );
        return "ok";
      });
    },

    /**
     * The agency edits a quote it already sent: the sent version closes and a draft copy opens. The client's
     * link moves to the copy once that is sent. Asked twice, it returns the draft that is already open.
     */
    async revise(tenantId: string, id: string): Promise<{ id: string } | "locked" | undefined> {
      return withTransaction(pool, async (db) => {
        const { rows } = await db.query<Row>(
          `SELECT q.*, (SELECT n.id FROM quotes n WHERE n.tenant_id = q.tenant_id AND n.previous_id = q.id) AS next_id
           FROM quotes q WHERE q.tenant_id = $1 AND q.id = $2 FOR UPDATE`,
          [tenantId, id],
        );
        const r = rows[0];
        if (!r) return undefined;
        if (r.status === "revised" && r.next_id) return { id: r.next_id as string };
        if (r.status !== "sent" && r.status !== "expired") return "locked";
        return { id: (await openRevision(db, r, null)).id };
      });
    },

    async list(
      tenantId: string,
      opts: { status?: QuoteStatus | undefined; q?: string | undefined; phone?: string | undefined } = {},
    ) {
      const params: unknown[] = [tenantId];
      let where = "tenant_id = $1";
      if (opts.status) {
        params.push(opts.status);
        where += ` AND status = $${params.length}`;
      }
      if (opts.phone) {
        params.push(opts.phone.replace(/\D/g, "").slice(-10));
        where += ` AND right(regexp_replace(coalesce(client_phone, ''), '\\D', '', 'g'), 10) = $${params.length}`;
      }
      if (opts.q) {
        params.push(`%${opts.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
        where += ` AND (client_name ILIKE $${params.length} OR title ILIKE $${params.length})`;
      }
      const { rows } = await pool.query<Row>(
        `SELECT id, number, revision, client_name, title, event_date, guests, currency, status, total_minor, margin_minor,
                valid_until, updated_at
         FROM quotes WHERE ${where} ORDER BY updated_at DESC LIMIT 200`,
        params,
      );
      return rows.map((r): QuoteListItem => ({
        id: r.id as string,
        number: r.number as number,
        revision: r.revision as number,
        clientName: r.client_name as string,
        title: r.title as string,
        eventDate: (r.event_date as string | null) ?? null,
        guests: r.guests as number,
        currency: (r.currency as string).trim(),
        status: r.status as QuoteStatus,
        totalMinor: Number(r.total_minor),
        marginMinor: Number(r.margin_minor),
        validUntil: r.valid_until as string,
        updatedAt: iso(r.updated_at),
      }));
    },

    async get(tenantId: string, id: string): Promise<Quote | undefined> {
      const { rows } = await pool.query<Row>(
        `SELECT q.*, (SELECT n.id FROM quotes n WHERE n.tenant_id = q.tenant_id AND n.previous_id = q.id) AS next_id
         FROM quotes q WHERE q.tenant_id = $1 AND q.id = $2`,
        [tenantId, id],
      );
      if (!rows[0]) return undefined;
      const lines = await pool.query<Row>(
        "SELECT * FROM quote_lines WHERE tenant_id = $1 AND quote_id = $2 ORDER BY position",
        [tenantId, id],
      );
      return toQuote(rows[0], lines.rows.map(toLine));
    },

    /** A new draft. Numbers count up per agency; the advisory lock keeps two drafts from taking one. */
    async create(
      tenantId: string,
      userId: string,
      input: Pick<QuoteFields, "clientName" | "clientPhone" | "clientEmail" | "title" | "eventDate" | "guests"> & {
        leadId: string | null;
        currency: string;
        lines?: QuoteLine[] | undefined;
        today: string;
      },
    ): Promise<string> {
      const id = ulid();
      const validUntil = new Date(Date.parse(input.today) + DEFAULT_VALID_DAYS * 86_400_000).toISOString().slice(0, 10);
      const lines = input.lines ?? [];
      const totals = totalsOf({ guests: input.guests, discountBp: 0, vatBp: DEFAULT_VAT_BP }, lines);
      await withTransaction(pool, async (db) => {
        await db.query("SELECT pg_advisory_xact_lock(hashtext('quote-number:' || $1))", [tenantId]);
        const { rows } = await db.query<{ n: number }>(
          "SELECT coalesce(max(number), 0) + 1 AS n FROM quotes WHERE tenant_id = $1",
          [tenantId],
        );
        await db.query(
          `INSERT INTO quotes (id, tenant_id, number, lead_id, client_name, client_phone, client_email, title,
             event_date, guests, currency, discount_bp, vat_bp, valid_until, status, total_minor, margin_minor,
             created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, $12, $13, 'draft', $14, $15, $16)`,
          [
            id,
            tenantId,
            rows[0]!.n,
            input.leadId,
            input.clientName,
            input.clientPhone,
            input.clientEmail,
            input.title,
            input.eventDate,
            input.guests,
            input.currency,
            DEFAULT_VAT_BP,
            validUntil,
            totals.totalMinor,
            totals.marginMinor,
            userId,
          ],
        );
        await writeLines(db, tenantId, id, lines);
        await publish(
          db,
          quoteDrafted,
          { quoteId: id, number: rows[0]!.n, ...(input.leadId ? { leadId: input.leadId } : {}) },
          { tenantId },
        );
      });
      return id;
    },

    /**
     * Saves a draft's fields and lines in one go. Returns the new version, "conflict" when someone saved
     * since `version`, "locked" when it is no longer a draft, or undefined when there's no such quote.
     */
    async save(
      tenantId: string,
      id: string,
      version: number,
      fields: QuoteFields,
      lines: QuoteLine[],
    ): Promise<number | "conflict" | "locked" | undefined> {
      return withTransaction(pool, async (db) => {
        const { rows } = await db.query<{ version: number; status: string }>(
          "SELECT version, status FROM quotes WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
          [tenantId, id],
        );
        const cur = rows[0];
        if (!cur) return undefined;
        if (cur.version !== version) return "conflict";
        if (cur.status !== "draft") return "locked";
        const totals = totalsOf(fields, lines);
        await db.query(
          `UPDATE quotes SET client_name = $3, client_phone = $4, client_email = $5, title = $6, event_date = $7,
             guests = $8, discount_bp = $9, vat_bp = $10, notes = $11, terms = $12, valid_until = $13,
             total_minor = $14, margin_minor = $15, version = version + 1, updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [
            tenantId,
            id,
            fields.clientName,
            fields.clientPhone,
            fields.clientEmail,
            fields.title,
            fields.eventDate,
            fields.guests,
            fields.discountBp,
            fields.vatBp,
            fields.notes,
            fields.terms,
            fields.validUntil,
            totals.totalMinor,
            totals.marginMinor,
          ],
        );
        await writeLines(db, tenantId, id, lines);
        return version + 1;
      });
    },
  };
}

async function writeLines(db: { query: DbPool["query"] }, tenantId: string, quoteId: string, lines: QuoteLine[]) {
  await db.query("DELETE FROM quote_lines WHERE tenant_id = $1 AND quote_id = $2", [tenantId, quoteId]);
  for (const [i, l] of lines.entries()) {
    await db.query(
      `INSERT INTO quote_lines (id, tenant_id, quote_id, position, section, catalog_item_id, name, description, unit,
         qty_milli, unit_price_minor, unit_cost_minor, discount_bp)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        ulid(),
        tenantId,
        quoteId,
        i,
        l.section,
        l.catalogItemId,
        l.name,
        l.description,
        l.unit,
        l.qtyMilli,
        l.unitPriceMinor,
        l.unitCostMinor,
        l.discountBp,
      ],
    );
  }
}
