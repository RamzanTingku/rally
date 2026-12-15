import { ulid } from "ulid";
import { eventCreated } from "@rally/contracts";
import { publish } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { seedChecklist } from "../tasks.js";

export const EVENT_TYPES = ["wedding", "corporate", "conference", "tour", "other"] as const;
export const EVENT_STATUSES = ["planning", "confirmed", "live", "completed", "closed", "cancelled"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/** Which statuses a person may move an event to by hand (FR-6.1). Confirmed comes from the deposit. */
export const MOVES: Record<EventStatus, EventStatus[]> = {
  planning: ["confirmed", "cancelled"],
  confirmed: ["live", "completed", "cancelled"],
  live: ["completed"],
  completed: ["closed"],
  closed: [],
  cancelled: [],
};

type Row = Record<string, unknown>;
type Q = Pick<DbPool, "query">;
const day = (v: unknown) =>
  v instanceof Date
    ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`
    : ((v as string | null) ?? null);
const trim = (v: unknown) => (v as string | null)?.trim() ?? null;

function toEvent(r: Row) {
  return {
    id: trim(r.id)!,
    quoteId: trim(r.quote_id),
    leadId: trim(r.lead_id),
    name: r.name as string,
    type: r.type as (typeof EVENT_TYPES)[number],
    startDate: day(r.start_date),
    endDate: day(r.end_date),
    venue: (r.venue as string | null) ?? null,
    clientName: r.client_name as string,
    clientPhone: (r.client_phone as string | null) ?? null,
    clientEmail: (r.client_email as string | null) ?? null,
    guests: r.guests as number,
    status: r.status as EventStatus,
    currency: trim(r.currency)!,
    revenueMinor: Number(r.revenue_minor),
    vatMinor: Number(r.vat_minor),
    budgetMinor: Number(r.budget_minor),
    notes: (r.notes as string | null) ?? null,
    version: r.version as number,
  };
}
export type RallyEvent = ReturnType<typeof toEvent>;

export interface EventInput {
  name: string;
  type: (typeof EVENT_TYPES)[number];
  startDate: string | null;
  endDate: string | null;
  venue: string | null;
  clientName: string;
  clientPhone: string | null;
  clientEmail: string | null;
  guests: number;
  notes: string | null;
  /** What the event should cost; left as it is when not given. */
  budgetMinor?: number | undefined;
}

/** Guesses the type from the quote's title: good enough until event templates (FR-6.2). */
export const typeFrom = (title: string): (typeof EVENT_TYPES)[number] =>
  /wedding|holud|biye|reception|mehendi|বিয়ে|হলুদ/i.test(title)
    ? "wedding"
    : /conference|summit|seminar/i.test(title)
      ? "conference"
      : /tour|trip|travel/i.test(title)
        ? "tour"
        : /corporate|launch|meeting|party|annual/i.test(title)
          ? "corporate"
          : "other";

/** Events of one agency. Every query names the agency. */
export function eventStore(pool: Q) {
  return {
    async list(tenantId: string, status?: string, phone?: string) {
      const params: unknown[] = [tenantId];
      let where = "tenant_id = $1";
      if (status) {
        params.push(status);
        where += ` AND status = $${params.length}`;
      }
      if (phone) {
        params.push(phone.replace(/\D/g, "").slice(-10));
        where += ` AND right(regexp_replace(coalesce(client_phone, ''), '\\D', '', 'g'), 10) = $${params.length}`;
      }
      const { rows } = await pool.query<Row>(
        `SELECT * FROM events WHERE ${where} ORDER BY start_date NULLS LAST, created_at DESC LIMIT 300`,
        params,
      );
      return rows.map(toEvent);
    },
    /** Events still running (planning, confirmed or live), for the plan's active-events limit (FR-1.2). */
    async activeCount(tenantId: string): Promise<number> {
      const { rows } = await pool.query<{ n: string }>(
        "SELECT count(*) AS n FROM events WHERE tenant_id = $1 AND status IN ('planning', 'confirmed', 'live')",
        [tenantId],
      );
      return Number(rows[0]!.n);
    },
    async get(tenantId: string, id: string) {
      const { rows } = await pool.query<Row>("SELECT * FROM events WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
      return rows[0] ? toEvent(rows[0]) : undefined;
    },
    /** Makes an event; with a quote, only once per quote. Returns its id, or undefined when it already exists. */
    async create(
      tenantId: string,
      e: EventInput & {
        quoteId?: string;
        leadId?: string;
        currency: string;
        revenueMinor?: number;
        vatMinor?: number;
        budgetMinor?: number;
      },
    ) {
      const id = ulid();
      const { rowCount } = await pool.query(
        `INSERT INTO events (id, tenant_id, quote_id, lead_id, name, type, start_date, end_date, venue, client_name,
           client_phone, client_email, guests, status, currency, revenue_minor, budget_minor, notes, vat_minor)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'planning', $14, $15, $16, $17, $18)
         ON CONFLICT (tenant_id, quote_id) DO NOTHING`,
        [
          id,
          tenantId,
          e.quoteId ?? null,
          e.leadId ?? null,
          e.name,
          e.type,
          e.startDate,
          e.endDate,
          e.venue,
          e.clientName,
          e.clientPhone,
          e.clientEmail,
          e.guests,
          e.currency,
          e.revenueMinor ?? 0,
          e.budgetMinor ?? 0,
          e.notes,
          e.vatMinor ?? 0,
        ],
      );
      if (!rowCount) return undefined;
      await seedChecklist(pool, tenantId, id, e.type);
      await publish(
        pool,
        eventCreated,
        {
          eventId: id,
          startsAt: new Date(`${e.startDate ?? new Date().toISOString().slice(0, 10)}T00:00:00+06:00`).toISOString(),
          ...(e.quoteId ? { quoteId: e.quoteId } : {}),
        },
        { tenantId },
      );
      return id;
    },
    async save(tenantId: string, id: string, version: number, e: EventInput) {
      const { rows } = await pool.query<Row>(
        `UPDATE events SET name = $4, type = $5, start_date = $6, end_date = $7, venue = $8, client_name = $9,
           client_phone = $10, client_email = $11, guests = $12, notes = $13,
           budget_minor = COALESCE($14, budget_minor), version = version + 1, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 AND version = $3 RETURNING id`,
        [
          tenantId,
          id,
          version,
          e.name,
          e.type,
          e.startDate,
          e.endDate,
          e.venue,
          e.clientName,
          e.clientPhone,
          e.clientEmail,
          e.guests,
          e.notes,
          e.budgetMinor ?? null,
        ],
      );
      if (rows[0]) return "ok" as const;
      return (await this.get(tenantId, id)) ? ("conflict" as const) : undefined;
    },
    /** Moves the status by hand, if the move is allowed. */
    async move(tenantId: string, id: string, to: EventStatus) {
      const cur = await this.get(tenantId, id);
      if (!cur) return undefined;
      if (!MOVES[cur.status].includes(to)) return "not-allowed" as const;
      await pool.query(
        "UPDATE events SET status = $3, version = version + 1, updated_at = now() WHERE tenant_id = $1 AND id = $2 AND status = $4",
        [tenantId, id, to, cur.status],
      );
      return "ok" as const;
    },
  };
}
