import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { LINE_UNITS } from "@rally/shared";
import { member } from "./context.js";
import { QUOTE_STATUSES, quoteStore } from "./db/quotes.js";

const Amount = z.number().int().min(0).max(1e13);
const Bp = z.number().int().min(0).max(10_000);
const Day = z.iso.date();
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
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const ListItem = z.object({
  id: z.string(),
  number: z.number(),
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

export function quoteRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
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
        querystring: z.object({ status: z.enum(QUOTE_STATUSES).optional(), q: z.string().max(100).optional() }),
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
      return q;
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
}
