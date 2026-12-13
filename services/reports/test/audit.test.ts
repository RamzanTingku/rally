import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import { ensureBusTables, migrateWithLock } from "@rally/service-kit";
import { createPool, type DbPool } from "@rally/service-kit/db";
import { testService } from "@rally/service-kit/testing";
import { service } from "../src/service.js";

// Runs against the local Docker Postgres as the superuser, in a throwaway database. Skipped without it.
const ADMIN = process.env.TEST_PG_URL ?? "postgres://rally:rally-root@127.0.0.1:5432/rally";
const DB = "rally_reports_test";
let pool: DbPool;
let available = false;

beforeAll(async () => {
  const admin = createPool(ADMIN, { max: 1 });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${DB}`);
  } catch (e) {
    console.warn(`reports tests skipped: local Postgres not reachable (${(e as Error).message})`);
    return;
  } finally {
    await admin.end();
  }
  const url = new URL(ADMIN);
  url.pathname = `/${DB}`;
  pool = createPool(url.toString(), { max: 5 });
  await migrateWithLock(pool, { folder: new URL("../drizzle", import.meta.url), service: "reports" });
  await ensureBusTables(pool);
  available = true;
});

afterAll(async () => {
  await pool?.end();
});

describe.runIf(() => available)("audit log (FR-14.4)", () => {
  it("records every event once with who and when, filters it, and refuses edits", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const finance = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId, role: "owner" });
    const handle = async (type: string, envelope: object) => {
      const h = service.handlers!.find((x) => x.event.type === type)!;
      const c = await pool.connect();
      try {
        await h.handle({ tenantId, ...envelope } as never, c);
      } finally {
        c.release();
      }
    };
    const billId = ulid();
    const paid = {
      id: ulid(),
      type: "bill.paid",
      occurredAt: "2026-12-13T05:00:00.000Z",
      actorId: finance,
      data: {
        billId,
        paymentId: ulid(),
        eventId: ulid(),
        vendorName: "Dhaka Kitchen",
        description: "Dinner",
        amount: { amountMinor: 100, currency: "BDT" },
        method: "cash",
        paidOn: "2026-12-13",
        paidBy: finance,
      },
    };
    await handle("bill.paid", paid);
    await handle("bill.paid", paid); // delivered twice: recorded once
    await handle("expense.recorded", {
      id: ulid(),
      type: "expense.recorded",
      occurredAt: "2026-12-12T05:00:00.000Z",
      data: { expenseId: ulid(), eventId: ulid(), spent: { amountMinor: 100, currency: "BDT" } },
    });

    const log = async (q = "") => (await app.inject({ method: "GET", url: `/v1/audit-log${q}`, headers: as })).json();
    const all = await log();
    expect(all.entries.map((e: { action: string }) => e.action)).toEqual(["bill.paid", "expense.recorded"]);
    expect(all.entries[0]).toMatchObject({
      actorId: finance,
      entity: "bill",
      entityId: billId,
      at: "2026-12-13T05:00:00.000Z",
    });
    expect(all.entries[0].summary).toMatchObject({ vendorName: "Dhaka Kitchen", method: "cash" });
    expect(all.entries[1]).toMatchObject({ actorId: null, entity: "expense" });
    expect(all.actions).toEqual(["bill.paid", "expense.recorded"]);
    expect((await log(`?actorId=${finance}`)).entries).toHaveLength(1);
    expect((await log("?action=expense.recorded")).entries).toHaveLength(1);
    expect((await log("?from=2026-12-13&to=2026-12-13")).entries.map((e: { action: string }) => e.action)).toEqual([
      "bill.paid",
    ]);

    // Entries can't be edited or removed, even straight in the database.
    await expect(pool.query("UPDATE audit_log SET action = 'x' WHERE tenant_id = $1", [tenantId])).rejects.toThrow(
      /can't be changed/,
    );
    await expect(pool.query("DELETE FROM audit_log WHERE tenant_id = $1", [tenantId])).rejects.toThrow(
      /can't be changed/,
    );
    // Finance sees the money entries only; a planner sees nothing (SRS role matrix).
    const fin = contextHeaders({ userId: finance, tenantId, role: "finance" });
    await handle("lead.created", {
      id: ulid(),
      type: "lead.created",
      occurredAt: "2026-12-13T06:00:00.000Z",
      data: { leadId: ulid(), channel: "form" },
    });
    expect((await log()).entries.map((e: { entity: string }) => e.entity)).toContain("lead");
    const finLog = (await app.inject({ method: "GET", url: "/v1/audit-log", headers: fin })).json();
    expect(finLog.entries.map((e: { entity: string }) => e.entity).sort()).toEqual(["bill", "expense"]);
    expect(finLog.actions).not.toContain("lead.created");
    const planner = contextHeaders({ userId: ulid(), tenantId, role: "planner" });
    expect((await app.inject({ method: "GET", url: "/v1/audit-log", headers: planner })).statusCode).toBe(403);
    const other = contextHeaders({ userId: ulid(), tenantId: ulid(), role: "owner" });
    expect((await app.inject({ method: "GET", url: "/v1/audit-log", headers: other })).json().entries).toEqual([]);
    await app.close();
  });
});
