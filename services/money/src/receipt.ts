import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireAi, type Ai } from "@rally/service-kit";
import { member } from "./context.js";
import { PAY_METHODS } from "./db/invoices.js";

const Answer = z.object({
  isReceipt: z.boolean(),
  paidTo: z.string().nullable(),
  description: z.string().nullable(),
  total: z.number().nullable(),
  currency: z.string().nullable(),
  date: z.string().nullable(),
  method: z.enum(["cash", "bank", "bkash", "nagad", "unknown"]),
});

const SYSTEM = `Read the photo of a receipt or bill from Bangladesh. It may be in Bangla or English, printed or handwritten.
- isReceipt is false when the picture isn't a receipt, bill or payment slip.
- paidTo is the shop or vendor's name as written. description says what was bought in a few English words.
- total is the final amount paid, after discount and VAT, as a plain number. Bangla digits ০১২৩৪৫৬৭৮৯ are 0123456789.
- currency is a code such as BDT. date is YYYY-MM-DD; in Bangladesh 05/12/2026 means 5 December.
- method is how it was paid, or "unknown".
- Use null for anything you can't read. Never guess an amount or a date.`;

/** About 3 MB of picture; the web app shrinks photos before sending them. */
const MAX_IMAGE = 4_000_000;

/** FR-16.3: a photo of a receipt fills in the expense form. Nothing is saved, and the photo isn't kept. */
export function receiptRoutes(app: FastifyInstance, deps: { ai?: Ai | null; now?: () => Date }): void {
  app.withTypeProvider<ZodTypeProvider>().post(
    "/expenses/read-receipt",
    {
      bodyLimit: MAX_IMAGE + 10_000,
      schema: {
        tags: ["ai"],
        summary: "Read a photo of a receipt and suggest the expense; nothing is saved",
        body: z.object({
          image: z
            .string()
            .max(MAX_IMAGE)
            .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/, "Send a JPEG, PNG or WebP picture"),
        }),
        response: {
          200: z.object({
            found: z.boolean(),
            paidTo: z.string().nullable(),
            description: z.string().nullable(),
            amountMinor: z.number().int().nullable(),
            currency: z.string().nullable(),
            paidOn: z.string().nullable(),
            method: z.enum(PAY_METHODS).nullable(),
          }),
        },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const a = await requireAi(deps.ai).ask({
        tenantId,
        name: "receipt",
        system: SYSTEM,
        data: { task: "Read this receipt." },
        image: req.body.image,
        schema: Answer,
      });
      const nothing = {
        paidTo: null,
        description: null,
        amountMinor: null,
        currency: null,
        paidOn: null,
        method: null,
      };
      if (!a.isReceipt) return { found: false, ...nothing };
      const now = (deps.now ?? (() => new Date()))();
      const today = new Date(now.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);
      const day = z.iso.date().safeParse(a.date);
      return {
        found: true,
        paidTo: a.paidTo?.trim().slice(0, 160) || null,
        description: a.description?.trim().slice(0, 200) || null,
        amountMinor: a.total && a.total > 0 && a.total < 1e11 ? Math.round(a.total * 100) : null,
        currency: /^[A-Za-z]{3}$/.test(a.currency ?? "") ? a.currency!.toUpperCase() : null,
        // A date in the future was misread.
        paidOn: day.success && day.data <= today ? day.data : null,
        method: a.method === "unknown" ? null : a.method,
      };
    },
  );
}
