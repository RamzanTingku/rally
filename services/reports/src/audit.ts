import { ulid } from "ulid";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { EVENTS, type EventDefinition } from "@rally/contracts";
import { AppError, hasRole, on, type Handler } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";

/** The id field that names what an event is about, in order of preference. */
function subject(type: string, data: Record<string, unknown>): { entity: string; entityId: string | null } {
  const entity = type.split(".")[0] ?? type;
  const own = data[`${entity}Id`];
  if (typeof own === "string") return { entity, entityId: own };
  const any = Object.entries(data).find(([k, v]) => k.endsWith("Id") && typeof v === "string");
  return { entity, entityId: any ? String(any[1]) : null };
}

/** FR-14.4: every event on the bus becomes an audit entry: who did what, to what, and when. */
export const auditHandlers: Handler[] = EVENTS.map((def: EventDefinition) =>
  on(def, async (event, db) => {
    if (!event.tenantId) return;
    const data = event.data as Record<string, unknown>;
    const s = subject(event.type, data);
    await db.query(
      `INSERT INTO audit_log (id, tenant_id, event_id, actor_id, action, entity, entity_id, summary, at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (event_id) DO NOTHING`,
      [
        ulid(),
        event.tenantId,
        event.id,
        event.actorId ?? null,
        event.type,
        s.entity,
        s.entityId,
        data,
        event.occurredAt,
      ],
    );
  }),
);

/** What finance may see in the audit log (SRS role matrix: "finance ◐"): the money entries only. */
export const MONEY_ENTITIES = ["bill", "expense", "invoice", "payment"] as const;

const Entry = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  actorId: z.string().nullable(),
  action: z.string(),
  entity: z.string(),
  entityId: z.string().nullable(),
  summary: z.record(z.string(), z.unknown()),
});

/** The audit log screen's data (FR-14.4): newest first, filtered by date, action, entity and person. Read-only. */
export function auditRoutes(app: FastifyInstance, deps: { pool?: DbPool | undefined }): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  v1.get(
    "/audit-log",
    {
      schema: {
        tags: ["reports"],
        summary: "Who did what and when, newest first (the last year); entries can't be changed",
        querystring: z.object({
          from: z.iso.date().optional(),
          to: z.iso.date().optional(),
          action: z.string().max(60).optional(),
          entity: z.string().max(40).optional(),
          actorId: z.string().length(26).optional(),
          before: z.iso.datetime().optional(),
        }),
        response: { 200: z.object({ entries: z.array(Entry), actions: z.array(z.string()) }) },
      },
    },
    async (req) => {
      const tenantId = req.rallyContext?.tenantId;
      if (!req.rallyContext?.userId) throw new AppError("unauthenticated", "Sign in first");
      if (!tenantId) throw new AppError("forbidden", "Choose an agency first");
      if (!deps.pool) throw new AppError("internal", "No database");
      // The owner sees everything, finance the money entries, planners nothing (SRS role matrix).
      const ctx = req.rallyContext;
      const role = hasRole(ctx, "owner") ? "owner" : hasRole(ctx, "finance") ? "finance" : ctx.role;
      if (role !== "owner" && role !== "finance")
        throw new AppError("forbidden", "Only the owner and finance can see the audit log");
      const only = role === "finance" ? [...MONEY_ENTITIES] : null;
      const q = req.query;
      const { rows } = await deps.pool.query<Record<string, unknown>>(
        `SELECT id, at, actor_id, action, entity, entity_id, summary FROM audit_log
         WHERE tenant_id = $1 AND at > now() - interval '1 year'
           AND ($2::date IS NULL OR at >= ($2::date::timestamp AT TIME ZONE 'Asia/Dhaka'))
           AND ($3::date IS NULL OR at < (($3::date + 1)::timestamp AT TIME ZONE 'Asia/Dhaka'))
           AND ($4::text IS NULL OR action = $4) AND ($5::text IS NULL OR entity = $5)
           AND ($6::text IS NULL OR actor_id = $6) AND ($7::timestamptz IS NULL OR at < $7)
           AND ($8::text[] IS NULL OR entity = ANY($8))
         ORDER BY at DESC, id DESC LIMIT 500`,
        [
          tenantId,
          q.from ?? null,
          q.to ?? null,
          q.action ?? null,
          q.entity ?? null,
          q.actorId ?? null,
          q.before ?? null,
          only,
        ],
      );
      const { rows: actions } = await deps.pool.query<{ action: string }>(
        "SELECT DISTINCT action FROM audit_log WHERE tenant_id = $1 AND ($2::text[] IS NULL OR entity = ANY($2)) ORDER BY action",
        [tenantId, only],
      );
      return {
        entries: rows.map((r) => ({
          id: String(r.id),
          at: (r.at as Date).toISOString(),
          actorId: r.actor_id ? String(r.actor_id).trim() : null,
          action: String(r.action),
          entity: String(r.entity),
          entityId: (r.entity_id as string | null) ?? null,
          summary: r.summary as Record<string, unknown>,
        })),
        actions: actions.map((a) => a.action),
      };
    },
  );
}
