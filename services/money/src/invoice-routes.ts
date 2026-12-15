import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, typedDate } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";
import { INVOICE_STATUSES, PAY_METHODS, dhakaToday, invoiceStore } from "./db/invoices.js";
import { formatMoney } from "@rally/shared";
import { overdueRuntime } from "./overdue.js";

const Amount = z.number().int().min(0).max(1e13);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const Line = z.object({
  description: z.string().trim().min(1).max(300),
  qtyMilli: z.number().int().min(1).max(1e9),
  unitPriceMinor: Amount,
  vatBp: z.number().int().min(0).max(10_000),
});
const Fields = z.object({
  clientName: z.string().trim().min(1).max(120),
  clientEmail: optText(254),
  clientPhone: optText(20),
  title: z.string().trim().min(1).max(160),
  dueDate: typedDate(),
  notes: optText(2000),
  lines: z.array(Line).max(100),
});
const Id = z.object({ id: z.string().length(26) });
const Invoice = z.object({
  id: z.string(),
  number: z.string(),
  quoteId: z.string().nullable(),
  eventId: z.string().nullable(),
  clientName: z.string(),
  clientEmail: z.string().nullable(),
  clientPhone: z.string().nullable(),
  title: z.string(),
  currency: z.string(),
  issueDate: z.string(),
  dueDate: z.string(),
  status: z.enum(INVOICE_STATUSES),
  /** Sent or part-paid, and past its due date (Dhaka time). */
  overdue: z.boolean(),
  subtotalMinor: z.number(),
  vatMinor: z.number(),
  totalMinor: z.number(),
  /** Payments minus refunds. */
  paidMinor: z.number(),
  /** Refunded for good, so taken off what is still to pay. */
  creditedMinor: z.number(),
  balanceMinor: z.number(),
  notes: z.string().nullable(),
  sentAt: z.string().nullable(),
  voidedAt: z.string().nullable(),
  voidReason: z.string().nullable(),
  version: z.number(),
  createdAt: z.string(),
});
const Full = Invoice.extend({
  lines: z.array(Line.extend({ amountMinor: z.number(), vatMinor: z.number() })),
  payments: z.array(
    z.object({
      id: z.string(),
      amountMinor: z.number(),
      method: z.string(),
      paidOn: z.string(),
      reference: z.string().nullable(),
      refundedMinor: z.number(),
    }),
  ),
  refunds: z.array(
    z.object({
      id: z.string(),
      paymentId: z.string(),
      amountMinor: z.number(),
      method: z.string(),
      refundedOn: z.string(),
      reason: z.string(),
      reference: z.string().nullable(),
    }),
  ),
});

const ClientInvoice = z.object({
  number: z.string(),
  title: z.string(),
  dueDate: z.string(),
  status: z.enum(INVOICE_STATUSES),
  overdue: z.boolean(),
  currency: z.string(),
  totalMinor: z.number(),
  paidMinor: z.number(),
  balanceMinor: z.number(),
});

/** Client invoices (FR-10.2): numbered per agency per year, VAT per line, part payments, void. */
export function invoiceRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const store = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return invoiceStore(deps.pool);
  };
  const full = async (tenantId: string, id: string) => {
    const inv = await store().get(tenantId, id);
    if (!inv) throw new AppError("not-found", "No such invoice");
    return inv;
  };
  const tags = ["money"];

  v1.get(
    "/invoices",
    {
      schema: {
        tags,
        summary: "The agency's invoices, newest first",
        querystring: z.object({
          status: z.enum([...INVOICE_STATUSES, "overdue"]).optional(),
          quoteId: z.string().length(26).optional(),
          /** An event's invoices; with quoteId, those of either (FR-11.5) */
          eventId: z.string().length(26).optional(),
          /** A client's invoices, matched on the last 10 digits (FR-4.1). */
          phone: z.string().max(20).optional(),
        }),
        response: { 200: z.object({ invoices: z.array(Invoice) }) },
      },
    },
    async (req) => ({ invoices: await store().list(member(req).tenantId, req.query) }),
  );

  v1.get(
    "/public/invoices",
    {
      schema: {
        tags,
        summary: "An accepted quote's issued invoices, for the client's page (FR-5.3)",
        description:
          "Only invoices that were sent; drafts and voids stay with the agency. The quote ID comes from the client's private link.",
        querystring: z.object({ quote: z.string().length(26) }),
        response: { 200: z.object({ invoices: z.array(ClientInvoice) }) },
      },
    },
    async (req) => {
      const rows = await store().byQuote(req.query.quote);
      return {
        invoices: rows
          .filter((i) => i.status !== "draft" && i.status !== "void")
          .map(({ number, title, dueDate, status, overdue, currency, totalMinor, paidMinor, balanceMinor }) => ({
            number,
            title,
            dueDate,
            status,
            overdue,
            currency,
            totalMinor,
            paidMinor,
            balanceMinor,
          })),
      };
    },
  );

  v1.post(
    "/invoices",
    {
      schema: {
        tags,
        summary: "Make a draft invoice",
        description:
          "With an event, approved expenses marked rebillable that aren't on an invoice yet are added as lines (FR-11.5).",
        body: Fields.extend({
          currency: z.enum(["BDT", "USD"]).default("BDT"),
          eventId: z.string().length(26).nullish(),
        }),
        response: { 201: Full },
      },
    },
    async (req, reply) => {
      const { tenantId, userId } = member(req);
      const id = await store().create(tenantId, userId, req.body);
      return reply.code(201).send(await full(tenantId, id));
    },
  );

  v1.get(
    "/invoices/:id",
    { schema: { tags, summary: "One invoice with its lines and payments", params: Id, response: { 200: Full } } },
    async (req) => full(member(req).tenantId, req.params.id),
  );

  v1.put(
    "/invoices/:id",
    {
      schema: {
        tags,
        summary: "Save a draft invoice",
        params: Id,
        body: Fields.extend({ version: z.number().int() }),
        response: { 200: Full },
      },
    },
    async (req) => {
      const tenantId = member(req).tenantId;
      const { version, lines, ...f } = req.body;
      const r = await store().save(tenantId, req.params.id, version, f, lines);
      if (r === undefined) throw new AppError("not-found", "No such invoice");
      if (r === "conflict")
        throw new AppError("conflict", "Someone else saved this invoice. Reload to see their changes.");
      if (r === "locked") throw new AppError("conflict", "Only drafts can be changed");
      return full(tenantId, req.params.id);
    },
  );

  v1.post(
    "/invoices/:id/send",
    { schema: { tags, summary: "Issue the invoice to the client", params: Id, response: { 200: Full } } },
    async (req) => {
      const tenantId = member(req).tenantId;
      const r = await store().send(tenantId, req.params.id);
      if (r === undefined) throw new AppError("not-found", "No such invoice");
      if (r === "empty") throw new AppError("validation", "Add at least one line with an amount");
      if (r === "locked") throw new AppError("conflict", "A void invoice can't be sent");
      const inv = await full(tenantId, req.params.id);
      // A newly issued invoice goes to the client by email, when we have one (FR-10.2).
      if (r === "issued" && inv.clientEmail && overdueRuntime.mailer) {
        await overdueRuntime.mailer({
          to: inv.clientEmail,
          subject: `Invoice ${inv.number}: ${inv.title}`,
          text:
            `${inv.lines.map((l) => `${l.description}: ${formatMoney(l.amountMinor + l.vatMinor, inv.currency)}`).join("\n")}\n` +
            `Total: ${formatMoney(inv.totalMinor, inv.currency)}, due ${inv.dueDate}.\n` +
            "Pay by bKash, Nagad, bank transfer or cash as your planner told you, then send them the transaction ID.",
        });
      }
      return inv;
    },
  );

  v1.post(
    "/invoices/:id/payments",
    {
      schema: {
        tags,
        summary: "Record money received: cash, bank transfer, bKash or Nagad",
        params: Id,
        body: z.object({
          amountMinor: z.number().int().min(1).max(1e13),
          method: z.enum(PAY_METHODS),
          paidOn: typedDate(),
          reference: optText(120),
        }),
        response: { 200: Full },
      },
    },
    async (req) => {
      const { tenantId, userId } = member(req);
      const r = await store().pay(tenantId, userId, req.params.id, req.body);
      if (r === undefined) throw new AppError("not-found", "No such invoice");
      if (r === "locked") throw new AppError("conflict", "Only a sent invoice can be paid");
      if (r === "too-much") {
        throw new AppError("validation", "That's more than the balance", {
          errors: [{ path: "amountMinor", message: "More than the balance" }],
        });
      }
      return full(tenantId, req.params.id);
    },
  );

  v1.post(
    "/invoices/:id/refunds",
    {
      schema: {
        tags,
        summary: "Record money given back from a payment, all or part of it (FR-10.7)",
        description:
          "Rally records the refund; the agency sends the money itself, in SSLCommerz's panel for an online payment. " +
          "With owedAgain false, the amount comes off the invoice, which is void once nothing of it is left.",
        params: Id,
        body: z.object({
          paymentId: z.string().length(26),
          amountMinor: z.number().int().min(1).max(1e13),
          method: z.enum(PAY_METHODS),
          refundedOn: typedDate(),
          reason: z.string().trim().min(3).max(200),
          reference: optText(120),
          owedAgain: z.boolean().default(false),
        }),
        response: { 200: Full },
      },
    },
    async (req) => {
      const { tenantId, userId } = member(req);
      const bad = (path: string, message: string) =>
        new AppError("validation", message, { errors: [{ path, message }] });
      if (req.body.refundedOn > dhakaToday()) throw bad("refundedOn", "The refund date can't be in the future");
      const r = await store().refund(tenantId, userId, req.params.id, req.body);
      if (r === undefined) throw new AppError("not-found", "No such invoice");
      if (r === "no-payment") throw new AppError("not-found", "No such payment on this invoice");
      if (r === "too-much") throw bad("amountMinor", "That's more than is left of this payment");
      if (r === "too-early") throw bad("refundedOn", "The refund can't be before the payment");
      const inv = await full(tenantId, req.params.id);
      if (inv.clientEmail && overdueRuntime.mailer) {
        const money = (m: number) => formatMoney(m, inv.currency);
        // The refund is saved either way; an email that fails is logged.
        await overdueRuntime
          .mailer({
            to: inv.clientEmail,
            subject: `Refund for invoice ${inv.number}: ${money(req.body.amountMinor)}`,
            text:
              `${inv.title}\nRefunded: ${money(req.body.amountMinor)} on ${req.body.refundedOn}.\n` +
              `Reason: ${req.body.reason}\n` +
              (req.body.reference ? `Reference: ${req.body.reference}\n` : "") +
              (inv.balanceMinor > 0 ? `Still to pay on this invoice: ${money(inv.balanceMinor)}.\n` : "") +
              "If the money doesn't reach you in a few days, please ask your planner.",
          })
          .catch((err: unknown) => req.log.error({ err, invoiceId: inv.id }, "could not email a refund"));
      }
      return inv;
    },
  );

  v1.post(
    "/invoices/:id/void",
    {
      schema: {
        tags,
        summary: "Void an invoice; it keeps its number and can't be paid",
        params: Id,
        body: z.object({ reason: z.string().trim().min(3).max(200) }),
        response: { 200: Full },
      },
    },
    async (req) => {
      const tenantId = member(req).tenantId;
      const r = await store().void(tenantId, req.params.id, req.body.reason);
      if (r === undefined) throw new AppError("not-found", "No such invoice");
      if (r === "locked") throw new AppError("conflict", "Only unpaid invoices can be voided");
      return full(tenantId, req.params.id);
    },
  );
}
