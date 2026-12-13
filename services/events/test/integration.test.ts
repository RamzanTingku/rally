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

describe.runIf(() => available)("budget alerts (FR-11.3)", () => {
  it("warns once at 80% and once at 100% of the budget", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const created = (
      await app.inject({
        method: "POST",
        url: "/v1/events",
        headers: as,
        payload: { name: "Budget test", type: "corporate", clientName: "Acme", budgetMinor: 100_000 },
      })
    ).json();
    expect(created).toMatchObject({ budgetMinor: 100_000, budgetAlerts: [] });
    const alertOnSpend = service.handlers!.find((h) => h.event.type === "expense.recorded")!;
    const spend = async (amountMinor: number, currency = "BDT") => {
      const c = await pool.connect();
      try {
        await alertOnSpend.handle(
          { tenantId, data: { expenseId: ulid(), eventId: created.id, spent: { amountMinor, currency } } } as never,
          c,
        );
      } finally {
        c.release();
      }
      return (await app.inject({ method: "GET", url: `/v1/events/${created.id}`, headers: as })).json();
    };
    expect((await spend(79_999)).budgetAlerts).toEqual([]);
    expect((await spend(90_000, "USD")).budgetAlerts).toEqual([]);
    expect((await spend(80_000)).budgetAlerts).toMatchObject([{ threshold: 80, spentMinor: 80_000 }]);
    expect((await spend(95_000)).budgetAlerts).toHaveLength(1);
    const over = await spend(120_000);
    expect(over.budgetAlerts).toMatchObject([
      { threshold: 80, spentMinor: 80_000 },
      { threshold: 100, spentMinor: 120_000, budgetMinor: 100_000 },
    ]);
    expect((await spend(150_000)).budgetAlerts).toHaveLength(2);

    // The recent list shows the event once, at its highest threshold; another agency sees nothing.
    const recent = (await app.inject({ method: "GET", url: "/v1/events/budget-alerts", headers: as })).json();
    expect(recent.alerts).toMatchObject([{ eventId: created.id, eventName: "Budget test", threshold: 100 }]);
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect(
      (await app.inject({ method: "GET", url: "/v1/events/budget-alerts", headers: other })).json().alerts,
    ).toEqual([]);

    // The budget can be raised by hand, and saving without it leaves it alone.
    const put = (body: object) =>
      app.inject({
        method: "PUT",
        url: `/v1/events/${created.id}`,
        headers: as,
        payload: { name: "Budget test", type: "corporate", clientName: "Acme", ...body },
      });
    const raised = (await put({ budgetMinor: 200_000, version: over.version })).json();
    expect(raised.budgetMinor).toBe(200_000);
    expect((await put({ guests: 10, version: raised.version })).json().budgetMinor).toBe(200_000);
    await app.close();
  });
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

describe.runIf(() => available)("event checklist (FR-6.4)", () => {
  it("a new event starts with its type's checklist, dated from the event; tasks tick off and move with the event", async () => {
    const { eventStore } = await import("../src/db/events.js");
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const id = (await eventStore(pool).create(tenantId, {
      name: "Rahman wedding",
      type: "wedding",
      startDate: "2027-02-14",
      endDate: null,
      venue: null,
      clientName: "Rahman",
      clientPhone: null,
      clientEmail: null,
      guests: 300,
      notes: null,
      currency: "BDT",
    }))!;
    const list = async () =>
      (await app.inject({ method: "GET", url: `/v1/events/${id}/tasks`, headers: as })).json().tasks;
    const tasks = await list();
    expect(tasks).toHaveLength(6);
    expect(tasks[0]).toMatchObject({
      title: "Confirm the venue booking",
      dueDate: "2026-12-16",
      done: false,
      eventName: "Rahman wedding",
    });

    const added = await app.inject({
      method: "POST",
      url: `/v1/events/${id}/tasks`,
      headers: as,
      payload: { title: "Order the cake", dueDate: "2027-02-10" },
    });
    expect(added.statusCode).toBe(201);
    const tick = await app.inject({
      method: "PUT",
      url: `/v1/events/${id}/tasks/${tasks[0].id}`,
      headers: as,
      payload: { done: true },
    });
    expect(tick.json()).toMatchObject({ done: true, dueDate: "2026-12-16" });

    // Moving the event moves the checklist's dated tasks, but not the fixed one.
    await pool.query("UPDATE events SET start_date = '2027-03-14' WHERE id = $1", [id]);
    const after = await list();
    expect(after[1]).toMatchObject({ title: "Book decor, catering and photography", dueDate: "2027-01-28" });
    expect(after.at(-1)).toMatchObject({ title: "Order the cake", dueDate: "2027-02-10" });

    await app.inject({ method: "DELETE", url: `/v1/events/${id}/tasks/${added.json().id}`, headers: as });
    expect(await list()).toHaveLength(6);
    const due = (await app.inject({ method: "GET", url: "/v1/events/tasks/due", headers: as })).json().tasks;
    expect(due.every((t: { done: boolean }) => !t.done)).toBe(true);
    await app.close();
  });
});

describe.runIf(() => available)("vendors and bookings (FR-7.1, FR-7.2)", () => {
  it("adds vendors, books them for an event, confirms and cancels; totals leave out cancelled", async () => {
    const { eventStore } = await import("../src/db/events.js");
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
      app.inject({ method, url: `/v1${url}`, headers: as, ...(payload ? { payload } : {}) });
    const eventId = (await eventStore(pool).create(tenantId, {
      name: "Corporate gala",
      type: "corporate",
      startDate: "2027-04-01",
      endDate: null,
      venue: null,
      clientName: "Acme",
      clientPhone: null,
      clientEmail: null,
      guests: 200,
      notes: null,
      currency: "BDT",
    }))!;
    const cater = (
      await call("POST", "/vendors", { name: "Dhaka Kitchen", category: "catering", phone: "01711000000" })
    ).json();
    const decor = (await call("POST", "/vendors", { name: "Bloom Decor", category: "decor" })).json();
    expect((await call("GET", "/vendors")).json().vendors.map((v: { name: string }) => v.name)).toEqual([
      "Bloom Decor",
      "Dhaka Kitchen",
    ]);

    const b1 = (
      await call("POST", `/events/${eventId}/bookings`, {
        vendorId: cater.id,
        service: "Dinner for 200",
        amountMinor: 20_000_000,
      })
    ).json();
    const b2 = (
      await call("POST", `/events/${eventId}/bookings`, {
        vendorId: decor.id,
        service: "Stage",
        amountMinor: 5_000_000,
      })
    ).json();
    expect(b1).toMatchObject({ vendorName: "Dhaka Kitchen", status: "requested", amountMinor: 20_000_000 });
    expect((await call("PUT", `/bookings/${b1.id}`, { status: "confirmed" })).statusCode).toBe(204);
    expect((await call("PUT", `/bookings/${b2.id}`, { status: "cancelled" })).statusCode).toBe(204);
    const list = (await call("GET", `/events/${eventId}/bookings`)).json();
    expect(list.totalMinor).toBe(20_000_000);
    expect(list.bookings[0].status).toBe("confirmed");
    expect((await call("GET", "/vendors?category=catering")).json().vendors[0].bookings).toBe(1);

    // FR-7.6: rate the vendor after the event; the directory shows the average of both scores.
    expect((await call("GET", "/vendors?category=catering")).json().vendors[0]).toMatchObject({
      rating: null,
      ratings: 0,
    });
    expect((await call("PUT", `/bookings/${b1.id}`, { quality: 5 })).statusCode).toBe(400);
    expect((await call("PUT", `/bookings/${b1.id}`, { quality: 6, onTime: 4 })).statusCode).toBe(400);
    expect((await call("PUT", `/bookings/${b1.id}`, { quality: 5, onTime: 4 })).statusCode).toBe(204);
    expect((await call("GET", `/events/${eventId}/bookings`)).json().bookings[0]).toMatchObject({
      quality: 5,
      onTime: 4,
    });
    expect((await call("GET", "/vendors?category=catering")).json().vendors[0]).toMatchObject({
      rating: 4.5,
      ratings: 1,
    });

    // Another agency's vendor can't be booked; an archived vendor leaves the directory.
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect((await app.inject({ method: "GET", url: "/v1/vendors", headers: other })).json().vendors).toHaveLength(0);
    await call("DELETE", `/vendors/${decor.id}`);
    expect((await call("GET", "/vendors")).json().vendors).toHaveLength(1);
    expect(
      (await call("POST", `/events/${eventId}/bookings`, { vendorId: decor.id, service: "x", amountMinor: 1 }))
        .statusCode,
    ).toBe(404);
    await app.close();
  });
});
