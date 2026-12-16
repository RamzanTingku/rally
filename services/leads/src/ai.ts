import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, checkPlanLimit, requireAi, type Ai } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { leadStore, type TimelineEntry } from "./db/store.js";
import { normalisePhone } from "./submissions.js";

const member = (req: { rallyContext?: { userId?: string; tenantId?: string } }) => {
  const { userId, tenantId } = req.rallyContext ?? {};
  if (!userId) throw new AppError("unauthenticated", "Sign in first");
  if (!tenantId) throw new AppError("forbidden", "Choose an agency first");
  return { userId, tenantId };
};

const SYSTEM = `You draft the next message an event agency in Bangladesh sends to a client, for a person to check and send on WhatsApp.
- Be warm, short and clear: at most 90 words, no headings, no lists unless asking several questions.
- language "bn" means natural Bangla in Bangla script; "en" means plain English.
- Use only facts in the data. Never state a price, discount, or that a date or venue is available. Never invent names.
- Ask for what is still missing to make a quote: date, guest count, venue or budget, at most three questions.
- "history" is what has happened so far. Only "quote-sent" or "quote-accepted" means they have a quote; otherwise never mention one as sent. If one was sent, offer help with it. If they asked for changes, say the agency is working on them.
- If "goal" is given, the message should do that.
- Always end with the name in "signAs" on its own line.`;

/** Only what the client already knows goes to the AI: never staff notes, mentions, assignments or lost reasons. */
const SHARED_WITH_CLIENT = new Set(["submitted", "quote-sent", "quote-accepted", "changes-requested"]);
const forAi = (e: TimelineEntry) => ({
  what: e.kind === "submitted" ? "the client sent the enquiry" : e.kind,
  on: e.createdAt.slice(0, 10),
  ...(e.kind === "changes-requested" ? { asked: e.data.comment } : {}),
});

/** People write their number or email inside the message too; a reply needs neither. */
export const withoutContacts = (s: string) =>
  s.replace(/\S+@\S+/g, "[email]").replace(/\+?[\d০-৯](?:[\s-]?[\d০-৯]){9,}/g, "[phone]");

const latin = (s: string) => s.replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d))).replace(/,/g, "");
/** By the greater part of the letters: a name may be in the other script. */
const isBangla = (s: string) => (s.match(/[\u0980-\u09FF]/g) ?? []).length > (s.match(/[A-Za-z]/g) ?? []).length;
const AMOUNT =
  /(?:৳|\bBDT|\bTk\.?|\btaka)\s*(\d[\d.]*)|(\d[\d.]*)\s*(?:lakh\s*)?(?:taka\b|tk\b|BDT\b|টাকা|৳|%\s*(?:off|discount|ছাড়))/gi;

/** Why a drafted message can't be shown, or null. A price nobody gave would be a promise the agency must keep. */
export function replyProblem(reply: string, language: "en" | "bn", given: string): string | null {
  if (!reply.trim()) return "the reply was empty.";
  if ((language === "bn") !== isBangla(reply))
    return `the reply wasn't in ${language === "bn" ? "Bangla" : "English"}.`;
  const known = new Set(latin(given).match(/\d+(?:\.\d+)?/g));
  for (const m of latin(reply).matchAll(AMOUNT))
    if (!known.has((m[1] ?? m[2])!.replace(/\.$/, "")))
      return "the reply stated a price or discount that isn't in the data.";
  if (reply.trim().split(/\s+/).length > 150) return "the reply was too long.";
  return null;
}

/** What the AI is asked for a reply. Shared with the evals (tools/ai-evals.mjs). */
export function replyRequest(tenantId: string, language: "en" | "bn", data: Record<string, unknown>) {
  const given = JSON.stringify(data);
  return {
    tenantId,
    name: "client_reply",
    system: SYSTEM,
    data: { ...data, language },
    schema: z.object({ reply: z.string() }),
    check: (a: { reply: string }) => replyProblem(a.reply, language, given),
  };
}

export function leadAiRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined; ai?: Ai | null }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "leads has no database connection");
    return deps.pool;
  };

  v1.post(
    "/leads",
    {
      schema: {
        tags: ["leads"],
        summary: "Add one enquiry by hand, such as from a phone call or a chat message",
        body: z.object({
          name: z.string().trim().min(1).max(120),
          phone: z.string().trim().min(1).max(20),
          email: z
            .email()
            .max(254)
            .nullish()
            .or(z.literal(""))
            .transform((v) => v || undefined),
          answers: z
            .object({
              eventType: z.string().max(40).optional(),
              eventDate: z.iso.date().optional(),
              guests: z.number().int().min(1).max(100_000).optional(),
              message: z.string().trim().max(4000).optional(),
            })
            .default({}),
        }),
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (req, reply) => {
      const { userId, tenantId } = member(req);
      const b = req.body;
      let phone: string;
      try {
        phone = normalisePhone(b.phone);
      } catch {
        throw new AppError("validation", "Enter a valid mobile number", {
          errors: [{ path: "phone", message: "Enter a valid mobile number" }],
        });
      }
      const store = leadStore(pool());
      await checkPlanLimit(
        pool(),
        tenantId,
        "leadsPerMonth",
        await store.leadsThisMonth(tenantId),
        (max, plan) => `Your ${plan} plan takes ${max} new leads a month. Upgrade to add more.`,
      );
      const id = await store.addLead({
        tenantId,
        actorUserId: userId,
        row: { name: b.name, phone, email: b.email, stage: "new", tags: [], answers: b.answers },
      });
      return reply.code(201).send({ id });
    },
  );

  v1.post(
    "/leads/:id/ai-reply",
    {
      schema: {
        tags: ["ai"],
        summary: "Draft the next message to this client; nothing is sent",
        description:
          "The client's first name, their answers and what they already know about go to the AI provider. Their phone, email and the agency's internal notes never do.",
        params: z.object({ id: z.string().length(26) }),
        body: z.object({
          language: z.enum(["en", "bn"]),
          goal: z.string().trim().max(300).optional(),
          signAs: z.string().trim().min(1).max(120),
          fresh: z.boolean().default(false).describe("Write another one, even when nothing changed"),
        }),
        response: { 200: z.object({ reply: z.string() }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const ai = requireAi(deps.ai);
      const store = leadStore(pool());
      const lead = await store.findLead(tenantId, req.params.id);
      if (!lead) throw new AppError("not-found", "No such enquiry");
      const a = lead.answers as Record<string, unknown>;
      const { reply } = await ai.ask({
        fresh: req.body.fresh,
        ...replyRequest(tenantId, req.body.language, {
          today: new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10),
          signAs: req.body.signAs,
          goal: req.body.goal ?? null,
          client: {
            firstName: lead.name.trim().split(/\s+/)[0],
            eventType: a.eventType ?? null,
            eventDate: a.eventDate ?? null,
            guests: a.guests ?? null,
            message: typeof a.message === "string" ? withoutContacts(a.message.slice(0, 4000)) : null,
          },
          history: (await store.timeline(tenantId, lead.id))
            .filter((e) => SHARED_WITH_CLIENT.has(e.kind))
            .slice(-15)
            .map(forAi),
        }),
      });
      const text = reply.trim().slice(0, 2000);
      if (!text) throw new AppError("provider-error", "The AI's answer couldn't be used. Try again.");
      return { reply: text };
    },
  );
}
