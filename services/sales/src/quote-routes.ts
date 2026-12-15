import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, typedDate } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { LINE_UNITS } from "@rally/shared";
import { member } from "./context.js";
import { checkMarginBeforeSend } from "./margin.js";
import { linkWouldBeDead, QUOTE_STATUSES, quoteStore, type Quote as QuoteRow, type QuoteLine } from "./db/quotes.js";
import type { Mailer } from "./mail.js";
import { validityRuns } from "./validity.js";
import { formatMoney, percentOf } from "@rally/shared";

const Amount = z.number().int().min(0).max(1e13);
const Bp = z.number().int().min(0).max(10_000);
const Day = typedDate();
const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) =>
  text(max)
    .nullish()
    .transform((v) => v || null);

const Line = z.object({
  section: optText(80),
  catalogItemId: z
    .string()
    .length(26)
    .nullish()
    .transform((v) => v ?? null),
  name: text(160).min(1),
  description: optText(2000),
  unit: z.enum(LINE_UNITS),
  /** Thousandths: 1.5 hours is 1500. Per-guest lines follow the guest count instead. */
  qtyMilli: z.number().int().min(0).max(100_000_000),
  unitPriceMinor: Amount,
  unitCostMinor: Amount,
  discountBp: Bp.default(0),
});

const Fields = z.object({
  clientName: text(120).min(1),
  clientPhone: optText(20),
  clientEmail: z
    .email()
    .max(254)
    .nullish()
    .or(z.literal(""))
    .transform((v) => v || null),
  title: text(160).min(1),
  eventDate: Day.nullish()
    .or(z.literal(""))
    .transform((v) => v || null),
  guests: z.number().int().min(0).max(100_000),
  discountBp: Bp,
  vatBp: Bp,
  notes: optText(4000),
  terms: optText(4000),
  validUntil: Day,
});

const Totals = z.object({
  lines: z.array(
    z.object({
      qtyMilli: z.number(),
      grossMinor: z.number(),
      discountMinor: z.number(),
      netMinor: z.number(),
      costMinor: z.number(),
    }),
  ),
  subtotalMinor: z.number(),
  discountMinor: z.number(),
  netMinor: z.number(),
  vatMinor: z.number(),
  totalMinor: z.number(),
  costMinor: z.number(),
  marginMinor: z.number(),
  marginBp: z.number(),
});

/** The admin's view of a quote. Cost and margin are here; the client's booking page will get its own view without them. */
const Quote = Fields.extend({
  clientPhone: z.string().nullable(),
  clientEmail: z.string().nullable(),
  eventDate: z.string().nullable(),
  notes: z.string().nullable(),
  terms: z.string().nullable(),
  id: z.string(),
  number: z.number(),
  leadId: z.string().nullable(),
  currency: z.string(),
  status: z.enum(QUOTE_STATUSES),
  version: z.number(),
  lines: z.array(
    Line.extend({
      section: z.string().nullable(),
      catalogItemId: z.string().nullable(),
      description: z.string().nullable(),
      discountBp: z.number(),
    }),
  ),
  totals: Totals,
  sentAt: z.iso.datetime().nullable(),
  sentVia: z.string().nullable(),
  /** The client's private link, once sent. */
  link: z.string().nullable(),
  firstOpenedAt: z.iso.datetime().nullable(),
  lastOpenedAt: z.iso.datetime().nullable(),
  openCount: z.number(),
  revision: z.number(),
  previousId: z.string().nullable(),
  nextId: z.string().nullable(),
  /** What the client asked to change, on the revision made for it. */
  changeNote: z.string().nullable(),
  changesRequestedAt: z.iso.datetime().nullable(),
  acceptedAt: z.iso.datetime().nullable(),
  acceptedName: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const ListItem = z.object({
  id: z.string(),
  number: z.number(),
  revision: z.number(),
  clientName: z.string(),
  title: z.string(),
  eventDate: z.string().nullable(),
  guests: z.number(),
  currency: z.string(),
  status: z.enum(QUOTE_STATUSES),
  totalMinor: z.number(),
  marginMinor: z.number(),
  validUntil: z.string(),
  updatedAt: z.iso.datetime(),
});

const Id = z.object({ id: z.string().length(26) });

/** What the client sees by link (FR-4.6): prices and totals, never cost or margin. */
const ClientQuote = z.object({
  /** The agency, so the page can show its branding (FR-1.6) */
  tenantId: z.string(),
  number: z.number(),
  title: z.string(),
  clientName: z.string(),
  eventDate: z.string().nullable(),
  guests: z.number(),
  currency: z.string(),
  validUntil: z.string(),
  status: z.enum(QUOTE_STATUSES),
  expired: z.boolean(),
  /** Set once accepted, so the page can show the booking's invoices. */
  quoteId: z.string().nullable(),
  revision: z.number(),
  /** Whether the client can accept or ask for changes now. */
  canRespond: z.boolean(),
  acceptedName: z.string().nullable(),
  acceptedAt: z.iso.datetime().nullable(),
  notes: z.string().nullable(),
  terms: z.string().nullable(),
  lines: z.array(
    z.object({
      section: z.string().nullable(),
      name: z.string(),
      description: z.string().nullable(),
      unit: z.enum(LINE_UNITS),
      qtyMilli: z.number(),
      unitPriceMinor: z.number(),
      /** After the line's own discount; the quote discount is shown once, below. */
      amountMinor: z.number(),
      /** Against the version before (FR-5.2): a new line, or a changed quantity or price. */
      change: z.enum(["new", "changed"]).nullable(),
    }),
  ),
  subtotalMinor: z.number(),
  discountMinor: z.number(),
  vatBp: z.number(),
  vatMinor: z.number(),
  totalMinor: z.number(),
});

export function quoteRoutes(
  app: FastifyInstance,
  deps: { pool?: DbPool | undefined; mailer: Mailer; portalUrl: string },
): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const linkOf = (q: QuoteRow) => (q.shareToken ? `${deps.portalUrl}/q/${q.shareToken}` : null);
  const forAdmin = (q: QuoteRow) => {
    const { shareToken: _token, ...rest } = q;
    return { ...rest, link: linkOf(q) };
  };
  const store = () => {
    if (!deps.pool) throw new AppError("internal", "sales has no database connection");
    return quoteStore(deps.pool);
  };

  v1.get(
    "/quotes",
    {
      schema: {
        tags: ["sales"],
        summary: "The agency's quotes, last changed first",
        querystring: z.object({
          status: z.enum(QUOTE_STATUSES).optional(),
          q: z.string().max(100).optional(),
          /** A client's quotes, matched on the last 10 digits (FR-4.1). */
          phone: z.string().max(20).optional(),
        }),
        response: { 200: z.object({ quotes: z.array(ListItem) }) },
      },
    },
    async (req) => ({ quotes: await store().list(member(req).tenantId, req.query) }),
  );

  v1.post(
    "/quotes",
    {
      schema: {
        tags: ["sales"],
        summary: "Start a draft quote",
        description:
          "Valid for 14 days with 15% VAT unless changed. From an enquiry, pass leadId and the client's details (FR-3.16).",
        body: z.object({
          clientName: text(120).min(1),
          clientPhone: optText(20),
          clientEmail: z
            .email()
            .max(254)
            .nullish()
            .or(z.literal(""))
            .transform((v) => v || null),
          title: text(160).min(1),
          eventDate: Day.nullish()
            .or(z.literal(""))
            .transform((v) => v || null),
          guests: z.number().int().min(0).max(100_000).default(0),
          currency: z
            .string()
            .length(3)
            .transform((c) => c.toUpperCase())
            .default("BDT"),
          leadId: z
            .string()
            .length(26)
            .nullish()
            .transform((v) => v ?? null),
          lines: z.array(Line).max(300).optional(),
        }),
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (req, reply) => {
      const { userId, tenantId } = member(req);
      const id = await store().create(tenantId, userId, { ...req.body, today: new Date().toISOString() });
      return reply.code(201).send({ id });
    },
  );

  v1.get(
    "/quotes/:id",
    {
      schema: {
        tags: ["sales"],
        summary: "A quote with its lines, totals, cost and margin",
        params: Id,
        response: { 200: Quote },
      },
    },
    async (req) => {
      const q = await store().get(member(req).tenantId, req.params.id);
      if (!q) throw new AppError("not-found", "No such quote");
      return forAdmin(q);
    },
  );

  v1.put(
    "/quotes/:id",
    {
      schema: {
        tags: ["sales"],
        summary: "Save a draft quote: its details and every line",
        description: "Send the version you loaded; if someone saved in between, the answer is 409 and nothing changes.",
        params: Id,
        body: Fields.extend({ version: z.number().int().min(1), lines: z.array(Line).max(300) }),
        response: { 200: z.object({ id: z.string(), version: z.number() }) },
      },
    },
    async (req) => {
      const { version, lines, ...fields } = req.body;
      const r = await store().save(member(req).tenantId, req.params.id, version, fields, lines);
      if (r === undefined) throw new AppError("not-found", "No such quote");
      if (r === "conflict")
        throw new AppError("conflict", "Someone else saved this quote. Reload to see their changes.");
      if (r === "locked") throw new AppError("conflict", "Only a draft can be changed");
      return { id: req.params.id, version: r };
    },
  );

  v1.post(
    "/quotes/:id/revise",
    {
      schema: {
        tags: ["sales"],
        summary: "Edit a quote that was already sent",
        description:
          "Closes the sent version and opens the next one as a draft copy. The client's link shows the new version once " +
          "it is sent. Calling it again returns the same draft.",
        params: Id,
        response: { 200: z.object({ id: z.string() }) },
      },
    },
    async (req) => {
      const r = await store().revise(member(req).tenantId, req.params.id);
      if (r === undefined) throw new AppError("not-found", "No such quote");
      if (r === "locked")
        throw new AppError("conflict", "Only a quote that is out with the client can get a new version");
      return r;
    },
  );

  v1.post(
    "/quotes/:id/link/reset",
    {
      schema: {
        tags: ["sales"],
        summary: "Give the client a new private link; the old one stops working",
        description:
          "For a link that was forwarded to the wrong person. Share the new link with the client again (FR-2.8).",
        params: Id,
        response: { 200: z.object({ link: z.string(), quote: Quote }) },
      },
    },
    async (req) => {
      const tenantId = member(req).tenantId;
      if (!(await store().resetLink(tenantId, req.params.id)))
        throw new AppError("not-found", "This quote has no link yet; send it first");
      const q = (await store().get(tenantId, req.params.id))!;
      req.log.info({ quoteId: q.id }, "client link reset");
      return { link: linkOf(q)!, quote: forAdmin(q) };
    },
  );

  v1.post(
    "/quotes/:id/send",
    {
      schema: {
        tags: ["sales"],
        summary: "Send a quote to the client by email, WhatsApp or a link to copy",
        description:
          "Gives the quote a private link that opens without signing in, and marks it sent. By email Rally sends it; " +
          "for WhatsApp the answer has a wa.me link with the message ready. Sending again keeps the same link.",
        params: Id,
        body: z.object({
          via: z.enum(["email", "whatsapp", "link"]),
          /** A personal note above the link. */
          message: text(1000).optional(),
        }),
        response: { 200: z.object({ link: z.string(), whatsappUrl: z.string().nullable(), quote: Quote }) },
      },
    },
    async (req) => {
      const tenantId = member(req).tenantId;
      const { via, message } = req.body;
      const before = await store().get(tenantId, req.params.id);
      if (!before) throw new AppError("not-found", "No such quote");
      if (via === "email" && !before.clientEmail) {
        throw new AppError("validation", "Add the client's email first", {
          errors: [{ path: "clientEmail", message: "Add the client's email first" }],
        });
      }
      if (via === "whatsapp" && !before.clientPhone) {
        throw new AppError("validation", "Add the client's phone number first", {
          errors: [{ path: "clientPhone", message: "Add the client's phone number first" }],
        });
      }
      if (linkWouldBeDead(before.eventDate)) {
        const message = `The event date (${before.eventDate}) is long past, so the client's link wouldn't open. Correct the date first`;
        throw new AppError("validation", message, { errors: [{ path: "eventDate", message }] });
      }
      // FR-4.4: below the agency's minimum margin, only the owner or an approved quote goes out.
      if (before.status === "draft") await checkMarginBeforeSend(deps.pool!, req, before);
      const q = await store().send(tenantId, req.params.id, via);
      if (q === undefined) throw new AppError("not-found", "No such quote");
      if (q === "empty") throw new AppError("validation", "Add at least one line before sending");
      if (q === "locked") throw new AppError("conflict", "This quote was already decided");
      // Remind two days before the last valid day, expire after it (FR-4.8). Sending again re-plans both.
      const jobs = req.server.jobs;
      if (jobs && deps.pool) {
        const runs = validityRuns(q.validUntil, new Date());
        if (runs.remindAt) {
          await jobs.schedule(
            deps.pool,
            "quote-validity",
            `quote-remind-${q.id}`,
            { kind: "remind", quoteId: q.id, tenantId },
            runs.remindAt,
            { tenantId },
          );
        }
        await jobs.schedule(
          deps.pool,
          "quote-validity",
          `quote-expire-${q.id}`,
          { kind: "expire", quoteId: q.id, tenantId },
          runs.expireAt,
          { tenantId },
        );
      }
      const link = linkOf(q)!;
      const total = formatMoney(q.totals.totalMinor, q.currency);
      const body =
        `${message ? `${message}\n\n` : ""}Your quote ${number(q.number)} for ${q.title}: ${total}, valid until ${q.validUntil}.\n` +
        `Open it here: ${link}`;
      if (via === "email") {
        await deps.mailer({ to: q.clientEmail!, subject: `Quote ${number(q.number)}: ${q.title}`, text: body });
      }
      const whatsappUrl =
        via === "whatsapp"
          ? `https://wa.me/${q.clientPhone!.replace(/\D/g, "")}?text=${encodeURIComponent(body)}`
          : null;
      return { link, whatsappUrl, quote: forAdmin(q) };
    },
  );

  v1.get(
    "/public/quotes/:token",
    {
      schema: {
        tags: ["sales"],
        summary: "A quote by its private link, as the client sees it",
        description: "No cost or margin. Each open while the quote is out is counted for the agency (FR-4.5).",
        params: z.object({ token: z.string().min(20).max(64) }),
        response: { 200: ClientQuote },
      },
    },
    async (req) => {
      const q = await store().openByToken(req.params.token);
      if (!q) throw new AppError("not-found", "This link doesn't work. Ask the agency for a new one.");
      return {
        tenantId: q.tenantId.trim(),
        number: q.number,
        title: q.title,
        clientName: q.clientName,
        eventDate: q.eventDate,
        guests: q.guests,
        currency: q.currency,
        validUntil: q.validUntil,
        status: q.status,
        expired: q.expired,
        quoteId: q.status === "accepted" ? q.id : null,
        revision: q.revision,
        canRespond: q.status === "sent" && !q.expired,
        acceptedName: q.acceptedName,
        acceptedAt: q.acceptedAt,
        notes: q.notes,
        terms: q.terms,
        lines: q.lines.map((l, i) => {
          const gross = q.totals.lines[i]!.grossMinor;
          return {
            section: l.section,
            name: l.name,
            description: l.description,
            unit: l.unit,
            qtyMilli: q.totals.lines[i]!.qtyMilli,
            unitPriceMinor: l.unitPriceMinor,
            amountMinor: gross - percentOf(gross, l.discountBp),
            change: changeOf(l, q.previousLines),
          };
        }),
        subtotalMinor: q.totals.lines.reduce(
          (a, l, i) => a + l.grossMinor - percentOf(l.grossMinor, q.lines[i]!.discountBp),
          0,
        ),
        discountMinor:
          q.totals.lines.reduce((a, l, i) => a + l.grossMinor - percentOf(l.grossMinor, q.lines[i]!.discountBp), 0) -
          q.totals.netMinor,
        vatBp: q.vatBp,
        vatMinor: q.totals.vatMinor,
        totalMinor: q.totals.totalMinor,
      };
    },
  );
  const Token = z.object({ token: z.string().min(20).max(64) });

  v1.post(
    "/public/quotes/:token/accept",
    {
      schema: {
        tags: ["sales"],
        summary: "The client accepts the quote by its link",
        description: "Typed name and a tick (FR-4.6). The name, time and IP are kept, and the quote locks.",
        params: Token,
        body: z.object({ name: z.string().trim().min(2).max(120), agree: z.literal(true) }),
        response: { 200: z.object({ ok: z.literal(true) }) },
      },
    },
    async (req) => {
      const r = await store().accept(req.params.token, req.body.name, req.ip ?? null);
      if (r === undefined) throw new AppError("not-found", "This link doesn't work. Ask the agency for a new one.");
      if (r === "expired")
        throw new AppError("conflict", "This quote has passed its date. Ask the agency for an updated one.");
      if (r === "locked") throw new AppError("conflict", "This quote can't be accepted any more.");
      return { ok: true as const };
    },
  );

  v1.post(
    "/public/quotes/:token/changes",
    {
      schema: {
        tags: ["sales"],
        summary: "The client asks for changes to the quote",
        description:
          "Opens the next revision as a draft for the planner, with the client's note (FR-4.6). The link shows it once sent.",
        params: Token,
        body: z.object({ comment: z.string().trim().min(3).max(1000) }),
        response: { 200: z.object({ ok: z.literal(true) }) },
      },
    },
    async (req) => {
      const r = await store().requestChanges(req.params.token, req.body.comment);
      if (r === undefined) throw new AppError("not-found", "This link doesn't work. Ask the agency for a new one.");
      if (r === "locked") throw new AppError("conflict", "This quote can't be changed any more.");
      return { ok: true as const };
    },
  );
}

const number = (n: number) => `Q-${String(n).padStart(4, "0")}`;

/** How a line differs from the version before, matched by name. */
function changeOf(l: QuoteLine, before: QuoteLine[] | null): "new" | "changed" | null {
  if (!before) return null;
  const old = before.find((b) => b.name === l.name);
  if (!old) return "new";
  return old.qtyMilli !== l.qtyMilli || old.unitPriceMinor !== l.unitPriceMinor || old.discountBp !== l.discountBp
    ? "changed"
    : null;
}
