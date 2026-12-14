import { ulid } from "ulid";
import { leadAssigned } from "@rally/contracts";
import { publish } from "@rally/service-kit";
import type { Queryable } from "@rally/service-kit/db";

export const ASSIGN_MODES = ["off", "round-robin", "by-form"] as const;
export type AssignMode = (typeof ASSIGN_MODES)[number];
export interface AssignmentRules {
  mode: AssignMode;
  members: string[];
  byForm: Record<string, string>;
}

export async function getRules(db: Queryable, tenantId: string): Promise<AssignmentRules> {
  const { rows } = await db.query<{ mode: AssignMode; members: string[]; by_form: Record<string, string> }>(
    "SELECT mode, members, by_form FROM assignment_rules WHERE tenant_id = $1",
    [tenantId],
  );
  const r = rows[0];
  return r
    ? { mode: r.mode, members: r.members.map((m) => m.trim()), byForm: r.by_form }
    : { mode: "off", members: [], byForm: {} };
}

export async function saveRules(db: Queryable, tenantId: string, r: AssignmentRules): Promise<void> {
  await db.query(
    `INSERT INTO assignment_rules (tenant_id, mode, members, by_form) VALUES ($1, $2, $3, $4)
     ON CONFLICT (tenant_id) DO UPDATE SET mode = $2, members = $3, by_form = $4, updated_at = now()`,
    [tenantId, r.mode, r.members, JSON.stringify(r.byForm)],
  );
}

/**
 * Gives a new enquiry to someone by the agency's rule (FR-3.15), inside the submission's transaction.
 * Taking a turn updates the rule's row, which locks it, so two enquiries at once never get the same turn.
 * Returns who got it, or undefined when the rule is off or names nobody.
 */
export async function assignNewLead(
  tx: Queryable,
  c: { tenantId: string; leadId: string; formId?: string },
): Promise<string | undefined> {
  const rules = await getRules(tx, c.tenantId);
  if (rules.mode === "off") return undefined;
  let assignee = rules.mode === "by-form" && c.formId ? rules.byForm[c.formId] : undefined;
  let rule: "form" | "round-robin" = "form";
  if (!assignee) {
    if (!rules.members.length) return undefined;
    const { rows } = await tx.query<{ turn: number }>(
      "UPDATE assignment_rules SET turn = turn + 1 WHERE tenant_id = $1 RETURNING turn",
      [c.tenantId],
    );
    assignee = rules.members[(rows[0]!.turn - 1) % rules.members.length]!;
    rule = "round-robin";
  }
  await tx.query("UPDATE leads SET assignee_user_id = $3 WHERE tenant_id = $1 AND id = $2", [
    c.tenantId,
    c.leadId,
    assignee,
  ]);
  await tx.query("INSERT INTO lead_events (id, tenant_id, lead_id, kind, data) VALUES ($1, $2, $3, 'assigned', $4)", [
    ulid(),
    c.tenantId,
    c.leadId,
    JSON.stringify({ to: assignee, rule }),
  ]);
  await publish(tx, leadAssigned, { leadId: c.leadId, assigneeUserId: assignee, rule }, { tenantId: c.tenantId });
  return assignee;
}
