import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { LINE_UNITS, percentOf } from "@rally/shared";
import { catalogStore } from "./db/catalog.js";
import { member } from "./context.js";

const Amount = z.number().int().min(0).max(1e13);
const Currency = z
  .string()
  .length(3)
  .transform((c) => c.toUpperCase());
const text = (max: number) => z.string().trim().max(max);

/** Give either a sell price or a markup on the cost (FR-4.2). */
const ItemBody = z
  .object({
    name: text(120).min(1),
    description: text(2000).nullish(),
    category: text(60).nullish(),
    unit: z.enum(LINE_UNITS),
    currency: Currency.default("BDT"),
    costMinor: Amount,
    priceMinor: Amount.optional(),
    /** Markup on cost in basis points: 2500 = 25%. Used when priceMinor is left out. */
    markupBp: z.number().int().min(0).max(1_000_000).optional(),
    vendorName: text(120).nullish(),
  })
  .refine((b) => b.priceMinor !== undefined || b.markupBp !== undefined, {
    path: ["priceMinor"],
    message: "Enter a sell price or a markup",
  });

const PackageBody = z.object({
  name: text(120).min(1),
  description: text(2000).nullish(),
  category: text(60).nullish(),
  currency: Currency.default("BDT"),
  parts: z
    .array(z.object({ itemId: z.string().length(26), qtyMilli: z.number().int().min(1).max(100_000_000) }))
    .min(1)
    .max(100)
    .refine((ps) => new Set(ps.map((p) => p.itemId)).size === ps.length, "Each item can be in a package once"),
});

const Item = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  category: z.string().nullable(),
  unit: z.enum(LINE_UNITS),
  currency: z.string(),
  priceMinor: z.number(),
  costMinor: z.number(),
  vendorName: z.string().nullable(),
  archived: z.boolean(),
  updatedAt: z.iso.datetime(),
});
const Package = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  category: z.string().nullable(),
  currency: z.string(),
  parts: z.array(
    z.object({
      itemId: z.string(),
      name: z.string(),
      unit: z.enum(LINE_UNITS),
      qtyMilli: z.number(),
      priceMinor: z.number(),
      costMinor: z.number(),
    }),
  ),
  fixedPriceMinor: z.number(),
  fixedCostMinor: z.number(),
  perGuestPriceMinor: z.number(),
  perGuestCostMinor: z.number(),
  archived: z.boolean(),
  updatedAt: z.iso.datetime(),
});
const Id = z.object({ id: z.string().length(26) });
const Created = z.object({ id: z.string() });

const priceOf = (b: z.infer<typeof ItemBody>) => b.priceMinor ?? b.costMinor + percentOf(b.costMinor, b.markupBp ?? 0);
const toInput = (b: z.infer<typeof ItemBody>) => ({ ...b, priceMinor: priceOf(b) });

export function catalogRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const store = () => {
    if (!deps.pool) throw new AppError("internal", "sales has no database connection");
    return catalogStore(deps.pool);
  };
  const fieldErrors = (errors: { path: string; message: string }[]) =>
    new AppError("validation", "Check the package's items", { errors });

  v1.get(
    "/catalog",
    {
      schema: {
        tags: ["sales"],
        summary: "The agency's catalogue: items and packages",
        querystring: z.object({
          q: z.string().max(100).optional(),
          archived: z
            .enum(["true", "false"])
            .optional()
            .transform((v) => v === "true"),
        }),
        response: { 200: z.object({ items: z.array(Item), packages: z.array(Package) }) },
      },
    },
    async (req) => store().list(member(req).tenantId, req.query),
  );

  v1.post(
    "/catalog/items",
    {
      schema: {
        tags: ["sales"],
        summary: "Add an item to the catalogue",
        body: ItemBody,
        response: { 201: Created },
      },
    },
    async (req, reply) => {
      const id = await store().createItem(member(req).tenantId, toInput(req.body));
      return reply.code(201).send({ id });
    },
  );

  v1.put(
    "/catalog/items/:id",
    {
      schema: {
        tags: ["sales"],
        summary: "Change an item",
        description: "Quotes already sent keep the price they were sent with.",
        params: Id,
        body: ItemBody,
        response: { 200: Created },
      },
    },
    async (req) => {
      if (!(await store().updateItem(member(req).tenantId, req.params.id, toInput(req.body)))) {
        throw new AppError("not-found", "No such item");
      }
      return { id: req.params.id };
    },
  );

  v1.post(
    "/catalog/packages",
    {
      schema: {
        tags: ["sales"],
        summary: "Make a package from catalogue items",
        body: PackageBody,
        response: { 201: Created },
      },
    },
    async (req, reply) => {
      const r = await store().createPackage(member(req).tenantId, req.body);
      if ("errors" in r) throw fieldErrors(r.errors);
      return reply.code(201).send(r);
    },
  );

  v1.put(
    "/catalog/packages/:id",
    {
      schema: {
        tags: ["sales"],
        summary: "Change a package",
        params: Id,
        body: PackageBody,
        response: { 200: Created },
      },
    },
    async (req) => {
      const r = await store().updatePackage(member(req).tenantId, req.params.id, req.body);
      if (!r) throw new AppError("not-found", "No such package");
      if ("errors" in r) throw fieldErrors(r.errors);
      return r;
    },
  );

  v1.put(
    "/catalog/:id/archived",
    {
      schema: {
        tags: ["sales"],
        summary: "Archive or restore an item or package",
        description: "Archived entries leave the pickers but stay on quotes that used them.",
        params: Id,
        body: z.object({ archived: z.boolean() }),
        response: { 200: z.object({ id: z.string(), archived: z.boolean() }) },
      },
    },
    async (req) => {
      if (!(await store().setArchived(member(req).tenantId, req.params.id, req.body.archived))) {
        throw new AppError("not-found", "No such item");
      }
      return { id: req.params.id, archived: req.body.archived };
    },
  );
}
