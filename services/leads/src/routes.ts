import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { leadStore } from "./db/store.js";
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

const inAgency = (req: { rallyContext?: { userId?: string; tenantId?: string } }) => {
  if (!req.rallyContext?.userId) throw new AppError("unauthenticated", "Sign in first");
  const tenantId = req.rallyContext.tenantId;
  if (!tenantId) throw new AppError("forbidden", "Choose an agency first");
  return tenantId;
};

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
        response: {
          200: z.object({
            leads: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                phone: z.string(),
                email: z.string().nullable(),
                stage: z.string(),
                channel: z.string(),
                formTitle: z.string().nullable(),
                answers: z.record(z.string(), z.unknown()),
                createdAt: z.iso.datetime(),
              }),
            ),
          }),
        },
      },
    },
    async (req) => ({ leads: await store().listLeads(inAgency(req)) }),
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
