import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, checkPlanLimit } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";
import { EVENT_STATUSES, EVENT_TYPES, MOVES, eventStore } from "./db/events.js";

const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const Input = z.object({
  name: z.string().trim().min(1).max(160),
  type: z.enum(EVENT_TYPES),
  startDate: z.iso
    .date()
    .nullish()
    .transform((v) => v ?? null),
  endDate: z.iso
    .date()
    .nullish()
    .transform((v) => v ?? null),
  venue: opt(200),
  clientName: z.string().trim().min(1).max(120),
  clientPhone: opt(20),
  clientEmail: opt(254),
  guests: z.number().int().min(0).max(100_000).default(0),
  notes: opt(4000),
  budgetMinor: z.number().int().min(0).max(1e13).optional(),
});
const BudgetAlert = z.object({
  threshold: z.number().int(),
  spentMinor: z.number(),
  budgetMinor: z.number(),
  at: z.iso.datetime(),
});
const Event = z.object({
  id: z.string(),
  quoteId: z.string().nullable(),
  leadId: z.string().nullable(),
  name: z.string(),
  type: z.enum(EVENT_TYPES),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  venue: z.string().nullable(),
  clientName: z.string(),
  clientPhone: z.string().nullable(),
  clientEmail: z.string().nullable(),
  guests: z.number(),
  status: z.enum(EVENT_STATUSES),
  /** Where it can be moved by hand from here. */
  nextStatuses: z.array(z.enum(EVENT_STATUSES)),
  currency: z.string(),
  revenueMinor: z.number(),
  /** The VAT inside revenueMinor. */
  vatMinor: z.number(),
  budgetMinor: z.number(),
  notes: z.string().nullable(),
  version: z.number(),
  /** Warnings at 80% and 100% of the budget, oldest first (one event only). */
  budgetAlerts: z.array(BudgetAlert).optional(),
});
const Id = z.object({ id: z.string().length(26) });

/** FR-6.1: events, their details and status. */
export function eventRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const store = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return eventStore(deps.pool);
  };
  const one = async (tenantId: string, id: string) => {
    const e = await store().get(tenantId, id);
    if (!e) throw new AppError("not-found", "No such event");
    const { rows } = await deps.pool!.query<{
      threshold: number;
      spent_minor: string;
      budget_minor: string;
      created_at: Date;
    }>(
      "SELECT threshold, spent_minor, budget_minor, created_at FROM budget_alerts WHERE tenant_id = $1 AND event_id = $2 ORDER BY threshold",
      [tenantId, id],
    );
    const budgetAlerts = rows.map((r) => ({
      threshold: r.threshold,
      spentMinor: Number(r.spent_minor),
      budgetMinor: Number(r.budget_minor),
      at: r.created_at.toISOString(),
    }));
    return { ...e, nextStatuses: MOVES[e.status], budgetAlerts };
  };
  const tags = ["events"];

  v1.get(
    "/events",
    {
      schema: {
        tags,
        summary: "The agency's events, soonest first",
        querystring: z.object({ status: z.enum(EVENT_STATUSES).optional(), phone: z.string().max(20).optional() }),
        response: { 200: z.object({ events: z.array(Event) }) },
      },
    },
    async (req) => ({
      events: (await store().list(member(req).tenantId, req.query.status, req.query.phone)).map((e) => ({
        ...e,
        nextStatuses: MOVES[e.status],
      })),
    }),
  );

  v1.post(
    "/events",
    {
      schema: {
        tags,
        summary: "Add an event by hand",
        body: Input.extend({ currency: z.enum(["BDT", "USD"]).default("BDT") }),
        response: { 201: Event },
      },
    },
    async (req, reply) => {
      const tenantId = member(req).tenantId;
      // The plan's active-events limit (FR-1.2). Events made from an accepted quote are never refused.
      await checkPlanLimit(
        deps.pool!,
        tenantId,
        "activeEvents",
        await store().activeCount(tenantId),
        (max, plan) =>
          `Your ${plan} plan runs ${max} events at a time. Complete or close one, or upgrade, to add another.`,
      );
      const id = (await store().create(tenantId, req.body))!;
      return reply.code(201).send(await one(tenantId, id));
    },
  );

  v1.get(
    "/events/budget-alerts",
    {
      schema: {
        tags,
        summary: "Events whose spending reached 80% or 100% of their budget lately, newest first (FR-11.3)",
        querystring: z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }),
        response: {
          200: z.object({
            alerts: z.array(BudgetAlert.extend({ eventId: z.string(), eventName: z.string(), currency: z.string() })),
          }),
        },
      },
    },
    async (req) => {
      const { rows } = await deps.pool!.query<{
        event_id: string;
        name: string;
        currency: string;
        threshold: number;
        spent_minor: string;
        budget_minor: string;
        created_at: Date;
      }>(
        `SELECT DISTINCT ON (a.event_id) a.event_id, e.name, e.currency, a.threshold, a.spent_minor, a.budget_minor, a.created_at
         FROM budget_alerts a JOIN events e ON e.tenant_id = a.tenant_id AND e.id = a.event_id
         WHERE a.tenant_id = $1 AND a.created_at > now() - make_interval(days => $2)
           AND e.status NOT IN ('closed', 'cancelled')
         ORDER BY a.event_id, a.threshold DESC`,
        [member(req).tenantId, req.query.days],
      );
      return {
        alerts: rows
          .map((r) => ({
            eventId: r.event_id,
            eventName: r.name,
            currency: r.currency.trim(),
            threshold: r.threshold,
            spentMinor: Number(r.spent_minor),
            budgetMinor: Number(r.budget_minor),
            at: r.created_at.toISOString(),
          }))
          .sort((a, b) => b.at.localeCompare(a.at)),
      };
    },
  );

  v1.get("/events/:id", { schema: { tags, summary: "One event", params: Id, response: { 200: Event } } }, async (req) =>
    one(member(req).tenantId, req.params.id),
  );

  v1.put(
    "/events/:id",
    {
      schema: {
        tags,
        summary: "Save an event's details",
        params: Id,
        body: Input.extend({ version: z.number().int() }),
        response: { 200: Event },
      },
    },
    async (req) => {
      const tenantId = member(req).tenantId;
      const { version, ...e } = req.body;
      const r = await store().save(tenantId, req.params.id, version, e);
      if (!r) throw new AppError("not-found", "No such event");
      if (r === "conflict")
        throw new AppError("conflict", "Someone else saved this event. Reload to see their changes.");
      return one(tenantId, req.params.id);
    },
  );

  v1.post(
    "/events/:id/status",
    {
      schema: {
        tags,
        summary: "Move the event on: Live, Completed, Closed (only from Completed) or Cancelled",
        description: "Confirmed comes on its own when the deposit is paid (BRL-04), or by hand from Planning.",
        params: Id,
        body: z.object({ status: z.enum(EVENT_STATUSES) }),
        response: { 200: Event },
      },
    },
    async (req) => {
      const tenantId = member(req).tenantId;
      const r = await store().move(tenantId, req.params.id, req.body.status);
      if (!r) throw new AppError("not-found", "No such event");
      if (r === "not-allowed") throw new AppError("conflict", "The event can't move to that status from here");
      return one(tenantId, req.params.id);
    },
  );
}
