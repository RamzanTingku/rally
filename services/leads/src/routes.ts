import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { leadStore, STAGES } from "./db/store.js";
import { CONSENT_TEXT } from "./forms.js";
import { normalisePhone, validateAnswers } from "./submissions.js";

const Label = z.object({ en: z.string(), bn: z.string() });
const Field = z.object({
  key: z.string(),
  type: z.string(),
  label: Label,
  required: z.boolean(),
  options: z.array(z.object({ value: z.string(), label: Label })).optional(),
});

const member = (req: { rallyContext?: { userId?: string; tenantId?: string } }) => {
  const userId = req.rallyContext?.userId;
  if (!userId) throw new AppError("unauthenticated", "Sign in first");
  const tenantId = req.rallyContext?.tenantId;
  if (!tenantId) throw new AppError("forbidden", "Choose an agency first");
  return { userId, tenantId };
};
const inAgency = (req: Parameters<typeof member>[0]) => member(req).tenantId;

const LeadItem = z.object({
  id: z.string(),
  name: z.string(),
  phone: z.string(),
  email: z.string().nullable(),
  stage: z.string(),
  channel: z.string(),
  formTitle: z.string().nullable(),
  answers: z.record(z.string(), z.unknown()),
  lostReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  /** When the agency first answered (moved it on from New, or sent a quote); null while it waits. */
  firstReplyAt: z.iso.datetime().nullable(),
});

export function leadRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const store = () => {
    if (!deps.pool) throw new AppError("internal", "leads has no database connection");
    return leadStore(deps.pool);
  };
  const openForm = async (tenantId: string, slug: string) => {
    const form = await store().findForm(tenantId, slug);
    if (!form) throw new AppError("not-found", "This form doesn't exist");
    if (form.status !== "open") throw new AppError("conflict", "This form is closed");
    return form;
  };
  const Params = z.object({ tenantId: z.string().length(26), form: z.string().max(60) });

  v1.get(
    "/public/forms/:tenantId/:form",
    {
      schema: {
        tags: ["leads"],
        summary: "A public form's questions",
        params: Params,
        response: {
          200: z.object({ id: z.string(), title: z.string(), fields: z.array(Field), consentText: Label }),
        },
      },
    },
    async (req) => {
      const f = await openForm(req.params.tenantId, req.params.form);
      return { id: f.id, title: f.title, fields: f.fields, consentText: CONSENT_TEXT };
    },
  );

  v1.post(
    "/public/forms/:tenantId/:form/submissions",
    {
      schema: {
        tags: ["leads"],
        summary: "Send a form: it becomes a lead in the agency's inbox",
        params: Params,
        body: z.object({
          answers: z.record(z.string(), z.unknown()),
          consent: z.boolean(),
          /** Hidden from people; bots fill it in (FR-3.6). */
          website: z.string().max(200).optional(),
          utm: z.record(z.string().max(40), z.string().max(200)).optional(),
          /** The language the form was shown in; decides which consent text is recorded. */
          lang: z.enum(["en", "bn"]).default("en"),
        }),
        response: { 202: z.object({ received: z.literal(true) }) },
      },
    },
    async (req, reply) => {
      const { answers: raw, consent, website, utm, lang } = req.body;
      // A filled honeypot gets the same answer as a real submission, and nothing is stored.
      if (website) {
        req.log.info({ form: req.params.form }, "form honeypot filled; submission dropped");
        return reply.code(202).send({ received: true });
      }
      const form = await openForm(req.params.tenantId, req.params.form);
      const answers = validateAnswers(form.fields, raw);
      const phone = normalisePhone(String(answers.phone ?? ""));
      if (!consent) {
        throw new AppError("validation", "Please agree to be contacted", {
          errors: [{ path: "consent", message: "Tick the box so the agency can reply" }],
        });
      }
      await store().submit({
        tenantId: req.params.tenantId,
        form,
        name: String(answers.name),
        phone,
        email: answers.email as string | undefined,
        answers: { ...answers, phone },
        utm,
        consentText: CONSENT_TEXT[lang],
      });
      return reply.code(202).send({ received: true });
    },
  );

  v1.get(
    "/leads",
    {
      schema: {
        tags: ["leads"],
        summary: "The agency's enquiries, newest first",
        querystring: z.object({
          stage: z.enum(STAGES).optional(),
          form: z.string().length(26).optional(),
          /** Part of a name or phone number. */
          q: z.string().max(100).optional(),
        }),
        response: {
          200: z.object({ leads: z.array(LeadItem) }),
        },
      },
    },
    async (req) => {
      const { stage, form, q } = req.query;
      return { leads: await store().listLeads(inAgency(req), 200, undefined, { stage, formId: form, q }) };
    },
  );

  v1.get(
    "/leads/reply-time",
    {
      schema: {
        tags: ["leads"],
        summary: "How fast the agency answers enquiries: median time to the first reply",
        querystring: z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }),
        response: {
          200: z.object({
            days: z.number().int(),
            medianMinutes: z.number().int().nullable(),
            replied: z.number().int(),
            waiting: z.number().int(),
          }),
        },
      },
    },
    async (req) => store().replyTime(inAgency(req), req.query.days),
  );

  v1.get(
    "/leads/:id",
    {
      schema: {
        tags: ["leads"],
        summary: "One enquiry with its timeline",
        params: z.object({ id: z.string().length(26) }),
        response: {
          200: LeadItem.extend({
            timeline: z.array(
              z.object({
                id: z.string(),
                kind: z.string(),
                data: z.record(z.string(), z.unknown()),
                actorUserId: z.string().nullable(),
                createdAt: z.iso.datetime(),
              }),
            ),
          }),
        },
      },
    },
    async (req) => {
      const tenantId = inAgency(req);
      const lead = await store().findLead(tenantId, req.params.id);
      if (!lead) throw new AppError("not-found", "No such enquiry");
      return { ...lead, timeline: await store().timeline(tenantId, lead.id) };
    },
  );

  v1.patch(
    "/leads/:id/stage",
    {
      schema: {
        tags: ["leads"],
        summary: "Move an enquiry to another pipeline stage",
        description: "Lost needs a reason (FR-3.12). Every move is recorded in the timeline.",
        params: z.object({ id: z.string().length(26) }),
        body: z.object({ stage: z.enum(STAGES), lostReason: z.string().trim().max(200).optional() }),
        response: { 200: z.object({ id: z.string(), stage: z.enum(STAGES), from: z.string() }) },
      },
    },
    async (req) => {
      const { userId, tenantId } = member(req);
      const { stage, lostReason } = req.body;
      if (stage === "lost" && !lostReason) {
        throw new AppError("validation", "Say why it was lost", {
          errors: [{ path: "lostReason", message: "Say why it was lost" }],
        });
      }
      const from = await store().changeStage({
        tenantId,
        leadId: req.params.id,
        stage,
        lostReason,
        actorUserId: userId,
      });
      if (from === undefined) throw new AppError("not-found", "No such enquiry");
      return { id: req.params.id, stage, from };
    },
  );

  v1.post(
    "/leads/:id/notes",
    {
      schema: {
        tags: ["leads"],
        summary: "Add a note to an enquiry's timeline",
        params: z.object({ id: z.string().length(26) }),
        body: z.object({ text: z.string().trim().min(1).max(2000) }),
        response: { 201: z.object({ ok: z.literal(true) }) },
      },
    },
    async (req, reply) => {
      const { userId, tenantId } = member(req);
      if (!(await store().addNote({ tenantId, leadId: req.params.id, text: req.body.text, actorUserId: userId }))) {
        throw new AppError("not-found", "No such enquiry");
      }
      return reply.code(201).send({ ok: true as const });
    },
  );

  v1.post(
    "/leads/:id/reminders",
    {
      schema: {
        tags: ["leads"],
        summary: "Set a follow-up reminder for yourself",
        params: z.object({ id: z.string().length(26) }),
        body: z.object({ dueAt: z.iso.datetime({ offset: true }), text: z.string().trim().min(1).max(300) }),
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (req, reply) => {
      const { userId, tenantId } = member(req);
      const id = await store().addReminder({
        tenantId,
        leadId: req.params.id,
        userId,
        dueAt: new Date(req.body.dueAt),
        text: req.body.text,
      });
      if (!id) throw new AppError("not-found", "No such enquiry");
      return reply.code(201).send({ id });
    },
  );

  v1.get(
    "/reminders/due",
    {
      schema: {
        tags: ["leads"],
        summary: "Your reminders that are due now",
        response: {
          200: z.object({
            reminders: z.array(
              z.object({
                id: z.string(),
                leadId: z.string(),
                leadName: z.string(),
                dueAt: z.iso.datetime(),
                text: z.string(),
              }),
            ),
          }),
        },
      },
    },
    async (req) => {
      const { userId, tenantId } = member(req);
      return { reminders: await store().dueReminders(tenantId, userId, new Date()) };
    },
  );

  v1.post(
    "/reminders/:id/done",
    {
      schema: {
        tags: ["leads"],
        summary: "Mark a reminder as handled",
        params: z.object({ id: z.string().length(26) }),
        response: { 200: z.object({ ok: z.literal(true) }) },
      },
    },
    async (req) => {
      const { userId, tenantId } = member(req);
      if (!(await store().completeReminder(tenantId, userId, req.params.id)))
        throw new AppError("not-found", "No such reminder");
      return { ok: true as const };
    },
  );

  v1.get(
    "/leads/contacts",
    {
      schema: {
        tags: ["leads"],
        summary: "Everyone who has enquired, latest first, with their enquiry counts",
        description: "Feeds the admin's Clients page until the sales service owns clients and revenue (FR-4.1).",
        querystring: z.object({ q: z.string().max(100).optional() }),
        response: {
          200: z.object({
            clients: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                phone: z.string(),
                email: z.string().nullable(),
                enquiries: z.number().int(),
                won: z.number().int(),
                lastEnquiryAt: z.iso.datetime(),
              }),
            ),
          }),
        },
      },
    },
    async (req) => ({ clients: await store().listClients(inAgency(req), req.query.q) }),
  );

  v1.get(
    "/forms",
    {
      schema: {
        tags: ["leads"],
        summary: "The agency's forms",
        response: {
          200: z.object({
            forms: z.array(
              z.object({
                id: z.string(),
                slug: z.string(),
                title: z.string(),
                status: z.string(),
                submissions: z.number(),
              }),
            ),
          }),
        },
      },
    },
    async (req) => ({ forms: await store().listForms(inAgency(req)) }),
  );
}
