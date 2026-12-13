import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import { ensureBusTables, migrateWithLock } from "@rally/service-kit";
import { createPool, type DbPool } from "@rally/service-kit/db";
import { testService } from "@rally/service-kit/testing";
import { service } from "../src/service.js";

// Runs against the local Docker Postgres as the superuser, in a throwaway database. Skipped without it.
const ADMIN = process.env.TEST_PG_URL ?? "postgres://rally:rally-root@127.0.0.1:5432/rally";
const DB = "rally_events_test";
let pool: DbPool;
let available = false;

beforeAll(async () => {
  const admin = createPool(ADMIN, { max: 1 });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${DB}`);
  } catch (e) {
    console.warn(`events tests skipped: local Postgres not reachable (${(e as Error).message})`);
    return;
  } finally {
    await admin.end();
  }
  const url = new URL(ADMIN);
  url.pathname = `/${DB}`;
  pool = createPool(url.toString(), { max: 5 });
  await migrateWithLock(pool, { folder: new URL("../drizzle", import.meta.url), service: "events" });
  await ensureBusTables(pool);
  available = true;
});
afterAll(async () => {
  await pool?.end();
});

describe.runIf(() => available)("events (FR-6.1, FR-4.7, BRL-04)", () => {
  it("an accepted quote makes one event; the deposit confirms it; Closed only from Completed", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const quoteId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const [created, confirmed] = service.handlers!;
    const accepted = {
      tenantId,
      data: {
        quoteId,
        number: 4,
        revision: 1,
        acceptedName: "Farhana",
        total: { amountMinor: 48_587_500, currency: "BDT" },
        title: "Wedding reception",
        eventDate: "2027-02-14",
        guests: 250,
        clientName: "Farhana Akter",
        costMinor: 34_000_000,
      },
    };
    const c = await pool.connect();
    try {
      await created!.handle(accepted as never, c);
      await created!.handle(accepted as never, c);
      // A paid instalment (not the deposit) changes nothing; the deposit confirms.
      const paid = (deposit: boolean) => ({
        tenantId,
        data: { invoiceId: ulid(), quoteId, deposit, total: { amountMinor: 1, currency: "BDT" } },
      });
      await confirmed!.handle(paid(false) as never, c);
      expect((await app.inject({ method: "GET", url: "/v1/events", headers: as })).json().events[0].status).toBe(
        "planning",
      );
      await confirmed!.handle(paid(true) as never, c);
    } finally {
      c.release();
    }
    const { events } = (await app.inject({ method: "GET", url: "/v1/events", headers: as })).json();
    expect(events).toHaveLength(1);
    const e = events[0];
    expect(e).toMatchObject({
      name: "Wedding reception",
      type: "wedding",
      startDate: "2027-02-14",
      guests: 250,
      status: "confirmed",
      revenueMinor: 48_587_500,
      budgetMinor: 34_000_000,
      nextStatuses: ["live", "completed", "cancelled"],
    });
    const move = (status: string) =>
      app.inject({ method: "POST", url: `/v1/events/${e.id}/status`, headers: as, payload: { status } });
    expect((await move("closed")).statusCode).toBe(409);
    expect((await move("completed")).json().status).toBe("completed");
    expect((await move("closed")).json()).toMatchObject({ status: "closed", nextStatuses: [] });
    // Another agency sees nothing.
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect((await app.inject({ method: "GET", url: `/v1/events/${e.id}`, headers: other })).statusCode).toBe(404);
    const { rows } = await pool.query("SELECT type FROM outbox WHERE envelope->>'tenantId' = $1", [tenantId]);
    expect(rows.map((r) => r.type)).toEqual(["event.created"]);
    await app.close();
  });
});
