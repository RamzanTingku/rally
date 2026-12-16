import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, requireAi, type Ai } from "@rally/service-kit";
import type { AskPlan } from "@rally/shared";

/** The values each kind of record can have; a plan that mixes them up would quietly find nothing. */
const STATUSES: Record<AskPlan["about"], readonly string[]> = {
  events: ["planning", "confirmed", "live", "completed", "closed", "cancelled"],
  quotes: ["draft", "sent", "accepted", "declined", "expired", "revised"],
  enquiries: ["new", "contacted", "qualified", "quoted", "won", "lost"],
  money: [],
  due: [],
};
const TYPES: Record<AskPlan["about"], readonly string[]> = {
  events: ["wedding", "corporate", "conference", "tour", "other"],
  quotes: [],
  enquiries: ["wedding", "holud", "corporate", "birthday", "other"],
  money: [],
  due: [],
};

const Plan = z.object({
  understood: z.boolean(),
  title: z.string(),
  about: z.enum(["events", "quotes", "enquiries", "money", "due"]),
  from: z.string().nullable(),
  to: z.string().nullable(),
  status: z.string().nullable(),
  type: z.string().nullable(),
  name: z.string().nullable(),
  direction: z.enum(["in", "out"]).nullable(),
  lossOnly: z.boolean(),
  measure: z.enum(["count", "value", "cost", "profit"]),
  groupBy: z.enum(["none", "month", "type", "status", "channel", "name"]),
  order: z.enum(["highest", "lowest", "newest"]),
  limit: z.number(),
});

const list = (m: Record<string, readonly string[]>) =>
  Object.entries(m)
    .filter(([, v]) => v.length)
    .map(([k, v]) => `${k}: ${v.join(", ")}`)
    .join(". ");

const SYSTEM = `Turn a question from the owner of an event agency in Bangladesh into a report plan. The question may be in Bangla, English or a mix. You don't have the records and must not answer the question yourself.
- understood: false when the question isn't about this agency's events, quotes, enquiries or payments, or asks to change something. Then fill the rest with anything valid.
- title: a short heading for the report, in the same language as the question. Never put a number or an answer in it.
- about: "events" for bookings, profit and losses; "quotes" for prices offered; "enquiries" for people who asked; "money" for payments already made, in and out; "due" for what clients still owe on invoices. What the agency owes to vendors or staff isn't covered: understood is false.
- from, to: YYYY-MM-DD, both included, worked out from "today"; null when no period is meant. For "due" they are when the invoice falls due, so use them only when the question asks about that; "overdue" means to is yesterday. The week starts on Sunday.
- status: ${list(STATUSES)}. Otherwise null.
- type: ${list(TYPES)}. Otherwise null.
- name: a client's or vendor's name in the question, else null. direction: "in" for money received, "out" for money paid, else null.
- lossOnly: true only for events that lost money.
- measure: count for "how many"; value for sales, revenue, amounts and what is due; cost for spending on events; profit for profit and loss.
- groupBy: month for trends, type, status, channel (where enquiries came from) or name (per client or vendor) for comparisons, else none.
- order: highest for best or most, lowest for worst or least, else newest. limit: how many they asked for, else 20.`;

/** Why a plan can't make a report, or null. A plan that mixes kinds of record would quietly find nothing. */
export function planProblem(p: z.infer<typeof Plan>): string | null {
  if (!p.understood) return null;
  if (p.status && !STATUSES[p.about].includes(p.status)) return `status "${p.status}" doesn't go with ${p.about}.`;
  if (p.type && !TYPES[p.about].includes(p.type)) return `type "${p.type}" doesn't go with ${p.about}.`;
  if (p.about !== "events" && (p.lossOnly || p.measure === "cost" || p.measure === "profit"))
    return "only events have a cost, a profit or a loss.";
  return null;
}

/** What the AI is asked for a report. Shared with the evals (tools/ai-evals.mjs). */
export const planRequest = (tenantId: string, today: string, question: string) => ({
  tenantId,
  name: "report_plan",
  system: SYSTEM,
  data: { today, question },
  schema: Plan,
  check: planProblem,
});

/** FR-16.4: understand a question. The answer is worked out from the person's own reports, not by the AI. */
export function askRoutes(app: FastifyInstance, deps: { ai?: Ai | null; now?: () => Date }): void {
  app.withTypeProvider<ZodTypeProvider>().post(
    "/reports/ask",
    {
      schema: {
        tags: ["ai"],
        summary: "Turn a question into a report plan",
        description:
          "Only the question and today's date go to the AI provider. No records do, and the figures are never the AI's.",
        body: z.object({ question: z.string().trim().min(3).max(500) }),
        response: { 200: Plan },
      },
    },
    async (req) => {
      const { tenantId, userId } = req.rallyContext ?? {};
      if (!userId) throw new AppError("unauthenticated", "Sign in first");
      if (!tenantId) throw new AppError("forbidden", "Choose an agency first");
      const now = (deps.now ?? (() => new Date()))();
      const today = new Date(now.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);
      const plan = await requireAi(deps.ai).ask(planRequest(tenantId, today, req.body.question));
      const day = (s: string | null) => (z.iso.date().safeParse(s).success ? s : null);
      return {
        ...plan,
        // Nothing on an unpaid invoice has gone in or out yet.
        direction: plan.about === "due" ? null : plan.direction,
        understood: plan.understood && !planProblem(plan),
        title: plan.title.slice(0, 120),
        from: day(plan.from),
        to: day(plan.to),
      };
    },
  );
}
