import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, checkPlanLimit, hasRole } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { leadStore, STAGES, type FormRow } from "./db/store.js";
import { CONSENT_TEXT } from "./forms.js";
import { normalisePhone, validateAnswers } from "./submissions.js";
import { csvLine, parseCsv } from "./csv.js";
import type { ImportRow } from "./db/store.js";
import { ASSIGN_MODES, getRules, saveRules } from "./db/assignment.js";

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
  /** FR-3.4: campaign tags from the share link (source, medium, campaign…); empty when there were none. */
  utm: z.record(z.string(), z.string()),
  lostReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  /** When the agency first answered (moved it on from New, or sent a quote); null while it waits. */
  firstReplyAt: z.iso.datetime().nullable(),
  /** FR-3.17 */
  assigneeUserId: z.string().nullable(),
  tags: z.array(z.string()),
});

const Tag = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(40)
  .regex(/^[\p{L}\p{N} _-]+$/u, "Letters, numbers, spaces, - and _ only");
const MAX_IMPORT_ROWS = 2000;

/** Spam limits on public forms (FR-3.6). */
export const SPAM_LIMITS = { perPhonePerHour: 5, perFormPerMinute: 30 } as const;

export function leadRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "leads has no database connection");
    return deps.pool;
  };
  const store = () => {
    if (!deps.pool) throw new AppError("internal", "leads has no database connection");
    return leadStore(deps.pool);
  };
  const findForm = async (tenantId: string, slug: string) => {
    const form = await store().findForm(tenantId, slug);
    if (!form) throw new AppError("not-found", "This form doesn't exist");
    return form;
  };
  /** A form that takes entries now (FR-3.2); otherwise a friendly reason the visitor can act on. */
  const openForm = async (tenantId: string, slug: string) => {
    const form = await findForm(tenantId, slug);
    if (form.state === "closed") throw new AppError("conflict", "This form is closed and no longer takes entries");
    if (form.state === "full") throw new AppError("conflict", "This form is full: it has all the entries it can take");
    if (form.state === "not-yet") throw new AppError("conflict", `This form opens on ${form.opensAt?.slice(0, 10)}`);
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
        description:
          "Answers for closed, full and not-yet-open forms too, with `state`, so the page can say why it takes no entries.",
        response: {
          200: z.object({
            id: z.string(),
            title: z.string(),
            fields: z.array(Field),
            consentText: Label,
            language: z.string(),
            state: FormStateSchema,
            opensAt: z.iso.datetime().nullable(),
            closesAt: z.iso.datetime().nullable(),
          }),
        },
      },
    },
    async (req) => {
      const f = await findForm(req.params.tenantId, req.params.form);
      return {
        id: f.id,
        title: f.title,
        fields: f.fields,
        consentText: CONSENT_TEXT,
        language: f.language,
        state: f.state,
        opensAt: f.opensAt,
        closesAt: f.closesAt,
      };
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
      // Flood limits that don't depend on the caller's IP (FR-3.6): one phone can't fill the inbox, and a form
      // can't take more than a busy hour's worth in a minute. Real people never get near either.
      // The plan's new-leads-a-month limit (FR-1.2): the agency is told in the admin; the person sees a plain note.
      await checkPlanLimit(
        pool(),
        req.params.tenantId,
        "leadsPerMonth",
        await store().leadsThisMonth(req.params.tenantId),
        () => "This agency can't take more enquiries online this month. Please contact them directly.",
      );
      const recent = await store().recentSubmissions(req.params.tenantId, form.id, phone);
      if (recent.phoneHour >= SPAM_LIMITS.perPhonePerHour || recent.formMinute >= SPAM_LIMITS.perFormPerMinute) {
        req.log.info(
          {
            form: req.params.form,
            spam: recent.phoneHour >= SPAM_LIMITS.perPhonePerHour ? "phone-limit" : "form-limit",
          },
          "form submission blocked by spam limits",
        );
        throw new AppError("rate-limited", "Too many enquiries just now. Please try again in a little while.");
      }
      if (form.onePerPhone && (await store().alreadySent(req.params.tenantId, form.id, phone)))
        throw new AppError(
          "conflict",
          "You've already sent this form from this phone number; the agency will be in touch",
        );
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

  v1.post(
    "/leads/bulk",
    {
      schema: {
        tags: ["leads"],
        summary: "One action on many enquiries: change stage, assign, tag or untag (FR-3.17)",
        body: z.object({
          ids: z.array(z.string().length(26)).min(1).max(500),
          action: z.enum(["stage", "assign", "tag", "untag"]),
          stage: z.enum(STAGES).optional(),
          lostReason: z.string().trim().max(200).optional(),
          /** For assign: the team member, or null to unassign */
          userId: z.string().length(26).nullable().optional(),
          tag: Tag.optional(),
        }),
        response: { 200: z.object({ changed: z.number().int() }) },
      },
    },
    async (req) => {
      const { userId: actorUserId, tenantId } = member(req);
      const b = req.body;
      const ids = [...new Set(b.ids)];
      const need = (ok: unknown, path: string, message: string) => {
        if (!ok) throw new AppError("validation", message, { errors: [{ path, message }] });
      };
      if (b.action === "stage") {
        need(b.stage, "stage", "Choose a stage");
        need(b.stage !== "lost" || b.lostReason, "lostReason", "Say why they were lost");
        return {
          changed: await store().bulk({
            tenantId,
            ids,
            actorUserId,
            action: "stage",
            stage: b.stage!,
            lostReason: b.lostReason,
          }),
        };
      }
      if (b.action === "assign") {
        need(b.userId !== undefined, "userId", "Choose a team member");
        return {
          changed: await store().bulk({ tenantId, ids, actorUserId, action: "assign", userId: b.userId ?? null }),
        };
      }
      need(b.tag, "tag", "Type a tag");
      return { changed: await store().bulk({ tenantId, ids, actorUserId, action: b.action, tag: b.tag! }) };
    },
  );

  v1.get(
    "/leads/export.csv",
    {
      schema: {
        tags: ["leads"],
        summary: "The enquiries as a CSV file, with the same filters as the list (FR-3.17)",
        querystring: z.object({ stage: z.enum(STAGES).optional(), q: z.string().max(100).optional() }),
        response: { 200: z.string() },
      },
    },
    async (req, reply) => {
      const tenantId = inAgency(req);
      const leads = await store().listLeads(tenantId, 50_000, undefined, { stage: req.query.stage, q: req.query.q });
      const lines = [
        csvLine(["name", "phone", "email", "stage", "channel", "form", "tags", "assignee", "created"]),
        ...leads.map((l) =>
          csvLine([
            l.name,
            l.phone,
            l.email,
            l.stage,
            l.channel,
            l.formTitle,
            l.tags.join("; "),
            l.assigneeUserId,
            l.createdAt,
          ]),
        ),
      ];
      reply.type("text/csv; charset=utf-8").header("content-disposition", 'attachment; filename="enquiries.csv"');
      return "\uFEFF" + lines.join("\r\n") + "\r\n";
    },
  );

  v1.post(
    "/leads/import",
    {
      bodyLimit: 2 * 1024 * 1024,
      schema: {
        tags: ["leads"],
        summary: "Import enquiries from CSV: name and phone needed; email, stage and tags optional (FR-3.17)",
        description:
          "Every row is checked first. If any row fails, nothing is imported and the failed rows are listed, so the file can be fixed and sent again.",
        body: z.object({
          csv: z
            .string()
            .min(1)
            .max(2 * 1024 * 1024),
        }),
        response: {
          200: z.object({
            imported: z.number().int(),
            failed: z.array(z.object({ row: z.number().int(), message: z.string() })),
          }),
        },
      },
    },
    async (req) => {
      const { userId: actorUserId, tenantId } = member(req);
      const [header, ...rows] = parseCsv(req.body.csv);
      const cols = (header ?? []).map((h) => h.trim().toLowerCase());
      const at = (name: string) => cols.indexOf(name);
      if (at("name") < 0 || at("phone") < 0) {
        throw new AppError("validation", "The first row must name the columns, with at least name and phone");
      }
      if (rows.length > MAX_IMPORT_ROWS) {
        throw new AppError("validation", `At most ${MAX_IMPORT_ROWS} rows at a time`);
      }
      const good: ImportRow[] = [];
      const failed: { row: number; message: string }[] = [];
      rows.forEach((r, i) => {
        const row = i + 2; // the header is row 1
        const get = (name: string) => (at(name) >= 0 ? (r[at(name)] ?? "").trim() : "");
        const name = get("name");
        if (!name) return failed.push({ row, message: "Name is empty" });
        if (name.length > 120) return failed.push({ row, message: "Name is longer than 120 letters" });
        let phone: string;
        try {
          phone = normalisePhone(get("phone"));
        } catch {
          return failed.push({ row, message: `"${get("phone")}" isn't a valid mobile number` });
        }
        const email = get("email") || undefined;
        if (email && !z.email().safeParse(email).success)
          return failed.push({ row, message: `"${email}" isn't an email` });
        const stage = (get("stage") || "new").toLowerCase();
        if (!(STAGES as readonly string[]).includes(stage) || stage === "lost") {
          return failed.push({
            row,
            message: `Stage "${get("stage")}" isn't one of ${STAGES.filter((x) => x !== "lost").join(", ")}`,
          });
        }
        const tags: string[] = [];
        for (const t of get("tags")
          .split(/[;|]/)
          .filter((x) => x.trim())) {
          const p = Tag.safeParse(t);
          if (!p.success) return failed.push({ row, message: `Tag "${t.trim()}" isn't allowed` });
          if (!tags.includes(p.data)) tags.push(p.data);
        }
        good.push({ name, phone, email, stage: stage as ImportRow["stage"], tags });
        return undefined;
      });
      if (failed.length) return { imported: 0, failed };
      await checkPlanLimit(
        pool(),
        tenantId,
        "leadsPerMonth",
        (await store().leadsThisMonth(tenantId)) + good.length - 1,
        (max, plan) =>
          `Importing ${good.length} would pass your ${plan} plan's ${max} new leads this month. Upgrade, or import fewer.`,
      );
      return { imported: await store().importLeads({ tenantId, rows: good, actorUserId }), failed: [] };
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

  v1.get(
    "/leads/:id/duplicates",
    {
      schema: {
        tags: ["leads"],
        summary: "Other open enquiries from the same phone number or email (FR-3.14)",
        params: z.object({ id: z.string().length(26) }),
        response: {
          200: z.object({
            duplicates: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                phone: z.string(),
                email: z.string().nullable(),
                stage: z.string(),
                channel: z.string(),
                createdAt: z.iso.datetime(),
                reason: z.enum(["same-phone", "same-email"]),
              }),
            ),
          }),
        },
      },
    },
    async (req) => ({ duplicates: await store().duplicates(inAgency(req), req.params.id) }),
  );

  v1.post(
    "/leads/:id/merge",
    {
      schema: {
        tags: ["leads"],
        summary: "Merge another enquiry into this one; every timeline entry is kept",
        params: z.object({ id: z.string().length(26) }),
        body: z.object({ from: z.string().length(26) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const tenantId = inAgency(req);
      const userId = req.rallyContext?.userId;
      if (!userId) throw new AppError("unauthenticated", "Sign in first");
      if (req.body.from === req.params.id) throw new AppError("validation", "Choose another enquiry to merge");
      const r = await store().merge(tenantId, req.params.id, req.body.from, userId);
      if (r === "not-found") throw new AppError("not-found", "No such enquiry");
      if (r === "merged") throw new AppError("conflict", "One of these enquiries was already merged");
      return reply.code(204).send(null);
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
        summary: "Add a note to an enquiry's timeline; the team members in `mentions` are notified",
        params: z.object({ id: z.string().length(26) }),
        body: z.object({
          text: z.string().trim().min(1).max(2000),
          /** User ids of the team members @mentioned in the note (FR-3.13). */
          mentions: z.array(z.string().length(26)).max(20).default([]),
        }),
        response: { 201: z.object({ ok: z.literal(true) }) },
      },
    },
    async (req, reply) => {
      const { userId, tenantId } = member(req);
      const note = { tenantId, leadId: req.params.id, text: req.body.text, actorUserId: userId };
      if (!(await store().addNote({ ...note, mentions: req.body.mentions }))) {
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

  v1.get(
    "/mentions",
    {
      schema: {
        tags: ["leads"],
        summary: "Notes that @mention you and that you haven't marked seen (FR-3.13)",
        response: {
          200: z.object({
            mentions: z.array(
              z.object({
                id: z.string(),
                leadId: z.string(),
                leadName: z.string(),
                byUserId: z.string(),
                text: z.string(),
                at: z.iso.datetime(),
              }),
            ),
          }),
        },
      },
    },
    async (req) => {
      const { userId, tenantId } = member(req);
      return { mentions: await store().unseenMentions(tenantId, userId) };
    },
  );

  v1.post(
    "/mentions/:id/seen",
    {
      schema: {
        tags: ["leads"],
        summary: "Mark a mention as seen",
        params: z.object({ id: z.string().length(26) }),
        response: { 200: z.object({ ok: z.literal(true) }) },
      },
    },
    async (req) => {
      const { userId, tenantId } = member(req);
      if (!(await store().seeMention(tenantId, userId, req.params.id)))
        throw new AppError("not-found", "No such mention");
      return { ok: true as const };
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
        summary: "The agency's forms with their settings and entry counts",
        response: { 200: z.object({ forms: z.array(FormSettings) }) },
      },
    },
    async (req) => ({ forms: (await store().listForms(inAgency(req))).map(settingsOf) }),
  );

  v1.patch(
    "/forms/:id",
    {
      schema: {
        tags: ["leads"],
        summary: "Change a form's title and settings: open or closed, dates, capacity, one per phone, language",
        params: z.object({ id: z.string().length(26) }),
        body: z
          .object({
            title: z.string().trim().min(1).max(120).optional(),
            status: z.enum(["open", "closed"]).optional(),
            opensAt: z.iso.datetime({ offset: true }).nullable().optional(),
            closesAt: z.iso.datetime({ offset: true }).nullable().optional(),
            capacity: z.number().int().min(1).max(1_000_000).nullable().optional(),
            onePerPhone: z.boolean().optional(),
            language: z.enum(["en", "bn"]).optional(),
          })
          .refine((b) => !b.opensAt || !b.closesAt || b.opensAt < b.closesAt, {
            message: "The closing time must be after the opening time",
            path: ["closesAt"],
          }),
        response: { 200: FormSettings },
      },
    },
    async (req) => {
      const form = await store().updateForm(inAgency(req), req.params.id, req.body);
      if (!form) throw new AppError("not-found", "No such form");
      return settingsOf(form);
    },
  );

  const Rules = z.object({
    mode: z.enum(ASSIGN_MODES),
    /** Who takes turns, in order. */
    members: z.array(z.string().length(26)).max(100),
    /** Form id to the member who gets that form's enquiries (by-form). */
    byForm: z.record(z.string().length(26), z.string().length(26)),
  });
  v1.get(
    "/leads/assignment-rules",
    {
      schema: {
        tags: ["leads"],
        summary: "Who gets new enquiries: off, round-robin, or by form (FR-3.15)",
        response: { 200: Rules },
      },
    },
    async (req) => getRules(pool(), inAgency(req)),
  );
  v1.put(
    "/leads/assignment-rules",
    {
      schema: {
        tags: ["leads"],
        summary: "Set who gets new enquiries (owners only)",
        description:
          "round-robin takes turns through members; by-form sends each listed form to its person and takes turns for the rest.",
        body: Rules,
        response: { 200: Rules },
      },
    },
    async (req) => {
      const tenantId = inAgency(req);
      if (!req.rallyContext || !hasRole(req.rallyContext, "owner"))
        throw new AppError("forbidden", "Only an owner can change who gets new enquiries");
      const rules = { ...req.body, members: [...new Set(req.body.members)] };
      if (rules.mode === "round-robin" && !rules.members.length)
        throw new AppError("validation", "Choose at least one person to take turns", {
          errors: [{ path: "members", message: "Choose at least one person" }],
        });
      if (rules.mode === "by-form" && !rules.members.length && !Object.keys(rules.byForm).length)
        throw new AppError("validation", "Choose a person for at least one form, or people to take turns", {
          errors: [{ path: "byForm", message: "Choose at least one person" }],
        });
      await saveRules(pool(), tenantId, rules);
      return rules;
    },
  );
}

const FormStateSchema = z.enum(["open", "not-yet", "closed", "full"]);
const FormSettings = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  status: z.string(),
  submissions: z.number().int(),
  opensAt: z.iso.datetime().nullable(),
  closesAt: z.iso.datetime().nullable(),
  capacity: z.number().int().nullable(),
  onePerPhone: z.boolean(),
  language: z.string(),
  /** Whether it takes entries now: open, not-yet, closed or full. */
  state: FormStateSchema,
});
const settingsOf = (f: FormRow) => ({
  id: f.id,
  slug: f.slug,
  title: f.title,
  status: f.status,
  submissions: f.submissions,
  opensAt: f.opensAt,
  closesAt: f.closesAt,
  capacity: f.capacity,
  onePerPhone: f.onePerPhone,
  language: f.language,
  state: f.state,
});
