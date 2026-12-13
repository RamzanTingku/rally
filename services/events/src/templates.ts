import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";
import { applyTemplate } from "./db/templates.js";

/** [day, title, start, end, place]: day 0 is the event's start date */
type S = [number, string, string, string, string];
/** [day, title, days before (−) or after that day] */
type T = [number, string, number];
interface Template {
  id: string;
  name: string;
  days: string[];
  sessions: S[];
  tasks: T[];
}

/**
 * Built-in event templates (FR-6.2). Tasks count from their own day, so each lands relative to that date. A new
 * event already has its type's checklist (tasks.ts), so these are only the day-by-day extras.
 */
export const TEMPLATES: Template[] = [
  {
    id: "wedding",
    name: "Wedding: holud, biye and bou-bhat",
    days: ["Gaye holud", "Biye", "Bou-bhat"],
    sessions: [
      [0, "Guests arrive", "16:00", "17:00", "Gate"],
      [0, "Holud ceremony", "17:00", "19:00", "Holud stage"],
      [0, "Dinner", "19:30", "21:30", "Dining hall"],
      [0, "Music and dance", "21:30", "23:00", "Holud stage"],
      [1, "Groom's party arrives", "18:00", "18:30", "Gate"],
      [1, "Wedding (akd)", "18:30", "19:30", "Stage"],
      [1, "Dinner", "19:30", "21:30", "Dining hall"],
      [1, "Family photos", "21:30", "22:30", "Stage"],
      [2, "Guests arrive", "18:00", "19:00", "Gate"],
      [2, "Couple's entry", "19:00", "19:15", "Stage"],
      [2, "Dinner", "19:30", "21:30", "Dining hall"],
    ],
    tasks: [
      [0, "Send invitation cards", -45],
      [0, "Book the holud stage and music", -30],
      [0, "Order holud flowers and turmeric", -7],
      [1, "Confirm the kazi for the akd", -14],
      [1, "Final guest count for the biye dinner", -3],
      [2, "Confirm the bou-bhat hall and menu", -14],
      [2, "Check the reception stage décor", -1],
    ],
  },
  {
    id: "corporate",
    name: "Corporate event: one day",
    days: ["Event day"],
    sessions: [
      [0, "Registration", "09:00", "09:30", "Lobby"],
      [0, "Opening", "09:30", "10:00", "Main hall"],
      [0, "Morning session", "10:00", "12:30", "Main hall"],
      [0, "Lunch", "12:30", "13:30", "Dining hall"],
      [0, "Afternoon session", "13:30", "16:30", "Main hall"],
      [0, "Tea and networking", "16:30", "17:30", "Lobby"],
    ],
    tasks: [
      [0, "Print name badges", -3],
      [0, "Send the joining details to guests", -2],
      [0, "Test sound and projector", -1],
    ],
  },
  {
    id: "conference",
    name: "Conference: two days",
    days: ["Day 1", "Day 2"],
    sessions: [
      [0, "Registration", "08:30", "09:30", "Lobby"],
      [0, "Keynote", "09:30", "10:30", "Main hall"],
      [0, "Talks", "11:00", "13:00", "Main hall"],
      [0, "Lunch", "13:00", "14:00", "Dining hall"],
      [0, "Workshops", "14:00", "17:00", "Room A"],
      [1, "Talks", "09:30", "13:00", "Main hall"],
      [1, "Lunch", "13:00", "14:00", "Dining hall"],
      [1, "Panel and closing", "14:00", "16:00", "Main hall"],
    ],
    tasks: [
      [0, "Call for speakers", -90],
      [0, "Open ticket sales", -60],
      [0, "Print the programme", -5],
      [1, "Collect feedback forms", 1],
    ],
  },
  {
    id: "tour",
    name: "Tour: three days",
    days: ["Departure", "Sightseeing", "Return"],
    sessions: [
      [0, "Gather and depart", "07:00", "08:00", "Bus stand"],
      [0, "Hotel check-in", "14:00", "15:00", "Hotel"],
      [0, "Dinner", "20:00", "21:30", "Hotel"],
      [1, "Breakfast", "07:30", "08:30", "Hotel"],
      [1, "Sightseeing", "09:00", "17:00", "Bus"],
      [1, "Dinner", "20:00", "21:30", "Hotel"],
      [2, "Check out", "09:00", "10:00", "Hotel"],
      [2, "Return trip", "10:00", "17:00", "Bus"],
    ],
    tasks: [
      [0, "Arrange travel insurance", -14],
      [1, "Book the sightseeing guide", -7],
      [2, "Confirm the return bus", -2],
    ],
  },
];

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Event templates (FR-6.2): prefill an event's days, sessions and checklist. */
export function templateRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const tags = ["events"];

  v1.get(
    "/event-templates",
    {
      schema: {
        tags,
        summary: "The built-in event templates",
        response: {
          200: z.object({
            templates: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                days: z.array(z.string()),
                sessions: z.number().int(),
                tasks: z.number().int(),
              }),
            ),
          }),
        },
      },
    },
    async (req) => {
      member(req);
      return {
        templates: TEMPLATES.map((t) => ({
          id: t.id,
          name: t.name,
          days: t.days,
          sessions: t.sessions.length,
          tasks: t.tasks.length,
        })),
      };
    },
  );

  v1.post(
    "/events/:id/template",
    {
      schema: {
        tags,
        summary: "Add a template's sessions and tasks to an event, counted from its start date",
        params: z.object({ id: z.string().length(26) }),
        body: z.object({ template: z.enum(TEMPLATES.map((t) => t.id) as [string, ...string[]]) }),
        response: {
          201: z.object({ sessions: z.number().int(), tasks: z.number().int(), endDate: z.iso.date() }),
        },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      if (!deps.pool) throw new AppError("internal", "No database");
      const t = TEMPLATES.find((x) => x.id === req.body.template)!;
      const r = await applyTemplate(deps.pool, tenantId, req.params.id, {
        days: t.days.length,
        sessions: t.sessions.map(([day, title, start, end, place]) => ({
          day,
          title,
          startMin: minutes(start),
          endMin: minutes(end),
          place,
        })),
        tasks: t.tasks.map(([day, title, offset]) => ({ title, offsetDays: day + offset })),
      });
      if (r === "no-event") throw new AppError("not-found", "No such event");
      if (r === "no-date") throw new AppError("conflict", "Set the event's start date first");
      if (r === "closed") throw new AppError("conflict", "This event is closed");
      if (r === "has-sessions") throw new AppError("conflict", "This event already has sessions: add more by hand");
      return reply.code(201).send({ sessions: t.sessions.length, tasks: t.tasks.length, endDate: r.endDate });
    },
  );
}
