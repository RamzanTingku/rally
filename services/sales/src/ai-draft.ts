import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, rankByWords, requireAi, type Ai, type AiSpeech } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { LINE_UNITS, quoteTotals } from "@rally/shared";
import { catalogStore } from "./db/catalog.js";
import { member } from "./context.js";
import { DEFAULT_VAT_BP } from "./db/quotes.js";

/** What the model may answer. Items are named by the short refs we gave it, never by price or free text. */
const Answer = z.object({
  clientName: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  eventType: z.enum(["wedding", "holud", "corporate", "birthday", "other"]),
  title: z.string(),
  eventDate: z.string().nullable(),
  guests: z.number().nullable(),
  budget: z.number().nullable(),
  lines: z.array(z.object({ ref: z.string(), quantity: z.number(), reason: z.string() })),
  notInCatalogue: z.array(z.string()),
});

const SYSTEM = `You help an event agency in Bangladesh. A client sent the message in "message". It may be in Bangla, English, or Bangla written in English letters.
Fill in what the message says. Use null for anything it doesn't say; never guess a name, phone, date, guest count or budget.
- eventDate is YYYY-MM-DD. Work out dates like "next Friday" from "today". When no year is given, use the next time that date comes.
- budget is in whole taka: "5 lakh" is 500000. Written-down speech may spell lakh as "lock" or "lack": "8 lock taka" is 800000.
- title is a short English name for the event, such as "Wedding reception".
- lines: choose from "catalogue" only what the client asked for, by its ref. quantity is how many; for per_guest items use 1. Choose a package only when they asked for everything in it, or for the package by name; otherwise choose the items. reason is the client's wish it answers, in a few English words.
- notInCatalogue: things they asked for that the catalogue doesn't have, in a few English words each.`;

const Line = z.object({
  section: z.string().nullable(),
  catalogItemId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  unit: z.enum(LINE_UNITS),
  qtyMilli: z.number().int(),
  unitPriceMinor: z.number().int(),
  unitCostMinor: z.number().int(),
  reason: z.string(),
});

/** About 3 MB of sound: far more than the two minutes the web app records. */
const MAX_AUDIO = 4_000_000;
const AUDIO_URL = /^data:(audio\/(?:webm|mp4|ogg))(?:;codecs=[\w.,"-]+)?;base64,([A-Za-z0-9+/]+=*)$/;

const cut = (s: string | null, max: number) => s?.trim().slice(0, max) || null;
const MAX_QTY = 100_000;

const digits = (s: string) => s.replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d))).replace(/\D/g, "");

/** Why a draft can't be used, or null: codes and phone numbers must come from what the AI was given. */
export function draftProblem(
  a: z.infer<typeof Answer>,
  catalogue: readonly { ref: string }[],
  message: string,
): string | null {
  if (a.lines.length && !a.lines.some((l) => catalogue.some((c) => c.ref === l.ref)))
    return "no ref in lines is in the catalogue.";
  if (a.phone && !digits(message).includes(digits(a.phone).replace(/^880/, "")))
    return "phone isn't a number in the message.";
  return null;
}

/** What the AI is asked for a quote. Shared with the evals (tools/ai-evals.mjs). */
export function draftRequest(tenantId: string, today: string, catalogue: { ref: string }[], message: string) {
  return {
    tenantId,
    name: "quote_draft",
    system: SYSTEM,
    data: {
      today,
      weekday: new Date(`${today}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" }),
      catalogue,
      message,
    },
    schema: Answer,
    // Reading the client's phone number and email is the point here.
    keepContacts: true,
    check: (a: z.infer<typeof Answer>) => draftProblem(a, catalogue, message),
  };
}

/**
 * A big catalogue doesn't fit in one question, so the entries that share words with the message go first and the
 * rest fill what room is left. A small one is sent whole, in its own order.
 */
export function bestMatches<T>(all: readonly T[], max: number, message: string, text: (x: T) => string): T[] {
  if (all.length <= max) return [...all];
  const hits = rankByWords(
    all.map((item) => ({ text: text(item), item })),
    message,
  ).map((r) => r.item);
  return [...new Set([...hits, ...all])].slice(0, max);
}

/** FR-16.1: a pasted message becomes a quote to check. Prices come from the catalogue, never from the model. */
export function aiDraftRoutes(
  app: FastifyInstance,
  deps: { pool?: DbPool | undefined; ai?: Ai | null; today?: () => Date },
): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();

  v1.get(
    "/ai",
    {
      schema: {
        tags: ["ai"],
        summary: "Whether AI help is switched on here",
        response: { 200: z.object({ enabled: z.boolean() }) },
      },
    },
    async (req) => {
      member(req);
      return { enabled: Boolean(deps.ai) };
    },
  );

  v1.get(
    "/ai/usage",
    {
      schema: {
        tags: ["ai"],
        summary: "How AI help went today: counts and times, never what was asked",
        response: {
          200: z.object({
            limit: z.number().int(),
            used: z.number().int(),
            helpers: z.array(
              z.object({
                name: z.string(),
                asked: z.number().int(),
                cached: z.number().int(),
                failed: z.number().int(),
                fallback: z.number().int(),
                avgMs: z.number().int(),
                tokens: z.number().int(),
                guarded: z.number().int(),
              }),
            ),
          }),
        },
      },
    },
    async (req) => requireAi(deps.ai).usage(member(req).tenantId),
  );

  v1.post(
    "/quotes/ai-listen",
    {
      bodyLimit: MAX_AUDIO + 10_000,
      schema: {
        tags: ["ai"],
        summary: "Write down a spoken request, to check and then read with ai-draft; nothing is saved",
        description: "The recording goes to the AI provider and isn't kept by Rally.",
        body: z.object({
          audio: z.string().max(MAX_AUDIO).regex(AUDIO_URL, "Send a WebM, MP4 or Ogg recording"),
          language: z.enum(["bn", "en"]),
        }),
        response: { 200: z.object({ text: z.string() }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const ai = requireAi(deps.ai);
      const [, type, data] = AUDIO_URL.exec(req.body.audio)!;
      const text = await ai.transcribe({
        tenantId,
        audio: Buffer.from(data!, "base64"),
        type: type as AiSpeech["type"],
        language: req.body.language,
      });
      return { text: text.slice(0, 4000) };
    },
  );

  v1.post(
    "/quotes/ai-draft",
    {
      schema: {
        tags: ["ai"],
        summary: "Read a client's message and suggest an enquiry and quote lines; nothing is saved",
        description:
          "Works with Bangla, English and a mix. Only the agency's own catalogue items are suggested, at catalogue prices. The message and the catalogue's names go to the AI provider; costs and other clients never do.",
        body: z.object({ message: z.string().trim().min(5).max(4000) }),
        response: {
          200: z.object({
            clientName: z.string().nullable(),
            clientPhone: z.string().nullable(),
            clientEmail: z.string().nullable(),
            eventType: z.string(),
            title: z.string(),
            eventDate: z.string().nullable(),
            guests: z.number().int().nullable(),
            budgetMinor: z.number().int().nullable(),
            lines: z.array(Line),
            notInCatalogue: z.array(z.string()),
            totalMinor: z.number().int(),
          }),
        },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const ai = requireAi(deps.ai);
      if (!deps.pool) throw new AppError("internal", "sales has no database connection");
      const { items, packages } = await catalogStore(deps.pool).list(tenantId);
      const refs = new Map<string, { item?: (typeof items)[number]; pkg?: (typeof packages)[number] }>();
      const catalogue = [
        ...bestMatches(packages, 50, req.body.message, (p) => [p.name, ...p.parts.map((x) => x.name)].join(" ")).map(
          (pkg, i) => {
            refs.set(`p${i + 1}`, { pkg });
            return { ref: `p${i + 1}`, name: pkg.name, package: pkg.parts.map((x) => x.name) };
          },
        ),
        ...bestMatches(items, 200, req.body.message, (i) =>
          [i.name, i.category, i.description].filter(Boolean).join(" "),
        ).map((item, i) => {
          refs.set(`i${i + 1}`, { item });
          return { ref: `i${i + 1}`, name: item.name, category: item.category, unit: item.unit };
        }),
      ];
      const now = (deps.today ?? (() => new Date()))();
      const today = new Date(now.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);
      const a = await ai.ask(draftRequest(tenantId, today, catalogue, req.body.message));

      const byId = new Map(items.map((i) => [i.id, i]));
      const lines: z.infer<typeof Line>[] = [];
      const seen = new Set<string>();
      for (const l of a.lines) {
        const hit = refs.get(l.ref);
        if (!hit || seen.has(l.ref)) continue; // made up, or twice
        seen.add(l.ref);
        const times = Number.isFinite(l.quantity) && l.quantity > 0 ? Math.min(l.quantity, MAX_QTY) : 1;
        const reason = l.reason.slice(0, 200);
        if (hit.item)
          lines.push({
            section: null,
            catalogItemId: hit.item.id,
            name: hit.item.name,
            description: hit.item.description,
            unit: hit.item.unit,
            qtyMilli: hit.item.unit === "per_guest" ? 1000 : Math.round(times * 1000),
            unitPriceMinor: hit.item.priceMinor,
            unitCostMinor: hit.item.costMinor,
            reason,
          });
        for (const p of hit.pkg?.parts ?? [])
          lines.push({
            section: hit.pkg!.name.slice(0, 80),
            catalogItemId: p.itemId,
            name: p.name,
            description: byId.get(p.itemId)?.description ?? null,
            unit: p.unit,
            qtyMilli: p.unit === "per_guest" ? p.qtyMilli : Math.round(Math.min(p.qtyMilli * times, MAX_QTY * 1000)),
            unitPriceMinor: p.priceMinor,
            unitCostMinor: p.costMinor,
            reason,
          });
      }
      const guests = a.guests && a.guests > 0 && a.guests <= 100_000 ? Math.round(a.guests) : null;
      const day = z.iso.date().safeParse(a.eventDate);
      const email = z.email().max(254).safeParse(a.email?.trim());
      return {
        clientName: cut(a.clientName, 120),
        clientPhone: cut(a.phone, 20),
        clientEmail: email.success ? email.data : null,
        eventType: a.eventType,
        title: cut(a.title, 160) ?? "Event",
        eventDate: day.success && day.data >= today ? day.data : null,
        guests,
        budgetMinor: a.budget && a.budget > 0 && a.budget < 1e11 ? Math.round(a.budget * 100) : null,
        lines,
        notInCatalogue: a.notInCatalogue.slice(0, 20).map((s) => s.slice(0, 120)),
        totalMinor: quoteTotals({
          lines: lines.map((l) => ({ ...l, discountBp: 0 })),
          guests: guests ?? 0,
          discountBp: 0,
          vatBp: DEFAULT_VAT_BP,
        }).totalMinor,
      };
    },
  );
}
