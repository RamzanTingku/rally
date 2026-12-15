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

describe.runIf(() => available)("guests and RSVPs (FR-6.6)", () => {
  it("imports a guest list, takes RSVPs by each guest's link and counts them", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const pub = contextHeaders();
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, headers = as) =>
      app.inject({ method, url: `/v1${url}`, headers, ...(payload ? { payload } : {}) });
    const ev = (
      await call("POST", "/events", {
        name: "Holud night",
        type: "wedding",
        clientName: "Nusrat",
        startDate: "2027-02-12",
      })
    ).json();

    expect(
      (await call("POST", `/events/${ev.id}/guests`, { name: "Karim Uncle", group: "Groom's side", plusOnes: 1 }))
        .statusCode,
    ).toBe(201);
    const imported = (
      await call("POST", `/events/${ev.id}/guests/import`, {
        text: "Shila Akter, 01711-000111, Bride's side\nTanvir\t01811000222\n\nRumi, Office",
        group: "Bride's side",
      })
    ).json();
    expect(imported).toEqual({ added: 3, skipped: 0 });
    const list = async () => (await call("GET", `/events/${ev.id}/guests`)).json();
    const { guests, counts } = await list();
    expect(counts).toEqual({ pending: 4, yes: 0, no: 0, maybe: 0, attending: 0 });
    expect(
      guests.map((g: { name: string; group: string | null; phone: string | null }) => [g.name, g.group, g.phone]),
    ).toEqual([
      ["Shila Akter", "Bride's side", "01711000111"],
      ["Tanvir", "Bride's side", "01811000222"],
      ["Karim Uncle", "Groom's side", null],
      ["Rumi", "Office", null],
    ]);

    // The guest answers from their own link, with no sign-in.
    const shila = guests[0];
    const invite = (await call("GET", `/public/rsvp/${shila.token}`, undefined, pub)).json();
    expect(invite).toMatchObject({
      tenantId,
      guestName: "Shila Akter",
      eventName: "Holud night",
      startDate: "2027-02-12",
      rsvp: "pending",
    });
    const answered = (
      await call("POST", `/public/rsvp/${shila.token}`, { rsvp: "yes", plusOnes: 2, notes: "Vegetarian" }, pub)
    ).json();
    expect(answered).toMatchObject({ rsvp: "yes", plusOnes: 2, notes: "Vegetarian" });
    expect((await call("GET", "/public/rsvp/not-a-real-token-at-all-000", undefined, pub)).statusCode).toBe(404);

    // The planner records one by hand; counts follow.
    expect((await call("PUT", `/guests/${guests[2].id}`, { rsvp: "yes" })).statusCode).toBe(204);
    expect((await call("PUT", `/guests/${guests[3].id}`, { rsvp: "no" })).statusCode).toBe(204);
    const after = await list();
    expect(after.counts).toEqual({ pending: 1, yes: 2, no: 1, maybe: 0, attending: 5 });
    expect(after.guests[0].respondedAt).not.toBeNull();

    // Another agency sees and changes nothing; removing a guest works.
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect((await call("GET", `/events/${ev.id}/guests`, undefined, other)).json().guests).toEqual([]);
    expect((await call("PUT", `/guests/${guests[1].id}`, { rsvp: "yes" }, other)).statusCode).toBe(404);
    expect((await call("POST", `/events/${ev.id}/guests`, { name: "x" }, other)).statusCode).toBe(404);
    expect((await call("DELETE", `/guests/${guests[3].id}`)).statusCode).toBe(204);
    expect((await list()).guests).toHaveLength(3);
    await app.close();
  });
});

describe.runIf(() => available)("event templates (FR-6.2)", () => {
  it("the wedding template adds 3 days of sessions and tasks counted from each day", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const call = (method: "GET" | "POST", url: string, payload?: object, headers = as) =>
      app.inject({ method, url: `/v1${url}`, headers, ...(payload ? { payload } : {}) });
    const list = (await call("GET", "/event-templates")).json().templates;
    expect(list.map((t: { id: string }) => t.id)).toEqual(["wedding", "corporate", "conference", "tour"]);
    expect(list[0]).toMatchObject({ days: ["Gaye holud", "Biye", "Bou-bhat"], sessions: 11, tasks: 7 });

    const undated = (await call("POST", "/events", { name: "Rina & Arif", type: "wedding", clientName: "Rina" })).json()
      .id;
    expect((await call("POST", `/events/${undated}/template`, { template: "wedding" })).json().detail).toBe(
      "Set the event's start date first",
    );
    const ev = (
      await call("POST", "/events", {
        name: "Rina & Arif",
        type: "wedding",
        clientName: "Rina",
        startDate: "2027-02-10",
      })
    ).json().id;
    const r = await call("POST", `/events/${ev}/template`, { template: "wedding" });
    expect([r.statusCode, r.json()]).toEqual([201, { sessions: 11, tasks: 7, endDate: "2027-02-12" }]);
    expect((await call("POST", `/events/${ev}/template`, { template: "wedding" })).statusCode).toBe(409);
    expect((await call("POST", `/events/${ev}/template`, { template: "party" })).statusCode).toBe(400);

    const items = (await call("GET", `/events/${ev}/agenda`)).json().items as {
      day: string;
      title: string;
      start: string;
      conflicts: unknown[];
    }[];
    expect(new Set(items.map((i) => i.day))).toEqual(new Set(["2027-02-10", "2027-02-11", "2027-02-12"]));
    expect(items.find((i) => i.title === "Wedding (akd)")).toMatchObject({ day: "2027-02-11", start: "18:30" });
    expect(items.every((i) => i.conflicts.length === 0)).toBe(true);
    const tasks = (await call("GET", `/events/${ev}/tasks`)).json().tasks as { title: string; dueDate: string }[];
    expect(tasks).toHaveLength(6 + 7); // the wedding checklist every event starts with, plus the template's
    expect(tasks.find((t) => t.title === "Send invitation cards")?.dueDate).toBe("2026-12-27"); // 45 days before the holud
    expect(tasks.find((t) => t.title === "Final guest count for the biye dinner")?.dueDate).toBe("2027-02-08"); // 3 before the biye
    expect(tasks.find((t) => t.title === "Check the reception stage décor")?.dueDate).toBe("2027-02-11");
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect((await call("POST", `/events/${ev}/template`, { template: "tour" }, other)).statusCode).toBe(404);
    await app.close();
  });
});

describe.runIf(() => available)("ticket types (FR-6.7)", () => {
  it("stops sales at the quantity, outside the window and over the per-order limit", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, headers = as) =>
      app.inject({ method, url: `/v1${url}`, headers, ...(payload ? { payload } : {}) });
    const ev = (await call("POST", "/events", { name: "Tech meetup", type: "conference", clientName: "Dev BD" })).json()
      .id;
    const hour = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    const add = async (body: object) => {
      const r = await call("POST", `/events/${ev}/ticket-types`, body);
      expect(r.statusCode, r.body).toBe(201);
      return r.json().id as string;
    };
    const free = await add({ name: "Student", priceMinor: 0, quantity: 3, perOrderLimit: 2 });
    const early = await add({ name: "Early bird", priceMinor: 50_000, quantity: 100, salesEnd: hour(-1) });
    const vip = await add({ name: "VIP", priceMinor: 500_000, quantity: 10, salesStart: hour(24) });
    expect(
      (
        await call("POST", `/events/${ev}/ticket-types`, {
          name: "x",
          priceMinor: 0,
          quantity: 1,
          salesStart: hour(2),
          salesEnd: hour(1),
        })
      ).statusCode,
    ).toBe(400);

    const hold = (id: string, quantity: number) => call("POST", `/ticket-types/${id}/holds`, { quantity });
    expect((await hold(free, 2)).json()).toEqual({ held: 2, available: 1 });
    expect((await hold(free, 2)).json().detail).toBe("Only 1 left");
    expect((await hold(free, 3)).json().detail).toBe("At most 2 per order");
    expect((await hold(free, 1)).statusCode).toBe(201);
    expect((await hold(free, 1)).json().detail).toBe("Sold out");
    expect((await hold(early, 1)).json().detail).toBe("Ticket sales have ended");
    expect((await hold(vip, 1)).json().detail).toBe("Ticket sales haven't started yet");

    const list = (await call("GET", `/events/${ev}/ticket-types`)).json().ticketTypes;
    expect(list.map((t: { name: string; state: string; available: number }) => [t.name, t.state, t.available])).toEqual(
      [
        ["Student", "sold-out", 0],
        ["Early bird", "ended", 100],
        ["VIP", "not-yet", 10],
      ],
    );
    // The quantity can't drop below what's taken; a type with holds can't be removed.
    expect(
      (await call("PUT", `/ticket-types/${free}`, { name: "Student", priceMinor: 0, quantity: 2 })).statusCode,
    ).toBe(409);
    expect(
      (await call("PUT", `/ticket-types/${free}`, { name: "Student", priceMinor: 0, quantity: 5 })).statusCode,
    ).toBe(204);
    expect((await call("DELETE", `/ticket-types/${free}`)).statusCode).toBe(409);
    expect((await call("DELETE", `/ticket-types/${vip}`)).statusCode).toBe(204);
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect((await call("GET", `/events/${ev}/ticket-types`, undefined, other)).json().ticketTypes).toEqual([]);
    expect((await call("POST", `/ticket-types/${early}/holds`, { quantity: 1 }, other)).statusCode).toBe(404);
    await app.close();
  });
});

describe.runIf(() => available)("agenda builder (FR-6.3)", () => {
  it("flags overlaps at one place and staff booked at two events, and still saves", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, headers = as) =>
      app.inject({ method, url: `/v1${url}`, headers, ...(payload ? { payload } : {}) });
    const newEvent = async (name: string) =>
      (await call("POST", "/events", { name, type: "wedding", clientName: "Nusrat", startDate: "2027-02-12" })).json()
        .id;
    const holud = await newEvent("Holud night");
    const dinner = await newEvent("Office dinner");
    const rahim = ulid();
    const add = async (eventId: string, body: object) => {
      const r = await call("POST", `/events/${eventId}/agenda`, { day: "2027-02-12", ...body });
      expect(r.statusCode, r.body).toBe(201);
      return r.json().id as string;
    };
    const stage = await add(holud, {
      title: "Stage entry",
      start: "18:00",
      end: "19:00",
      place: "Main hall",
      staff: [rahim],
    });
    const dance = await add(holud, { title: "Dance", start: "18:30", end: "20:00", place: " main HALL " });
    await add(holud, { title: "Dinner", start: "20:00", end: "21:30", place: "Main hall" });
    await add(dinner, { title: "Welcome", start: "18:45", end: "19:15", place: "Lobby", staff: [rahim] });
    const bad = await call("POST", `/events/${holud}/agenda`, {
      title: "x",
      day: "2027-02-12",
      start: "19:00",
      end: "18:00",
    });
    expect(bad.statusCode).toBe(400);

    const items = async () => (await call("GET", `/events/${holud}/agenda`)).json().items;
    const first = await items();
    expect(first.map((i: { title: string; start: string; end: string }) => `${i.title} ${i.start}-${i.end}`)).toEqual([
      "Stage entry 18:00-19:00",
      "Dance 18:30-20:00",
      "Dinner 20:00-21:30",
    ]);
    // Stage entry clashes with Dance (same hall) and Rahim is at the other event's Welcome.
    expect(first[0].conflicts).toEqual([
      { kind: "overlap", withId: dance, withTitle: "Dance", withEvent: null, withTime: "18:30–20:00", userId: null },
      {
        kind: "staff",
        withId: expect.any(String),
        withTitle: "Welcome",
        withEvent: "Office dinner",
        withTime: "18:45–19:15",
        userId: rahim,
      },
    ]);
    // Back to back is fine.
    expect(first[2].conflicts).toEqual([]);

    // Move Dance after the stage entry; a move that ends before it starts changes nothing.
    expect((await call("PUT", `/agenda/${dance}`, { start: "19:00" })).statusCode).toBe(204);
    expect((await call("PUT", `/agenda/${dance}`, { end: "18:00" })).statusCode).toBe(400);
    const moved = await items();
    expect(moved[1]).toMatchObject({ title: "Dance", start: "19:00", end: "20:00", conflicts: [] });
    expect(moved[0].conflicts.map((c: { kind: string }) => c.kind)).toEqual(["staff"]);
    expect((await call("PUT", `/agenda/${stage}`, { staff: [] })).statusCode).toBe(204);
    expect((await items())[0].conflicts).toEqual([]);

    // Another agency sees nothing and changes nothing.
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect((await call("GET", `/events/${holud}/agenda`, undefined, other)).json().items).toEqual([]);
    expect((await call("PUT", `/agenda/${dance}`, { start: "10:00" }, other)).statusCode).toBe(404);
    expect((await call("DELETE", `/agenda/${dance}`)).statusCode).toBe(204);
    expect(await items()).toHaveLength(2);
    await app.close();
  });
});

describe.runIf(() => available)("vendor bills (FR-7.5)", () => {
  it("takes part payments, shows what is owed by age and tells the money service", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const call = (method: "GET" | "POST" | "PUT", url: string, payload?: object, headers = as) =>
      app.inject({ method, url: `/v1${url}`, headers, ...(payload ? { payload } : {}) });
    const ev = (
      await call("POST", "/events", {
        name: "Office dinner",
        type: "corporate",
        clientName: "Acme",
        startDate: "2026-11-20",
      })
    ).json();
    const vendor = (await call("POST", "/vendors", { name: "Dhaka Kitchen", category: "catering" })).json();
    const booking = (
      await call("POST", `/events/${ev.id}/bookings`, {
        vendorId: vendor.id,
        service: "Dinner for 80",
        amountMinor: 5_000_000,
      })
    ).json();
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000 + 6 * 3_600_000).toISOString().slice(0, 10);

    const late = (
      await call("POST", "/bills", {
        bookingId: booking.id,
        reference: "DK-17",
        amountMinor: 5_000_000,
        dueDate: day(-40),
      })
    ).json();
    await call("POST", "/bills", { bookingId: booking.id, amountMinor: 1_000_000, dueDate: day(10) });
    expect((await call("POST", "/bills", { bookingId: ulid(), amountMinor: 1, dueDate: day(1) })).statusCode).toBe(404);

    // A part payment lowers the balance; paying more than is owed is refused.
    const pay = (amountMinor: number) =>
      call("POST", `/bills/${late.id}/payments`, { amountMinor, method: "bkash", paidOn: day(0) });
    const first = await pay(3_000_000);
    expect(first.statusCode, first.body).toBe(201);
    expect((await pay(2_500_000)).statusCode).toBe(409);

    const all = (await call("GET", "/bills")).json();
    expect(
      all.bills.map((b: { status: string; balanceMinor: number; daysLate: number }) => [
        b.status,
        b.balanceMinor,
        b.daysLate,
      ]),
    ).toEqual([
      ["overdue", 2_000_000, 40],
      ["due", 1_000_000, 0],
    ]);
    expect(all.bills[0]).toMatchObject({
      vendorName: "Dhaka Kitchen",
      eventName: "Office dinner",
      what: "Dinner for 80",
      reference: "DK-17",
      currency: "BDT",
    });
    expect(all.bills[0].payments).toEqual([{ amountMinor: 3_000_000, method: "bkash", paidOn: day(0) }]);
    expect(all.aging).toEqual([
      {
        currency: "BDT",
        notYetDue: 1_000_000,
        late1to30: 0,
        late31to60: 2_000_000,
        late61to90: 0,
        lateOver90: 0,
        totalMinor: 3_000_000,
      },
    ]);

    // The money service hears about the payment, to record it as the event's expense.
    const { rows } = await pool.query(
      "SELECT envelope->'data' AS data FROM outbox WHERE type = 'bill.paid' AND envelope->>'tenantId' = $1",
      [tenantId],
    );
    expect(rows.map((r) => r.data)).toMatchObject([
      {
        eventId: ev.id,
        vendorName: "Dhaka Kitchen",
        description: "Dinner for 80 (bill DK-17)",
        amount: { amountMinor: 3_000_000, currency: "BDT" },
      },
    ]);

    // Paid in full, it leaves the open list; another agency sees nothing and can't pay.
    expect((await pay(2_000_000)).statusCode).toBe(201);
    expect((await call("GET", "/bills?open=1")).json().bills).toHaveLength(1);
    expect((await call("GET", `/bills?eventId=${ev.id}`)).json().bills[0].status).toBe("paid");
    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect((await call("GET", "/bills", undefined, other)).json().bills).toEqual([]);
    expect(
      (await call("POST", `/bills/${late.id}/payments`, { amountMinor: 1, method: "cash", paidOn: day(0) }, other))
        .statusCode,
    ).toBe(404);
    await app.close();
  });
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
        vatMinor: 6_337_500,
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
      vatMinor: 6_337_500,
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
    // FR-7.3: each booking is a purchase order with the next number in the agency, even when made at once.
    expect([b1.po, b2.po]).toEqual(["PO-0001", "PO-0002"]);
    const burst = await Promise.all(
      [1, 2, 3, 4].map(
        async (n) =>
          (
            await call("POST", `/events/${eventId}/bookings`, {
              vendorId: decor.id,
              service: `Lights ${n}`,
              amountMinor: 1,
            })
          ).json().po,
      ),
    );
    expect(burst.sort()).toEqual(["PO-0003", "PO-0004", "PO-0005", "PO-0006"]);
    await pool.query("DELETE FROM vendor_bookings WHERE service LIKE 'Lights %'");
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

describe.runIf(() => available)("plan limit: active events (FR-1.2)", () => {
  it("stops a new event past the plan's active events with a 402; closing one makes room", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const created = service.handlers!.find((h) => h.event.type === "tenant.created")!;
    const c = await pool.connect();
    try {
      await created.handle(
        {
          id: ulid(),
          type: "tenant.created",
          tenantId,
          occurredAt: new Date().toISOString(),
          data: {
            tenantId,
            slug: "plan-test",
            ownerEmail: "owner@example.test",
            businessType: "wedding",
            plan: "starter",
          },
        } as never,
        c,
      );
    } finally {
      c.release();
    }
    const add = (name: string) =>
      app.inject({
        method: "POST",
        url: "/v1/events",
        headers: as,
        payload: { name, type: "corporate", clientName: "Acme" },
      });
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await add(`Event ${i}`)).json().id);
    const refused = await add("One too many");
    expect(refused.statusCode).toBe(402);
    expect(refused.json().detail).toMatch(/starter plan runs 5 events at a time/);
    await pool.query("UPDATE events SET status = 'completed' WHERE id = $1", [ids[0]]);
    expect((await add("Now there's room")).statusCode).toBe(201);
    await app.close();
  });
});

describe.runIf(() => available)("event documents (FR-6.5)", () => {
  it("signs an upload limited to type and size, records it, shares it by flag, and keeps agencies apart", async () => {
    const env = {
      ...process.env,
      S3_BUCKET: "rally-files",
      S3_ENDPOINT: "http://127.0.0.1:9000",
      S3_ACCESS_KEY_ID: "test-key",
      S3_SECRET_ACCESS_KEY: "test-secret",
    };
    const { app, contextHeaders } = await testService(service, { pool, env });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object, headers = as) =>
      app.inject({ method, url: `/v1${url}`, headers, ...(payload ? { payload } : {}) });
    const ev = (await call("POST", "/events", { name: "Rina & Arif", type: "wedding", clientName: "Rina" })).json().id;
    const pdf = { name: "Venue contract.pdf", contentType: "application/pdf", size: 120_000 };

    expect(
      (await call("POST", `/events/${ev}/documents/uploads`, { ...pdf, contentType: "application/zip" })).statusCode,
    ).toBe(400);
    expect((await call("POST", `/events/${ev}/documents/uploads`, { ...pdf, size: 21 * 1024 * 1024 })).statusCode).toBe(
      400,
    );
    const ticket = (await call("POST", `/events/${ev}/documents/uploads`, pdf)).json();
    expect(ticket.key).toMatch(new RegExp(`^t:${tenantId}/event-document/[0-9A-Z]{26}\\.pdf$`));
    expect(ticket.headers).toEqual({ "content-type": "application/pdf", "content-length": "120000" });
    expect(ticket.url).toContain("X-Amz-Signature=");

    // Another agency's key can't be claimed.
    expect(
      (await call("POST", `/events/${ev}/documents`, { ...pdf, key: `t:${ulid()}/event-document/x.pdf` })).statusCode,
    ).toBe(400);
    const doc = await call("POST", `/events/${ev}/documents`, { ...pdf, key: ticket.key });
    expect(doc.statusCode).toBe(201);
    expect(doc.json()).toMatchObject({ name: "Venue contract.pdf", sharedWithClient: false, sharedBookingIds: [] });
    expect((await call("POST", `/events/${ev}/documents`, { ...pdf, key: ticket.key })).statusCode).toBe(409);
    const id = doc.json().id;

    // Share with the client and the caterer booked for this event, not with a stranger's booking.
    const vendor = (await call("POST", "/vendors", { name: "Dhaka Kitchen", category: "catering" })).json();
    const booking = (
      await call("POST", `/events/${ev}/bookings`, {
        vendorId: vendor.id,
        service: "Dinner for 80",
        amountMinor: 5_000_000,
      })
    ).json();
    expect((await call("PATCH", `/events/${ev}/documents/${id}`, { sharedBookingIds: [ulid()] })).statusCode).toBe(400);
    const shared = await call("PATCH", `/events/${ev}/documents/${id}`, {
      sharedWithClient: true,
      sharedBookingIds: [booking.id],
    });
    expect(shared.json()).toMatchObject({ sharedWithClient: true, sharedBookingIds: [booking.id] });

    const download = (await call("GET", `/events/${ev}/documents/${id}/download`)).json();
    expect(download.url).toContain(encodeURIComponent(ticket.key).replace(/%2F/g, "/"));
    expect(download.url).toContain("Venue%20contract.pdf");

    // The client's booking page (from the quote's private link) sees only what is shared with the client.
    const quoteId = ulid();
    await pool.query("UPDATE events SET quote_id = $1 WHERE id = $2", [quoteId, ev]);
    const pub = contextHeaders();
    const second = (
      await call("POST", `/events/${ev}/documents/uploads`, { ...pdf, name: "Internal costs.pdf" })
    ).json();
    const internal = (
      await call("POST", `/events/${ev}/documents`, { ...pdf, name: "Internal costs.pdf", key: second.key })
    ).json();
    const forClient = (await call("GET", `/public/documents?quote=${quoteId}`, undefined, pub)).json().documents;
    expect(forClient).toEqual([
      expect.objectContaining({ id, name: "Venue contract.pdf", contentType: "application/pdf" }),
    ]);
    const link = await call("GET", `/public/documents/${id}/download?quote=${quoteId}`, undefined, pub);
    expect(link.json().url).toContain("Venue%20contract.pdf");
    expect(
      (await call("GET", `/public/documents/${internal.id}/download?quote=${quoteId}`, undefined, pub)).statusCode,
    ).toBe(404);
    expect((await call("GET", `/public/documents/${id}/download?quote=${ulid()}`, undefined, pub)).statusCode).toBe(
      404,
    );
    await call("DELETE", `/events/${ev}/documents/${internal.id}`);
    // …and the event's plan, without who is working each session.
    await call("POST", `/events/${ev}/agenda`, {
      day: "2027-02-12",
      title: "Holud",
      start: "18:00",
      end: "21:00",
      place: "Lawn",
      staff: [ulid()],
    });
    const plan = (await call("GET", `/public/agenda?quote=${quoteId}`, undefined, pub)).json().items;
    expect(plan).toEqual([{ title: "Holud", day: "2027-02-12", startMin: 1080, endMin: 1260, place: "Lawn" }]);
    expect((await call("GET", `/public/agenda?quote=${ulid()}`, undefined, pub)).json().items).toEqual([]);

    const other = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect((await call("GET", `/events/${ev}/documents`, undefined, other)).statusCode).toBe(404);
    expect((await call("GET", `/events/${ev}/documents/${id}/download`, undefined, other)).statusCode).toBe(404);
    expect((await call("GET", `/events/${ev}/documents`)).json().documents).toHaveLength(1);
    expect((await call("DELETE", `/events/${ev}/documents/${id}`)).statusCode).toBe(204);
    expect((await call("GET", `/events/${ev}/documents`)).json().documents).toHaveLength(0);
    await app.close();
  });

  it("says so plainly when file storage isn't set up", async () => {
    const { app, contextHeaders } = await testService(service, { pool, env: { ...process.env, S3_BUCKET: "" } });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const ev = (
      await app.inject({
        method: "POST",
        url: "/v1/events",
        headers: as,
        payload: { name: "X", type: "other", clientName: "Y" },
      })
    ).json().id;
    const res = await app.inject({
      method: "POST",
      url: `/v1/events/${ev}/documents/uploads`,
      headers: as,
      payload: { name: "a.pdf", contentType: "application/pdf", size: 10 },
    });
    expect(res.statusCode).toBe(502);
    expect(res.json().detail).toBe("File storage isn't set up on this Rally server");
    await app.close();
  });
});
