import { z } from "zod";
import { ulid } from "ulid";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { invoiceStore } from "./db/invoices.js";
import type { SslcommerzClient } from "./sslcommerz.js";

/**
 * Online invoice payment through SSLCommerz (FR-10.3). The client presses Pay online on their private page;
 * Rally starts a hosted checkout for the balance; SSLCommerz sends the browser (and its IPN) back here; Rally
 * asks the validation API, then records exactly one payment and sends the client back to their page.
 */
export function onlineRoutes(
  app: FastifyInstance,
  deps: {
    pool?: DbPool | undefined;
    gateway: SslcommerzClient | null;
    /** The gateway's public address, for SSLCommerz to send the browser back to */
    apiUrl: string;
    portalUrl: string;
  },
): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const tags = ["money"];
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return deps.pool;
  };
  // SSLCommerz posts its results as an HTML form.
  v1.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) =>
    done(null, Object.fromEntries(new URLSearchParams(String(body)))),
  );

  v1.get(
    "/public/payments/online",
    {
      schema: {
        tags,
        summary: "Whether clients can pay online (the agency's payment gateway is set up)",
        response: { 200: z.object({ available: z.boolean(), provider: z.string().nullable() }) },
      },
    },
    async () => ({ available: Boolean(deps.gateway), provider: deps.gateway ? "sslcommerz" : null }),
  );

  v1.post(
    "/public/invoices/pay",
    {
      schema: {
        tags,
        summary: "Start paying an invoice online; returns the payment page to open",
        description: "The quote ID comes from the client's private link; the whole balance is charged.",
        body: z.object({ quote: z.string().length(26), number: z.string().min(1).max(20) }),
        response: { 200: z.object({ url: z.string() }) },
      },
    },
    async (req) => {
      if (!deps.gateway) throw new AppError("not-found", "Online payment isn't set up for this agency");
      const inv = (await invoiceStore(pool()).byQuote(req.body.quote)).find((i) => i.number === req.body.number);
      if (!inv || (inv.status !== "sent" && inv.status !== "partially_paid") || inv.balanceMinor <= 0)
        throw new AppError("not-found", "No unpaid invoice with that number");
      const { rows } = await pool().query<{ tenant_id: string }>("SELECT tenant_id FROM invoices WHERE id = $1", [
        inv.id,
      ]);
      const tranId = ulid();
      await pool().query(
        `INSERT INTO online_payments (id, tenant_id, invoice_id, quote_id, amount_minor, currency)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [tranId, rows[0]!.tenant_id.trim(), inv.id, req.body.quote, inv.balanceMinor, inv.currency],
      );
      const back = `${deps.apiUrl}/v1/public/payments/sslcommerz/return`;
      try {
        const url = await deps.gateway.startCheckout({
          tranId,
          amountMinor: inv.balanceMinor,
          currency: inv.currency,
          productName: `Invoice ${inv.number}`,
          customer: {
            name: inv.clientName,
            email: inv.clientEmail ?? "client@example.com",
            phone: inv.clientPhone ?? "01700000000",
          },
          successUrl: back,
          failUrl: back,
          cancelUrl: back,
          ipnUrl: back,
        });
        return { url };
      } catch (e) {
        await pool().query("UPDATE online_payments SET status = 'failed', finished_at = now() WHERE id = $1", [tranId]);
        req.log.warn({ err: e }, "sslcommerz checkout refused");
        throw new AppError("provider-error", "The payment page couldn't be opened. Please try again in a minute.");
      }
    },
  );

  /** Settles one online payment from a validation ID; safe to run twice (browser return and IPN). */
  async function settle(tranId: string, valId: string | undefined): Promise<{ quoteId: string; paid: boolean } | null> {
    const { rows } = await pool().query<{
      tenant_id: string;
      invoice_id: string;
      quote_id: string;
      amount_minor: string;
      currency: string;
      status: string;
    }>("SELECT * FROM online_payments WHERE id = $1", [tranId]);
    const op = rows[0];
    if (!op) return null;
    const quoteId = op.quote_id.trim();
    if (op.status === "paid") return { quoteId, paid: true };
    if (op.status !== "pending" || !valId || !deps.gateway) return { quoteId, paid: false };
    const v = await deps.gateway.validate(valId);
    const ok =
      v.valid && v.tranId === tranId && v.amountMinor === Number(op.amount_minor) && v.currency === op.currency.trim();
    // Claim the row first, so a second delivery can't record the payment again.
    const claimed = await pool().query(
      `UPDATE online_payments SET status = $2, val_id = $3, finished_at = now() WHERE id = $1 AND status = 'pending'`,
      [tranId, ok ? "paid" : "failed", valId],
    );
    if (!claimed.rowCount) return settle(tranId, undefined);
    if (!ok) return { quoteId, paid: false };
    const r = await invoiceStore(pool()).pay(op.tenant_id.trim(), tranId, op.invoice_id.trim(), {
      amountMinor: Number(op.amount_minor),
      method: "sslcommerz",
      paidOn: new Date().toISOString().slice(0, 10),
      reference: `SSLCommerz ${valId}`,
    });
    if (r !== "ok") {
      // The invoice changed meanwhile (paid by hand, voided): keep the money visible for the agency to refund.
      await pool().query("UPDATE online_payments SET status = 'review' WHERE id = $1", [tranId]);
      return { quoteId, paid: false };
    }
    return { quoteId, paid: true };
  }

  v1.post(
    "/public/payments/sslcommerz/return",
    {
      schema: {
        tags,
        summary: "Where SSLCommerz sends the browser and its IPN after a payment, a failure or a cancel",
        body: z.object({ tran_id: z.string().max(40), val_id: z.string().max(80).optional() }).passthrough(),
      },
    },
    async (req, reply) => {
      const result = await settle(req.body.tran_id, req.body.val_id);
      if (!result) return reply.code(404).send("Unknown payment");
      // The portal remembers which private page the client came from (a short cookie), so the link
      // itself never has to be stored here.
      return reply.redirect(`${deps.portalUrl}/pay/done?payment=${result.paid ? "paid" : "failed"}`, 303);
    },
  );
}
