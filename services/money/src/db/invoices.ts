import { ulid } from "ulid";
import { divRound, percentOf } from "@rally/shared";
import { invoiceIssued, invoicePaid, paymentRefunded, paymentSucceeded } from "@rally/contracts";
import { publish } from "@rally/service-kit";
import { withTransaction, type DbPool } from "@rally/service-kit/db";
import { planOverdue } from "../overdue.js";

export const INVOICE_STATUSES = ["draft", "sent", "partially_paid", "paid", "void"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const PAY_METHODS = ["cash", "bank", "bkash", "nagad", "sslcommerz"] as const;
/** What a client may report by hand; online payments are confirmed by the gateway itself. */
export const CLAIM_METHODS = ["cash", "bank", "bkash", "nagad"] as const;

export interface InvoiceLine {
  description: string;
  qtyMilli: number;
  unitPriceMinor: number;
  vatBp: number;
}

export interface InvoiceFields {
  clientName: string;
  clientEmail: string | null;
  clientPhone: string | null;
  title: string;
  dueDate: string;
  notes: string | null;
}

/** Dhaka's date (UTC+6), where due dates are counted. */
export const dhakaToday = (now = new Date()) => new Date(now.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);

/** Line amount = quantity × price, VAT per line (BRL-10). */
export function invoiceTotals(lines: InvoiceLine[]) {
  let subtotalMinor = 0;
  let vatMinor = 0;
  const each = lines.map((l) => {
    const amountMinor = divRound(l.qtyMilli * l.unitPriceMinor, 1000);
    const vat = percentOf(amountMinor, l.vatBp);
    subtotalMinor += amountMinor;
    vatMinor += vat;
    return { amountMinor, vatMinor: vat };
  });
  return { lines: each, subtotalMinor, vatMinor, totalMinor: subtotalMinor + vatMinor };
}

type Row = Record<string, unknown>;
/** node-pg reads a date column as local midnight; give it back as YYYY-MM-DD. */
const day = (v: unknown) =>
  v instanceof Date
    ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`
    : (v as string);
const iso = (d: unknown) => (d ? (d as Date).toISOString() : null);
export const invoiceNumber = (year: number, seq: number) => `INV-${year}-${String(seq).padStart(4, "0")}`;

/** What a client still has to pay: the total, less what they paid and what was refunded for good. */
export const stillToPay = (r: Row) => Number(r.total_minor) - Number(r.credited_minor) - Number(r.paid_minor);

function toInvoice(r: Row) {
  const status = r.status as InvoiceStatus;
  const dueDate = day(r.due_date);
  return {
    id: (r.id as string).trim(),
    number: invoiceNumber(r.year as number, r.seq as number),
    quoteId: (r.quote_id as string | null)?.trim() ?? null,
    eventId: (r.event_id as string | null)?.trim() ?? null,
    clientName: r.client_name as string,
    clientEmail: (r.client_email as string | null) ?? null,
    clientPhone: (r.client_phone as string | null) ?? null,
    title: r.title as string,
    currency: (r.currency as string).trim(),
    issueDate: day(r.issue_date),
    dueDate,
    status,
    overdue: (status === "sent" || status === "partially_paid") && dueDate < dhakaToday(),
    subtotalMinor: Number(r.subtotal_minor),
    vatMinor: Number(r.vat_minor),
    totalMinor: Number(r.total_minor),
    paidMinor: Number(r.paid_minor),
    creditedMinor: Number(r.credited_minor),
    balanceMinor: status === "void" ? 0 : stillToPay(r),
    notes: (r.notes as string | null) ?? null,
    sentAt: iso(r.sent_at),
    voidedAt: iso(r.voided_at),
    voidReason: (r.void_reason as string | null) ?? null,
    version: r.version as number,
    createdAt: iso(r.created_at)!,
  };
}
export type Invoice = ReturnType<typeof toInvoice>;

async function writeLines(db: Pick<DbPool, "query">, tenantId: string, id: string, lines: InvoiceLine[]) {
  await db.query("DELETE FROM invoice_lines WHERE tenant_id = $1 AND invoice_id = $2", [tenantId, id]);
  for (const [i, l] of lines.entries()) {
    await db.query(
      `INSERT INTO invoice_lines (id, tenant_id, invoice_id, position, description, qty_milli, unit_price_minor, vat_bp)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [ulid(), tenantId, id, i, l.description, l.qtyMilli, l.unitPriceMinor, l.vatBp],
    );
  }
}

/** A void invoice's rebilled expenses go back to waiting for the next invoice (FR-11.5). */
const releaseRebilled = (db: Pick<DbPool, "query">, tenantId: string, id: string) =>
  db.query("UPDATE expenses SET rebilled_invoice_id = NULL WHERE tenant_id = $1 AND rebilled_invoice_id = $2", [
    tenantId,
    id,
  ]);

/** Invoices and payments of one agency. Every query names the agency. */
export function invoiceStore(pool: DbPool) {
  return {
    async list(
      tenantId: string,
      opts: {
        status?: string | undefined;
        quoteId?: string | undefined;
        eventId?: string | undefined;
        phone?: string | undefined;
      } = {},
    ) {
      const params: unknown[] = [tenantId];
      let where = "tenant_id = $1";
      if (opts.status === "overdue") {
        params.push(dhakaToday());
        where += ` AND status IN ('sent', 'partially_paid') AND due_date < $${params.length}`;
      } else if (opts.status) {
        params.push(opts.status);
        where += ` AND status = $${params.length}`;
      }
      if (opts.phone) {
        params.push(opts.phone.replace(/\D/g, "").slice(-10));
        where += ` AND right(regexp_replace(coalesce(client_phone, ''), '\\D', '', 'g'), 10) = $${params.length}`;
      }
      if (opts.quoteId && opts.eventId) {
        params.push(opts.quoteId, opts.eventId);
        where += ` AND (quote_id = $${params.length - 1} OR event_id = $${params.length})`;
      } else if (opts.quoteId) {
        params.push(opts.quoteId);
        where += ` AND quote_id = $${params.length}`;
      } else if (opts.eventId) {
        params.push(opts.eventId);
        where += ` AND event_id = $${params.length}`;
      }
      const { rows } = await pool.query<Row>(
        `SELECT * FROM invoices WHERE ${where} ORDER BY year DESC, seq DESC LIMIT 300`,
        params,
      );
      return rows.map(toInvoice);
    },

    /** A quote's invoices, by the quote alone: for the client's page, which knows no agency. */
    async byQuote(quoteId: string) {
      const { rows } = await pool.query<Row>("SELECT * FROM invoices WHERE quote_id = $1 ORDER BY due_date", [quoteId]);
      return rows.map(toInvoice);
    },

    async get(tenantId: string, id: string) {
      const { rows } = await pool.query<Row>("SELECT * FROM invoices WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
      if (!rows[0]) return undefined;
      const lines = await pool.query<Row>(
        "SELECT * FROM invoice_lines WHERE tenant_id = $1 AND invoice_id = $2 ORDER BY position",
        [tenantId, id],
      );
      const pays = await pool.query<Row>(
        "SELECT * FROM payments WHERE tenant_id = $1 AND invoice_id = $2 ORDER BY paid_on, created_at",
        [tenantId, id],
      );
      const backs = await pool.query<Row>(
        "SELECT * FROM refunds WHERE tenant_id = $1 AND invoice_id = $2 ORDER BY refunded_on, created_at",
        [tenantId, id],
      );
      const ls: InvoiceLine[] = lines.rows.map((l) => ({
        description: l.description as string,
        qtyMilli: l.qty_milli as number,
        unitPriceMinor: Number(l.unit_price_minor),
        vatBp: l.vat_bp as number,
      }));
      const t = invoiceTotals(ls);
      return {
        ...toInvoice(rows[0]),
        lines: ls.map((l, i) => ({ ...l, ...t.lines[i]! })),
        payments: pays.rows.map((p) => ({
          id: (p.id as string).trim(),
          amountMinor: Number(p.amount_minor),
          method: p.method as string,
          paidOn: day(p.paid_on),
          reference: (p.reference as string | null) ?? null,
          refundedMinor: backs.rows
            .filter((b) => b.payment_id === p.id)
            .reduce((sum, b) => sum + Number(b.amount_minor), 0),
        })),
        refunds: backs.rows.map((b) => ({
          id: (b.id as string).trim(),
          paymentId: (b.payment_id as string).trim(),
          amountMinor: Number(b.amount_minor),
          method: b.method as string,
          refundedOn: day(b.refunded_on),
          reason: b.reason as string,
          reference: (b.reference as string | null) ?? null,
        })),
      };
    },

    /** A new draft with the next number for this year (BRL-09). Numbers are never reused. */
    async create(
      tenantId: string,
      userId: string,
      input: InvoiceFields & {
        currency: string;
        lines: InvoiceLine[];
        quoteId?: string | null;
        eventId?: string | null;
        kind?: "deposit" | "instalment" | "manual";
      },
      db?: Pick<DbPool, "query">,
    ): Promise<string> {
      const id = ulid();
      const today = dhakaToday();
      const year = Number(today.slice(0, 4));
      const run = async (q: Pick<DbPool, "query">) => {
        // FR-11.5: approved expenses marked rebillable, not yet on an invoice, join the event's next invoice.
        const lines = [...input.lines];
        if (input.eventId) {
          const { rows: rebill } = await q.query<{ id: string; description: string; amount_minor: string }>(
            `SELECT id, description, amount_minor FROM expenses
             WHERE tenant_id = $1 AND event_id = $2 AND currency = $3 AND rebillable AND status = 'approved'
               AND rebilled_invoice_id IS NULL
             ORDER BY paid_on, created_at FOR UPDATE`,
            [tenantId, input.eventId, input.currency],
          );
          for (const x of rebill)
            lines.push({
              description: x.description,
              qtyMilli: 1000,
              unitPriceMinor: Number(x.amount_minor),
              vatBp: 0,
            });
          if (rebill.length)
            await q.query("UPDATE expenses SET rebilled_invoice_id = $3 WHERE tenant_id = $1 AND id = ANY($2)", [
              tenantId,
              rebill.map((x) => x.id),
              id,
            ]);
        }
        const t = invoiceTotals(lines);
        await q.query("SELECT pg_advisory_xact_lock(hashtext('invoice-number:' || $1::text || ':' || $2::text))", [
          tenantId,
          year,
        ]);
        const { rows } = await q.query<{ n: number }>(
          "SELECT coalesce(max(seq), 0) + 1 AS n FROM invoices WHERE tenant_id = $1 AND year = $2",
          [tenantId, year],
        );
        await q.query(
          `INSERT INTO invoices (id, tenant_id, year, seq, quote_id, event_id, client_name, client_email, client_phone,
             title, currency, issue_date, due_date, status, subtotal_minor, vat_minor, total_minor, notes, created_by, kind)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'draft', $14, $15, $16, $17, $18, $19)`,
          [
            id,
            tenantId,
            year,
            rows[0]!.n,
            input.quoteId ?? null,
            input.eventId ?? null,
            input.clientName,
            input.clientEmail,
            input.clientPhone,
            input.title,
            input.currency,
            today,
            input.dueDate,
            t.subtotalMinor,
            t.vatMinor,
            t.totalMinor,
            input.notes,
            userId,
            input.kind ?? "manual",
          ],
        );
        await writeLines(q, tenantId, id, lines);
      };
      if (db) await run(db);
      else await withTransaction(pool, run);
      return id;
    },

    /** Saves a draft. "conflict" when someone saved since `version`; "locked" once sent. */
    async save(tenantId: string, id: string, version: number, f: InvoiceFields, lines: InvoiceLine[]) {
      return withTransaction(pool, async (db) => {
        const { rows } = await db.query<Row>(
          "SELECT version, status FROM invoices WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
          [tenantId, id],
        );
        if (!rows[0]) return undefined;
        if (rows[0].version !== version) return "conflict" as const;
        if (rows[0].status !== "draft") return "locked" as const;
        const t = invoiceTotals(lines);
        await db.query(
          `UPDATE invoices SET client_name = $3, client_email = $4, client_phone = $5, title = $6, due_date = $7,
             notes = $8, subtotal_minor = $9, vat_minor = $10, total_minor = $11, version = version + 1,
             updated_at = now() WHERE tenant_id = $1 AND id = $2`,
          [
            tenantId,
            id,
            f.clientName,
            f.clientEmail,
            f.clientPhone,
            f.title,
            f.dueDate,
            f.notes,
            t.subtotalMinor,
            t.vatMinor,
            t.totalMinor,
          ],
        );
        await writeLines(db, tenantId, id, lines);
        return version + 1;
      });
    },

    /** Issues a draft to the client. */
    async send(tenantId: string, id: string) {
      return withTransaction(pool, async (db) => {
        const { rows } = await db.query<Row>("SELECT * FROM invoices WHERE tenant_id = $1 AND id = $2 FOR UPDATE", [
          tenantId,
          id,
        ]);
        const r = rows[0];
        if (!r) return undefined;
        if (r.status !== "draft") return r.status === "void" ? ("locked" as const) : ("ok" as const);
        if (Number(r.total_minor) <= 0) return "empty" as const;
        await db.query("UPDATE invoices SET status = 'sent', sent_at = now(), updated_at = now() WHERE id = $1", [id]);
        await planOverdue(db, tenantId, id, day(r.due_date));
        await publish(
          db,
          invoiceIssued,
          {
            invoiceId: id,
            total: { amountMinor: Number(r.total_minor), currency: (r.currency as string).trim() },
            dueOn: day(r.due_date),
          },
          { tenantId },
        );
        return "issued" as const;
      });
    },

    /** Records money received (FR-10.2, FR-10.4). Never more than the balance; Paid once it's all in. */
    async pay(
      tenantId: string,
      userId: string,
      id: string,
      p: { amountMinor: number; method: (typeof PAY_METHODS)[number]; paidOn: string; reference: string | null },
    ) {
      return withTransaction(pool, async (db) => {
        const { rows } = await db.query<Row>("SELECT * FROM invoices WHERE tenant_id = $1 AND id = $2 FOR UPDATE", [
          tenantId,
          id,
        ]);
        const r = rows[0];
        if (!r) return undefined;
        if (r.status !== "sent" && r.status !== "partially_paid") return "locked" as const;
        const balance = stillToPay(r);
        if (p.amountMinor > balance) return "too-much" as const;
        const paymentId = ulid();
        await db.query(
          `INSERT INTO payments (id, tenant_id, invoice_id, amount_minor, method, paid_on, reference, recorded_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [paymentId, tenantId, id, p.amountMinor, p.method, p.paidOn, p.reference, userId],
        );
        await db.query(
          `UPDATE invoices SET paid_minor = paid_minor + $2,
             status = CASE WHEN paid_minor + $2 >= total_minor - credited_minor THEN 'paid' ELSE 'partially_paid' END,
             updated_at = now() WHERE id = $1`,
          [id, p.amountMinor],
        );
        await publish(
          db,
          paymentSucceeded,
          {
            paymentId,
            invoiceId: id,
            amount: { amountMinor: p.amountMinor, currency: (r.currency as string).trim() },
            provider: p.method,
          },
          { tenantId },
        );
        if (p.amountMinor === balance) {
          await publish(
            db,
            invoicePaid,
            {
              invoiceId: id,
              ...(r.quote_id ? { quoteId: (r.quote_id as string).trim() } : {}),
              deposit: r.kind === "deposit",
              total: { amountMinor: Number(r.total_minor), currency: (r.currency as string).trim() },
            },
            { tenantId },
          );
        }
        return "ok" as const;
      });
    },

    /**
     * Records money given back from one payment (FR-10.7), never more than is left of it. The client either owes
     * that amount again, or doesn't: then it comes off the invoice, which is void once nothing of it is left.
     */
    async refund(
      tenantId: string,
      userId: string,
      id: string,
      p: {
        paymentId: string;
        amountMinor: number;
        method: (typeof PAY_METHODS)[number];
        refundedOn: string;
        reason: string;
        reference: string | null;
        owedAgain: boolean;
      },
    ) {
      return withTransaction(pool, async (db) => {
        const { rows } = await db.query<Row>("SELECT * FROM invoices WHERE tenant_id = $1 AND id = $2 FOR UPDATE", [
          tenantId,
          id,
        ]);
        const r = rows[0];
        if (!r) return undefined;
        const pays = await db.query<Row>(
          `SELECT p.amount_minor, p.paid_on,
             (SELECT coalesce(sum(b.amount_minor), 0) FROM refunds b WHERE b.payment_id = p.id) AS refunded
           FROM payments p WHERE p.tenant_id = $1 AND p.invoice_id = $2 AND p.id = $3`,
          [tenantId, id, p.paymentId],
        );
        const payment = pays.rows[0];
        if (!payment) return "no-payment" as const;
        if (p.amountMinor > Number(payment.amount_minor) - Number(payment.refunded)) return "too-much" as const;
        if (p.refundedOn < (day(payment.paid_on) as string)) return "too-early" as const;
        const refundId = ulid();
        await db.query(
          `INSERT INTO refunds (id, tenant_id, invoice_id, payment_id, amount_minor, method, refunded_on, reason,
             reference, recorded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [refundId, tenantId, id, p.paymentId, p.amountMinor, p.method, p.refundedOn, p.reason, p.reference, userId],
        );
        const paid = Number(r.paid_minor) - p.amountMinor;
        const credited = Number(r.credited_minor) + (p.owedAgain ? 0 : p.amountMinor);
        const owed = Number(r.total_minor) - credited;
        const status: InvoiceStatus = owed <= 0 ? "void" : paid >= owed ? "paid" : paid > 0 ? "partially_paid" : "sent";
        await db.query(
          `UPDATE invoices SET paid_minor = $2, credited_minor = $3, status = $4::varchar, updated_at = now(),
             voided_at = CASE WHEN $4::varchar = 'void' THEN now() END,
             void_reason = CASE WHEN $4::varchar = 'void' THEN $5 END
           WHERE id = $1`,
          [id, paid, credited, status, p.reason],
        );
        if (status === "void") await releaseRebilled(db, tenantId, id);
        await publish(
          db,
          paymentRefunded,
          {
            refundId,
            paymentId: p.paymentId,
            invoiceId: id,
            amount: { amountMinor: p.amountMinor, currency: (r.currency as string).trim() },
            method: p.method,
            reason: p.reason,
          },
          { tenantId },
        );
        return "ok" as const;
      });
    },

    /** Voids an invoice: it keeps its number and can't be paid. Not once money came in (refund first). */
    async void(tenantId: string, id: string, reason: string) {
      const { rows } = await pool.query<Row>(
        `UPDATE invoices SET status = 'void', voided_at = now(), void_reason = $3, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 AND status IN ('draft', 'sent') AND paid_minor = 0 RETURNING id`,
        [tenantId, id, reason],
      );
      if (rows[0]) {
        await releaseRebilled(pool, tenantId, id);
        return "ok" as const;
      }
      const exists = await pool.query("SELECT 1 FROM invoices WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
      return exists.rowCount ? ("locked" as const) : undefined;
    },
  };
}
