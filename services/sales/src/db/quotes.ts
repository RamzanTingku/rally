import { ulid } from "ulid";
import { quoteTotals, type LineUnit, type QuoteTotals } from "@rally/shared";
import { quoteDrafted } from "@rally/contracts";
import { publish } from "@rally/service-kit";
import { withTransaction, type DbPool } from "@rally/service-kit/db";

export const QUOTE_STATUSES = ["draft", "sent", "accepted", "declined", "expired"] as const;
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

export interface Quote extends QuoteFields {
  id: string;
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
export function quoteStore(pool: DbPool) {
  return {
    async list(tenantId: string, opts: { status?: QuoteStatus | undefined; q?: string | undefined } = {}) {
      const params: unknown[] = [tenantId];
      let where = "tenant_id = $1";
      if (opts.status) {
        params.push(opts.status);
        where += ` AND status = $${params.length}`;
      }
      if (opts.q) {
        params.push(`%${opts.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
        where += ` AND (client_name ILIKE $${params.length} OR title ILIKE $${params.length})`;
      }
      const { rows } = await pool.query<Row>(
        `SELECT id, number, client_name, title, event_date, guests, currency, status, total_minor, margin_minor,
                valid_until, updated_at
         FROM quotes WHERE ${where} ORDER BY updated_at DESC LIMIT 200`,
        params,
      );
      return rows.map((r): QuoteListItem => ({
        id: r.id as string,
        number: r.number as number,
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
      const { rows } = await pool.query<Row>("SELECT * FROM quotes WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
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
