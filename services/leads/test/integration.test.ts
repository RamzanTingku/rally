import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import { ensureBusTables, migrateWithLock } from "@rally/service-kit";
import { createPool, type DbPool } from "@rally/service-kit/db";
import { testService } from "@rally/service-kit/testing";
import type { Ai, AiRequest } from "@rally/service-kit";
import { leadsService, service } from "../src/service.js";
import { normalisePhone } from "../src/submissions.js";
import { SPAM_LIMITS } from "../src/routes.js";

// Runs against the local Docker Postgres as the superuser, in a throwaway database. Skipped without it.
const ADMIN = process.env.TEST_PG_URL ?? "postgres://rally:rally-root@127.0.0.1:5432/rally";
const DB = "rally_leads_test";
let pool: DbPool;
let available = false;

beforeAll(async () => {
  const admin = createPool(ADMIN, { max: 1 });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${DB}`);
  } catch (e) {
    console.warn(`leads tests skipped: local Postgres not reachable (${(e as Error).message})`);
    return;
  } finally {
    await admin.end();
  }
  const url = new URL(ADMIN);
  url.pathname = `/${DB}`;
  pool = createPool(url.toString(), { max: 5 });
  await migrateWithLock(pool, { folder: new URL("../drizzle", import.meta.url), service: "leads" });
  await ensureBusTables(pool);
  available = true;
});
afterAll(async () => {
  await pool?.end();
});

async function newAgency() {
  const tenantId = ulid();
  const client = await pool.connect();
  try {
    const event = { data: { tenantId, slug: "x", ownerEmail: "o@x.test", businessType: "events", plan: "pro" } };
    await service.handlers![0]!.handle(event as never, client);
    await service.handlers![0]!.handle(event as never, client); // twice: still one form
  } finally {
    client.release();
  }
  return tenantId;
}

describe("phone numbers without a code (FR-3.4)", () => {
  it("reads local and international Bangladeshi formats as one E.164 number", () => {
    for (const p of ["01712-345678", "+880 1712 345678", "8801712345678", "01712345678"]) {
      expect(normalisePhone(p)).toBe("+8801712345678");
    }
    expect(() => normalisePhone("12345")).toThrow(/mobile number/);
  });

  it("accepts Bangla digits and refuses a landline with a clear reason", () => {
    expect(normalisePhone("০১৭১২-৩৪৫৬৭৮")).toBe("+8801712345678");
    expect(normalisePhone("+44 7911 123456")).toBe("+447911123456");
    let reason = "";
    try {
      normalisePhone("02-9876543");
    } catch (e) {
      reason = JSON.stringify(e);
    }
    expect(reason).toMatch(/looks like a landline/);
  });
});

describe.runIf(() => available)("enquiry form to inbox (FR-3.4, TDD §14.2)", () => {
  it("stops new leads at the plan's monthly limit with a 402, and follows plan changes (FR-1.2)", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = await newAgency();
    const send = (phone: string) =>
      app.inject({
        method: "POST",
        url: `/v1/public/forms/${tenantId}/enquiry/submissions`,
        headers: contextHeaders(),
        payload: {
          answers: {
            name: "Plan Test",
            phone,
            eventType: "wedding",
            eventDate: "2027-02-14",
            guests: "100",
            email: "",
          },
          consent: true,
        },
      });
    const planChanged = service.handlers!.find((h) => h.event.type === "tenant.plan-changed")!;
    const setPlan = async (to: string) => {
      const c = await pool.connect();
      try {
        await planChanged.handle(
          {
            id: ulid(),
            type: "tenant.plan-changed",
            tenantId,
            occurredAt: new Date().toISOString(),
            data: { tenantId, from: "pro", to },
          } as never,
          c,
        );
      } finally {
        c.release();
      }
    };
    await setPlan("starter");
    expect((await send("01611000000")).statusCode).toBe(202);
    // Fill the month up to Starter's 300 (copies of that lead, without a form so the spam limits don't count them).
    await pool.query(
      `INSERT INTO leads (id, tenant_id, contact_id, channel, stage, answers)
       SELECT substr(md5(random()::text || g), 1, 26), tenant_id, contact_id, channel, stage, answers
       FROM leads, generate_series(1, 299) g WHERE tenant_id = $1`,
      [tenantId],
    );
    const refused = await send("01611000001");
    expect(refused.statusCode).toBe(402);
    expect(refused.json()).toMatchObject({ type: expect.stringContaining("plan-limit") });
    expect(refused.json().detail).toMatch(/contact them directly/);
    // Moving up to Pro lifts it; existing leads were never touched.
    await setPlan("pro");
    expect((await send("01611000002")).statusCode).toBe(202);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM leads WHERE tenant_id = $1", [tenantId]);
    expect(rows[0].n).toBe(301);
    await app.close();
  }, 20_000);

  it("stops floods from one phone and on one form, without touching other people (FR-3.6)", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = await newAgency();
    const send = (phone: string) =>
      app.inject({
        method: "POST",
        url: `/v1/public/forms/${tenantId}/enquiry/submissions`,
        headers: contextHeaders(),
        payload: {
          answers: {
            name: "Flood Test",
            phone,
            eventType: "wedding",
            eventDate: "2027-02-14",
            guests: "100",
            email: "",
          },
          consent: true,
        },
      });
    for (let i = 0; i < SPAM_LIMITS.perPhonePerHour; i++) expect((await send("01811000000")).statusCode).toBe(202);
    const blocked = await send("+880 1811 000000");
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().detail).toMatch(/try again/);
    // Someone else can still send.
    expect((await send("01811000001")).statusCode).toBe(202);
    // A burst of different phones on one form stops at the per-minute limit.
    let accepted = SPAM_LIMITS.perPhonePerHour + 1;
    for (let i = 2; accepted < SPAM_LIMITS.perFormPerMinute; i++, accepted++)
      expect((await send(`018110000${String(i).padStart(2, "0")}`)).statusCode).toBe(202);
    expect((await send("01911999999")).statusCode).toBe(429);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM leads WHERE tenant_id = $1", [tenantId]);
    expect(rows[0].n).toBe(SPAM_LIMITS.perFormPerMinute);
    await app.close();
  }, 20_000);

  it("turns a submission into a lead with consent, folding phone formats into one contact", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = await newAgency();
    const pub = contextHeaders();
    const url = `/v1/public/forms/${tenantId}/enquiry`;

    const form = await app.inject({ method: "GET", url, headers: pub });
    expect(form.statusCode).toBe(200);
    expect(form.json().fields.map((f: { key: string }) => f.key)).toContain("eventType");

    const send = (answers: Record<string, unknown>, extra: object = {}) =>
      app.inject({
        method: "POST",
        url: `${url}/submissions`,
        headers: pub,
        payload: { answers, consent: true, ...extra },
      });
    const good = {
      name: "Farhana Akter",
      phone: "01712-345678",
      eventType: "wedding",
      eventDate: "2027-02-14",
      guests: "350",
      email: "",
    };

    expect((await send(good, { utm: { source: "facebook" } })).statusCode).toBe(202);
    expect(
      (await send({ ...good, name: "Farhana A.", phone: "+880 1712 345678", eventType: "holud" })).statusCode,
    ).toBe(202);

    // Problems come back per field.
    const bad = await send({ ...good, eventType: "picnic", email: "nope" });
    expect(bad.json().errors).toEqual([
      { path: "email", message: "Enter a valid email" },
      { path: "eventType", message: "Choose one of the options" },
    ]);
    expect((await send({ ...good, phone: "123" })).json().errors).toMatchObject([{ path: "phone" }]);
    const missing = await send({ phone: "01712345678", name: "", eventType: "" });
    expect(
      missing
        .json()
        .errors.map((e: { path: string }) => e.path)
        .sort(),
    ).toEqual(["eventType", "name"]);
    expect((await send(good, { consent: false })).statusCode).toBe(400);
    // A bot fills the hidden field: same answer, nothing stored.
    expect((await send(good, { website: "http://spam.test" })).statusCode).toBe(202);

    const { rows: consent } = await pool.query("SELECT DISTINCT consent_text FROM leads WHERE tenant_id = $1", [
      tenantId,
    ]);
    expect(consent).toEqual([{ consent_text: form.json().consentText.en }]);
    const { rows: contacts } = await pool.query("SELECT phone, name FROM contacts WHERE tenant_id = $1", [tenantId]);
    expect(contacts).toEqual([{ phone: "+8801712345678", name: "Farhana A." }]);
    const { rows: events } = await pool.query("SELECT type FROM outbox WHERE envelope->>'tenantId' = $1", [tenantId]);
    expect(events.map((e) => e.type)).toEqual(["lead.created", "lead.created"]);

    // The agency's inbox lists both, newest first; another agency sees none of them.
    const asOwner = contextHeaders({ userId: ulid(), tenantId });
    const inbox = (await app.inject({ method: "GET", url: "/v1/leads", headers: asOwner })).json().leads;
    expect(inbox).toHaveLength(2);
    expect(inbox[0]).toMatchObject({
      name: "Farhana A.",
      phone: "+8801712345678",
      stage: "new",
      channel: "form",
      formTitle: "Event enquiry",
    });
    expect(inbox[0].answers).toMatchObject({ eventType: "holud" });
    expect(inbox[1].answers).toMatchObject({ guests: 350, eventDate: "2027-02-14" });
    // Where each came from (FR-3.4): the tagged share link, or nothing.
    expect(inbox[1].utm).toEqual({ source: "facebook" });
    expect(inbox[0].utm).toEqual({});
    // Clients: one row per person, however many enquiries they sent.
    const clients = (await app.inject({ method: "GET", url: "/v1/leads/contacts", headers: asOwner })).json().clients;
    expect(clients).toHaveLength(1);
    expect(clients[0]).toMatchObject({ name: "Farhana A.", enquiries: 2, won: 0 });
    expect(
      (await app.inject({ method: "GET", url: "/v1/leads/contacts?q=nobody", headers: asOwner })).json().clients,
    ).toEqual([]);
    // Filters: stage, form and a search over name or phone digits.
    const find = async (query: string) =>
      (await app.inject({ method: "GET", url: `/v1/leads?${query}`, headers: asOwner })).json().leads.length;
    expect(await find("q=farhana")).toBe(2);
    expect(await find("q=01712")).toBe(2);
    expect(await find("q=nobody")).toBe(0);
    expect(await find("stage=new")).toBe(2);
    expect(await find("stage=won")).toBe(0);
    expect(await find(`form=${form.json().id}`)).toBe(2);
    const other = contextHeaders({ userId: ulid(), tenantId: await newAgency() });
    expect((await app.inject({ method: "GET", url: "/v1/leads", headers: other })).json().leads).toEqual([]);
    expect((await app.inject({ method: "GET", url: "/v1/forms", headers: asOwner })).json().forms).toMatchObject([
      { slug: "enquiry", submissions: 2 },
    ]);
    expect((await app.inject({ method: "GET", url: "/v1/leads", headers: pub })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: "GET", url: `/v1/public/forms/${ulid()}/enquiry`, headers: pub })).statusCode,
    ).toBe(404);
    await app.close();
  });
});

describe.runIf(() => available)("pipeline and timeline (FR-3.12, FR-3.13)", () => {
  it("moves a lead through stages, needs a reason for Lost, and records every move", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = await newAgency();
    await app.inject({
      method: "POST",
      url: `/v1/public/forms/${tenantId}/enquiry/submissions`,
      headers: contextHeaders(),
      payload: { answers: { name: "Tanvir Hasan", phone: "01819112233", eventType: "corporate" }, consent: true },
    });
    const userId = ulid();
    const asOwner = contextHeaders({ userId, tenantId });
    const [lead] = (await app.inject({ method: "GET", url: "/v1/leads", headers: asOwner })).json().leads;
    const move = (stage: string, lostReason?: string, headers = asOwner) =>
      app.inject({
        method: "PATCH",
        url: `/v1/leads/${lead.id}/stage`,
        headers,
        payload: { stage, ...(lostReason ? { lostReason } : {}) },
      });

    expect((await move("contacted")).json()).toEqual({ id: lead.id, stage: "contacted", from: "new" });
    expect((await move("quoted")).statusCode).toBe(200);
    const noReason = await move("lost");
    expect(noReason.statusCode).toBe(400);
    expect(noReason.json().errors).toEqual([{ path: "lostReason", message: "Say why it was lost" }]);
    expect((await move("lost", "Chose a cheaper agency")).statusCode).toBe(200);
    expect((await move("picnic")).statusCode).toBe(400);

    const detail = (await app.inject({ method: "GET", url: `/v1/leads/${lead.id}`, headers: asOwner })).json();
    expect(detail).toMatchObject({ name: "Tanvir Hasan", stage: "lost", lostReason: "Chose a cheaper agency" });
    expect(detail.timeline.map((e: { kind: string; data: object }) => [e.kind, e.data])).toEqual([
      ["submitted", { form: "Event enquiry", channel: "form" }],
      ["stage-changed", { from: "new", to: "contacted" }],
      ["stage-changed", { from: "contacted", to: "quoted" }],
      ["stage-changed", { from: "quoted", to: "lost", reason: "Chose a cheaper agency" }],
    ]);
    expect(detail.timeline[1].actorUserId).toBe(userId);

    // Won again clears the reason; another agency can neither see nor move it.
    await move("won");
    expect(
      (await app.inject({ method: "GET", url: `/v1/leads/${lead.id}`, headers: asOwner })).json().lostReason,
    ).toBeNull();
    const other = contextHeaders({ userId: ulid(), tenantId: await newAgency() });
    expect((await move("new", undefined, other)).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/v1/leads/${lead.id}`, headers: other })).statusCode).toBe(404);
    await app.close();
  });
});

describe.runIf(() => available)("duplicate leads and merging (FR-3.14)", () => {
  it("finds the same phone in another format or the same email, and a merge keeps every timeline entry", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = await newAgency();
    const submit = (answers: object) =>
      app.inject({
        method: "POST",
        url: `/v1/public/forms/${tenantId}/enquiry/submissions`,
        headers: contextHeaders(),
        payload: { answers: { eventType: "wedding", ...answers }, consent: true },
      });
    await submit({ name: "Nusrat Jahan", phone: "01711223344", email: "nusrat@example.test" });
    await submit({ name: "Nusrat J.", phone: "+8801711223344" });
    await submit({ name: "Nusrat (office)", phone: "01999887766", email: "NUSRAT@example.test" });
    await submit({ name: "Someone Else", phone: "01555666777" });
    const as = contextHeaders({ userId: ulid(), tenantId });
    const call = (method: "GET" | "POST", url: string, payload?: object, headers = as) =>
      app.inject({ method, url: `/v1${url}`, headers, ...(payload ? { payload } : {}) });
    const leads = (await call("GET", "/leads")).json().leads as { id: string; name: string; phone: string }[];
    expect(leads).toHaveLength(4);
    const byName = (n: string) => leads.find((l) => l.name === n)!.id;
    // Both phone formats are one contact, so these two enquiries share it (newest first).
    const same = leads.filter((l) => l.phone === "+8801711223344").map((l) => l.id);
    expect(same).toHaveLength(2);
    const [newer, older] = same as [string, string];
    const dups = (await call("GET", `/leads/${older}/duplicates`)).json().duplicates;
    expect(dups.map((d: { id: string; reason: string }) => [d.id, d.reason])).toEqual([
      [byName("Nusrat (office)"), "same-email"],
      [newer, "same-phone"],
    ]);
    expect((await call("GET", `/leads/${byName("Someone Else")}/duplicates`)).json().duplicates).toEqual([]);

    // A note on the newer enquiry, then merge it and the office one into the older.
    await call("POST", `/leads/${newer}/notes`, { text: "Wants a date in March" });
    expect((await call("POST", `/leads/${older}/merge`, { from: newer })).statusCode).toBe(204);
    expect((await call("POST", `/leads/${older}/merge`, { from: byName("Nusrat (office)") })).statusCode).toBe(204);
    expect((await call("POST", `/leads/${older}/merge`, { from: newer })).statusCode).toBe(409);
    expect((await call("POST", `/leads/${older}/merge`, { from: older })).statusCode).toBe(400);
    const timeline = (await call("GET", `/leads/${older}`)).json().timeline as {
      kind: string;
      data: Record<string, unknown>;
    }[];
    expect(timeline.filter((e) => e.kind === "submitted")).toHaveLength(3);
    expect(timeline.find((e) => e.kind === "note")?.data.text).toBe("Wants a date in March");
    expect(timeline.filter((e) => e.kind === "merged").map((e) => e.data.name)).toEqual(
      expect.arrayContaining(["Nusrat J.", "Nusrat (office)"]),
    );
    expect(
      (await call("GET", "/leads"))
        .json()
        .leads.map((l: { id: string }) => l.id)
        .sort(),
    ).toEqual([older, byName("Someone Else")].sort());
    expect((await call("GET", `/leads/${older}/duplicates`)).json().duplicates).toEqual([]);
    const other = contextHeaders({ userId: ulid(), tenantId: await newAgency() });
    expect((await call("POST", `/leads/${byName("Someone Else")}/merge`, { from: older }, other)).statusCode).toBe(404);
    await app.close();
  });
});

describe.runIf(() => available)("form settings (FR-3.2)", () => {
  it("closes, schedules, caps and limits a form to one entry per phone, with a friendly reason", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = await newAgency();
    const asOwner = contextHeaders({ userId: ulid(), tenantId });
    const pub = contextHeaders();
    const send = (phone: string) =>
      app.inject({
        method: "POST",
        url: `/v1/public/forms/${tenantId}/enquiry/submissions`,
        headers: pub,
        payload: { answers: { name: "Guest", phone, eventType: "wedding" }, consent: true },
      });
    const page = async () =>
      (await app.inject({ method: "GET", url: `/v1/public/forms/${tenantId}/enquiry`, headers: pub })).json();
    const [form] = (await app.inject({ method: "GET", url: "/v1/forms", headers: asOwner })).json().forms;
    expect(form).toMatchObject({ state: "open", capacity: null, onePerPhone: false, language: "en", submissions: 0 });
    const set = (body: object) =>
      app.inject({ method: "PATCH", url: `/v1/forms/${form.id}`, headers: asOwner, payload: body });

    // One per phone: the same number twice is refused; another number is fine.
    expect((await set({ onePerPhone: true, language: "bn" })).json()).toMatchObject({
      onePerPhone: true,
      language: "bn",
    });
    expect((await send("01711000001")).statusCode).toBe(202);
    const again = await send("+8801711000001");
    expect(again.statusCode).toBe(409);
    expect(again.json().detail).toMatch(/already sent this form/);
    expect((await send("01711000002")).statusCode).toBe(202);

    // Capacity: full at 2 entries.
    expect((await set({ capacity: 2 })).json()).toMatchObject({ state: "full", submissions: 2 });
    expect(await page()).toMatchObject({ state: "full", language: "bn" });
    expect((await send("01711000003")).json().detail).toMatch(/full/);

    // Not open yet, then closed by date, then closed by hand.
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    expect((await set({ capacity: null, opensAt: tomorrow })).json().state).toBe("not-yet");
    expect((await send("01711000004")).json().detail).toMatch(/opens on/);
    expect((await set({ opensAt: null, closesAt: yesterday })).json().state).toBe("closed");
    expect((await set({ closesAt: null })).json().state).toBe("open");
    expect((await set({ status: "closed" })).json().state).toBe("closed");
    expect((await page()).state).toBe("closed");
    expect((await send("01711000005")).json().detail).toMatch(/closed/);

    // Closing before opening is refused; another agency can't touch the form.
    expect((await set({ opensAt: tomorrow, closesAt: yesterday })).statusCode).toBe(400);
    const other = contextHeaders({ userId: ulid(), tenantId: await newAgency() });
    expect(
      (await app.inject({ method: "PATCH", url: `/v1/forms/${form.id}`, headers: other, payload: { status: "open" } }))
        .statusCode,
    ).toBe(404);
    await app.close();
  });
});

describe.runIf(() => available)("reply time (FR-3.18)", () => {
  it("records the first reply on each enquiry and gives the median time to it", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = await newAgency();
    const submit = (name: string, phone: string) =>
      app.inject({
        method: "POST",
        url: `/v1/public/forms/${tenantId}/enquiry/submissions`,
        headers: contextHeaders(),
        payload: { answers: { name, phone, eventType: "wedding" }, consent: true },
      });
    await submit("Answered Fast", "01711000001");
    await submit("Answered Slow", "01711000002");
    await submit("Still Waiting", "01711000003");
    const asOwner = contextHeaders({ userId: ulid(), tenantId });
    const list = async () =>
      (await app.inject({ method: "GET", url: "/v1/leads", headers: asOwner })).json().leads as {
        id: string;
        name: string;
        firstReplyAt: string | null;
      }[];
    const byName = Object.fromEntries((await list()).map((l) => [l.name, l.id]));
    // Pretend the enquiries came in 30 minutes and 3 hours ago.
    await pool.query("UPDATE leads SET created_at = now() - interval '30 minutes' WHERE id = $1", [
      byName["Answered Fast"],
    ]);
    await pool.query("UPDATE leads SET created_at = now() - interval '3 hours' WHERE id = $1", [
      byName["Answered Slow"],
    ]);
    const time = async () =>
      (await app.inject({ method: "GET", url: "/v1/leads/reply-time?days=30", headers: asOwner })).json();
    expect(await time()).toEqual({ days: 30, medianMinutes: null, replied: 0, waiting: 3 });

    // A note is not a reply; moving the enquiry on is.
    await app.inject({
      method: "POST",
      url: `/v1/leads/${byName["Answered Fast"]}/notes`,
      headers: asOwner,
      payload: { text: "Call after lunch" },
    });
    expect((await time()).replied).toBe(0);
    for (const n of ["Answered Fast", "Answered Slow"])
      await app.inject({
        method: "PATCH",
        url: `/v1/leads/${byName[n]}/stage`,
        headers: asOwner,
        payload: { stage: "contacted" },
      });
    const r = await time();
    expect(r).toMatchObject({ days: 30, replied: 2, waiting: 1 });
    expect(r.medianMinutes).toBeGreaterThanOrEqual(104); // (30 min + 180 min) / 2
    expect(r.medianMinutes).toBeLessThanOrEqual(106);
    const after = await list();
    expect(after.find((l) => l.name === "Still Waiting")?.firstReplyAt).toBeNull();
    expect(after.find((l) => l.name === "Answered Fast")?.firstReplyAt).toEqual(expect.any(String));

    // Another agency sees its own numbers only.
    const other = contextHeaders({ userId: ulid(), tenantId: await newAgency() });
    expect((await app.inject({ method: "GET", url: "/v1/leads/reply-time", headers: other })).json()).toEqual({
      days: 30,
      medianMinutes: null,
      replied: 0,
      waiting: 0,
    });
    await app.close();
  });
});

describe.runIf(() => available)("notes and reminders (FR-3.13)", () => {
  it("adds notes to the timeline and shows a reminder to its owner once it is due", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = await newAgency();
    await app.inject({
      method: "POST",
      url: `/v1/public/forms/${tenantId}/enquiry/submissions`,
      headers: contextHeaders(),
      payload: { answers: { name: "Rumana Akter", phone: "01911000111", eventType: "wedding" }, consent: true },
    });
    const me = contextHeaders({ userId: ulid(), tenantId });
    const colleague = contextHeaders({ userId: ulid(), tenantId });
    const [lead] = (await app.inject({ method: "GET", url: "/v1/leads", headers: me })).json().leads;
    const post = (url: string, payload: object, headers = me) => app.inject({ method: "POST", url, headers, payload });

    expect((await post(`/v1/leads/${lead.id}/notes`, { text: "Wants a rooftop venue" })).statusCode).toBe(201);
    expect((await post(`/v1/leads/${lead.id}/notes`, { text: "  " })).statusCode).toBe(400);

    const past = new Date(Date.now() - 60_000).toISOString();
    const future = new Date(Date.now() + 3_600_000).toISOString();
    expect((await post(`/v1/leads/${lead.id}/reminders`, { dueAt: past, text: "Call back" })).statusCode).toBe(201);
    expect((await post(`/v1/leads/${lead.id}/reminders`, { dueAt: future, text: "Send quote" })).statusCode).toBe(201);

    const due = async (headers = me) =>
      (await app.inject({ method: "GET", url: "/v1/reminders/due", headers })).json().reminders;
    const [r] = await due();
    expect(await due()).toHaveLength(1);
    expect(r).toMatchObject({ leadId: lead.id, leadName: "Rumana Akter", text: "Call back" });
    expect(await due(colleague)).toEqual([]);
    expect((await post(`/v1/reminders/${r.id}/done`, {}, colleague)).statusCode).toBe(404);
    expect((await post(`/v1/reminders/${r.id}/done`, {})).statusCode).toBe(200);
    expect(await due()).toEqual([]);

    const timeline = (await app.inject({ method: "GET", url: `/v1/leads/${lead.id}`, headers: me })).json().timeline;
    expect(timeline.map((e: { kind: string }) => e.kind)).toEqual([
      "submitted",
      "note",
      "reminder-set",
      "reminder-set",
    ]);
    expect(timeline[1].data).toEqual({ text: "Wants a rooftop venue" });

    const other = contextHeaders({ userId: ulid(), tenantId: await newAgency() });
    expect((await post(`/v1/leads/${lead.id}/notes`, { text: "x" }, other)).statusCode).toBe(404);
    expect((await post(`/v1/leads/${lead.id}/reminders`, { dueAt: future, text: "x" }, other)).statusCode).toBe(404);
    await app.close();
  });
  it("notifies each person @mentioned in a note until they mark it seen", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = await newAgency();
    await app.inject({
      method: "POST",
      url: `/v1/public/forms/${tenantId}/enquiry/submissions`,
      headers: contextHeaders(),
      payload: { answers: { name: "Nusrat Jahan", phone: "01911000222", eventType: "wedding" }, consent: true },
    });
    const [meId, rahimId] = [ulid(), ulid()];
    const me = contextHeaders({ userId: meId, tenantId });
    const rahim = contextHeaders({ userId: rahimId, tenantId });
    const [lead] = (await app.inject({ method: "GET", url: "/v1/leads", headers: me })).json().leads;
    const note = { text: "@Rahim can you call her about the venue?", mentions: [rahimId, meId, rahimId] };
    expect(
      (await app.inject({ method: "POST", url: `/v1/leads/${lead.id}/notes`, headers: me, payload: note })).statusCode,
    ).toBe(201);
    const mentions = async (headers: Record<string, string>) =>
      (await app.inject({ method: "GET", url: "/v1/mentions", headers })).json().mentions;
    // Rahim gets one mention; the author doesn't mention themself.
    const [m] = await mentions(rahim);
    expect(await mentions(rahim)).toHaveLength(1);
    expect(m).toMatchObject({ leadId: lead.id, leadName: "Nusrat Jahan", byUserId: meId, text: note.text });
    expect(await mentions(me)).toEqual([]);
    const timeline = (await app.inject({ method: "GET", url: `/v1/leads/${lead.id}`, headers: me })).json().timeline;
    expect(timeline[1].data).toEqual({ text: note.text, mentions: [rahimId] });
    // Only Rahim can mark it seen, and then it's gone.
    const seen = (headers: Record<string, string>) =>
      app.inject({ method: "POST", url: `/v1/mentions/${m.id}/seen`, headers, payload: {} });
    expect((await seen(me)).statusCode).toBe(404);
    expect((await seen(rahim)).statusCode).toBe(200);
    expect(await mentions(rahim)).toEqual([]);
    await app.close();
  });
});

describe.runIf(() => available)("a quote made from an enquiry (FR-3.16)", () => {
  it("shows on that enquiry's timeline, and never on another agency's", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = await newAgency();
    await app.inject({
      method: "POST",
      url: `/v1/public/forms/${tenantId}/enquiry/submissions`,
      headers: contextHeaders(),
      payload: { answers: { name: "Nusrat Jahan", phone: "01911223344", eventType: "holud" }, consent: true },
    });
    const asOwner = contextHeaders({ userId: ulid(), tenantId });
    const [lead] = (await app.inject({ method: "GET", url: "/v1/leads", headers: asOwner })).json().leads;
    const quoteId = ulid();
    const handler = service.handlers!.find(
      (h) => (h as unknown as { event: { type: string } }).event.type === "quote.drafted",
    )!;
    const client = await pool.connect();
    try {
      await handler.handle({ tenantId, data: { quoteId, number: 3, leadId: lead.id } } as never, client);
      // Another agency naming this enquiry changes nothing.
      await handler.handle(
        { tenantId: ulid(), data: { quoteId: ulid(), number: 9, leadId: lead.id } } as never,
        client,
      );
    } finally {
      client.release();
    }
    const timeline = (await app.inject({ method: "GET", url: `/v1/leads/${lead.id}`, headers: asOwner })).json()
      .timeline;
    expect(
      timeline.filter((e: { kind: string }) => e.kind === "quote-drafted").map((e: { data: unknown }) => e.data),
    ).toEqual([{ quoteId, number: 3 }]);

    // Sent twice: Quoted once, two entries. Then changes asked for, then accepted: Won.
    const on = (type: string) =>
      service.handlers!.find((h) => (h as unknown as { event: { type: string } }).event.type === type)!;
    const c2 = await pool.connect();
    try {
      for (const via of ["email", "whatsapp"]) {
        await on("quote.sent").handle({ tenantId, data: { quoteId, number: 3, via, leadId: lead.id } } as never, c2);
      }
      const quoted = (await app.inject({ method: "GET", url: `/v1/leads/${lead.id}`, headers: asOwner })).json();
      expect(quoted.stage).toBe("quoted");
      expect(quoted.timeline.filter((e: { kind: string }) => e.kind === "stage-changed")).toHaveLength(1);
      expect(quoted.timeline.filter((e: { kind: string }) => e.kind === "quote-sent")).toHaveLength(2);
      await on("quote.changes-requested").handle(
        {
          tenantId,
          data: { quoteId, previousId: quoteId, number: 3, revision: 2, comment: "Fewer chairs", leadId: lead.id },
        } as never,
        c2,
      );
      await on("quote.accepted").handle(
        {
          tenantId,
          data: {
            quoteId,
            number: 3,
            revision: 2,
            acceptedName: "Nusrat Jahan",
            total: { amountMinor: 1, currency: "BDT" },
            leadId: lead.id,
          },
        } as never,
        c2,
      );
    } finally {
      c2.release();
    }
    const won = (await app.inject({ method: "GET", url: `/v1/leads/${lead.id}`, headers: asOwner })).json();
    expect(won.stage).toBe("won");
    expect(won.timeline.find((e: { kind: string }) => e.kind === "changes-requested").data).toMatchObject({
      comment: "Fewer chairs",
      revision: 2,
    });
    expect(won.timeline.find((e: { kind: string }) => e.kind === "quote-accepted").data).toMatchObject({
      name: "Nusrat Jahan",
    });
    await app.close();
  });
});

describe.runIf(() => available)("bulk actions and CSV (FR-3.17)", () => {
  it("imports a CSV, reports bad rows, acts on 200 enquiries at once and exports them", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = await newAgency();
    const userId = ulid();
    const as = contextHeaders({ userId, tenantId });
    const call = (method: "GET" | "POST", url: string, payload?: object) =>
      app.inject({ method, url: `/v1${url}`, headers: as, ...(payload ? { payload } : {}) });

    // A bad row stops the whole import and is reported by its row number.
    const bad = await call("POST", "/leads/import", {
      csv: "name,phone,email,stage\nRina,01711000001,,new\n,01711000002,,\nTanvir,12345,,\nMitu,01711000004,not-an-email,\nJoy,01711000005,,lost\n",
    });
    expect(bad.json()).toEqual({
      imported: 0,
      failed: [
        { row: 3, message: "Name is empty" },
        { row: 4, message: '"12345" isn\'t a valid mobile number' },
        { row: 5, message: '"not-an-email" isn\'t an email' },
        { row: 6, message: expect.stringContaining('Stage "lost"') },
      ],
    });
    expect((await call("GET", "/leads")).json().leads).toEqual([]);
    expect((await call("POST", "/leads/import", { csv: "who,number\nA,1\n" })).statusCode).toBe(400);

    // 200 good rows, with quoted names, tags and an existing contact folded in by phone.
    const rows = Array.from({ length: 200 }, (_, i) => `"Guest, ${i}",0171${String(2000000 + i)},,contacted,VIP;Dhaka`);
    const ok = await call("POST", "/leads/import", { csv: ["Name,Phone,Email,Stage,Tags", ...rows].join("\r\n") });
    expect(ok.json()).toEqual({ imported: 200, failed: [] });
    const leads = (await call("GET", "/leads")).json().leads as {
      id: string;
      name: string;
      stage: string;
      tags: string[];
    }[];
    expect(leads).toHaveLength(200);
    expect(leads[0]).toMatchObject({ stage: "contacted", tags: ["vip", "dhaka"], channel: "manual" });
    expect(leads.some((l) => l.name === "Guest, 7")).toBe(true);

    // Bulk actions: 200 at once, well inside 5 seconds.
    const ids = leads.map((l) => l.id);
    const started = Date.now();
    expect((await call("POST", "/leads/bulk", { ids, action: "stage", stage: "quoted" })).json()).toEqual({
      changed: 200,
    });
    expect(Date.now() - started).toBeLessThan(5000);
    expect((await call("POST", "/leads/bulk", { ids, action: "stage", stage: "quoted" })).json()).toEqual({
      changed: 0,
    });
    expect((await call("POST", "/leads/bulk", { ids, action: "stage", stage: "lost" })).statusCode).toBe(400);
    const owner = ulid();
    expect(
      (await call("POST", "/leads/bulk", { ids: ids.slice(0, 50), action: "assign", userId: owner })).json(),
    ).toEqual({
      changed: 50,
    });
    expect(
      (await call("POST", "/leads/bulk", { ids: ids.slice(0, 10), action: "tag", tag: "Follow up" })).json(),
    ).toEqual({
      changed: 10,
    });
    expect((await call("POST", "/leads/bulk", { ids, action: "untag", tag: "vip" })).json()).toEqual({ changed: 200 });
    const after = (await call("GET", `/leads/${ids[0]}`)).json();
    expect(after).toMatchObject({ stage: "quoted", assigneeUserId: owner, tags: ["dhaka", "follow up"] });
    // The stage move is in the timeline.
    expect(JSON.stringify(after.timeline)).toContain('"to":"quoted"');

    // Another agency's ids are left alone.
    const other = contextHeaders({ userId: ulid(), tenantId: await newAgency() });
    const foreign = await app.inject({
      method: "POST",
      url: "/v1/leads/bulk",
      headers: other,
      payload: { ids, action: "stage", stage: "new" },
    });
    expect(foreign.json()).toEqual({ changed: 0 });

    // Export: a header row and one line per enquiry, phones as they are, formulas defused.
    await call("POST", "/leads/import", { csv: "name,phone\n=HYPERLINK(1),01711999999\n" });
    const csv = await call("GET", "/leads/export.csv");
    expect(csv.headers["content-type"]).toContain("text/csv");
    const lines = csv.body
      .replace(/^\uFEFF/, "")
      .trim()
      .split("\r\n");
    expect(lines[0]).toBe("name,phone,email,stage,channel,form,tags,assignee,created");
    expect(lines).toHaveLength(202);
    expect(lines[1]).toMatch(/^'=HYPERLINK\(1\),\+8801711999999,/);
    await app.close();
  });
});

describe.runIf(() => available)("assignment rules (FR-3.15)", () => {
  it("takes turns evenly, gives a form to its person, tells identity, and only owners change it", async () => {
    const { app, contextHeaders } = await testService(service, { pool });
    const tenantId = await newAgency();
    const [ana, babu, chaya] = [ulid(), ulid(), ulid()];
    const asOwner = contextHeaders({ userId: ulid(), tenantId, role: "owner" });
    const asPlanner = contextHeaders({ userId: ana, tenantId, role: "planner" });
    const rules = (payload: object, headers = asOwner) =>
      app.inject({ method: "PUT", url: "/v1/leads/assignment-rules", headers, payload });
    let n = 0;
    const submit = async () => {
      n += 1;
      const res = await app.inject({
        method: "POST",
        url: `/v1/public/forms/${tenantId}/enquiry/submissions`,
        headers: contextHeaders(),
        payload: {
          answers: { eventType: "wedding", name: `Guest ${n}`, phone: `01711${String(n).padStart(6, "0")}` },
          consent: true,
        },
      });
      expect(res.statusCode).toBe(202);
      const { rows } = await pool.query(
        "SELECT l.id FROM leads l JOIN contacts c ON c.id = l.contact_id WHERE l.tenant_id = $1 AND c.phone = $2",
        [tenantId, `+8801711${String(n).padStart(6, "0")}`],
      );
      return rows[0].id as string;
    };
    const assignee = async (leadId: string) =>
      (await pool.query("SELECT assignee_user_id FROM leads WHERE id = $1", [leadId])).rows[0].assignee_user_id?.trim();

    // Off by default: nobody gets it.
    expect((await app.inject({ method: "GET", url: "/v1/leads/assignment-rules", headers: asOwner })).json()).toEqual({
      mode: "off",
      members: [],
      byForm: {},
    });
    expect(await assignee(await submit())).toBeUndefined();

    expect((await rules({ mode: "round-robin", members: [ana, babu, chaya], byForm: {} }, asPlanner)).statusCode).toBe(
      403,
    );
    expect((await rules({ mode: "round-robin", members: [], byForm: {} })).statusCode).toBe(400);
    expect((await rules({ mode: "round-robin", members: [ana, babu, chaya], byForm: {} })).statusCode).toBe(200);
    const counts = new Map<string, number>();
    for (let i = 0; i < 9; i++) {
      const who = (await assignee(await submit()))!;
      counts.set(who, (counts.get(who) ?? 0) + 1);
    }
    expect(Object.fromEntries(counts)).toEqual({ [ana]: 3, [babu]: 3, [chaya]: 3 });

    // By form: the enquiry form always goes to Chaya.
    const { forms } = (await app.inject({ method: "GET", url: "/v1/forms", headers: asOwner })).json();
    const formId = forms[0].id as string;
    expect((await rules({ mode: "by-form", members: [ana], byForm: { [formId]: chaya } })).statusCode).toBe(200);
    const lead = await submit();
    expect(await assignee(lead)).toBe(chaya);

    // Identity hears about each one to email the person; the timeline shows it.
    const { rows: events } = await pool.query(
      "SELECT envelope->'data' AS data FROM outbox WHERE envelope->>'tenantId' = $1 AND type = 'lead.assigned'",
      [tenantId],
    );
    expect(events).toHaveLength(10);
    expect(events.at(-1)!.data).toEqual({ leadId: lead, assigneeUserId: chaya, rule: "form" });
    const detail = (await app.inject({ method: "GET", url: `/v1/leads/${lead}`, headers: asOwner })).json();
    expect(
      detail.timeline.some(
        (e: { kind: string; data: { to?: string } }) => e.kind === "assigned" && e.data.to === chaya,
      ),
    ).toBe(true);
    await app.close();
  });
});

describe.runIf(() => available)("AI reply writer and enquiries added by hand (FR-16.2)", () => {
  it("drafts from what the client knows, never their contact details or staff notes", async () => {
    const asked: AiRequest<never>[] = [];
    const ai = {
      ask: async (r: AiRequest<never>) => (asked.push(r), { reply: "  Hello Tania!  " }),
    } as unknown as Ai;
    const { app, contextHeaders } = await testService(leadsService({ ai }), { pool });
    const tenantId = ulid();
    const as = contextHeaders({ userId: ulid(), tenantId });
    const post = (url: string, payload: object, headers = as) => app.inject({ method: "POST", url, headers, payload });

    expect((await post("/v1/leads", { name: "Tania", phone: "12" })).statusCode).toBe(400);
    const { id } = (
      await post("/v1/leads", {
        name: "Tania Hossain",
        phone: "01712345678",
        email: "tania@example.com",
        answers: {
          eventType: "wedding",
          guests: 300,
          message: "Stage and dinner please on 2027-02-12, 50000 advance. ০১৭১২-৩৪৫৬৭৮ or tania@home.example",
        },
      })
    ).json();
    expect((await app.inject({ method: "GET", url: `/v1/leads/${id}`, headers: as })).json()).toMatchObject({
      channel: "manual",
      stage: "new",
      phone: "+8801712345678",
      answers: { guests: 300 },
    });
    await post(`/v1/leads/${id}/notes`, { text: "Difficult client, quote high" });

    const r = await post(`/v1/leads/${id}/ai-reply`, { language: "en", signAs: "Nodi Events" });
    expect(r.json()).toEqual({ reply: "Hello Tania!" });
    const sent = JSON.stringify(asked[0]!.data);
    expect(sent).toContain("Stage and dinner please on 2027-02-12, 50000 advance. [phone] or [email]");
    expect(sent).not.toMatch(/1712345678|tania@|Difficult|Hossain/);

    const stranger = contextHeaders({ userId: ulid(), tenantId: ulid() });
    expect((await post(`/v1/leads/${id}/ai-reply`, { language: "en", signAs: "X" }, stranger)).statusCode).toBe(404);
    await app.close();
  });
});
