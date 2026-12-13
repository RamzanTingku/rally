import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import { ensureBusTables, migrateWithLock } from "@rally/service-kit";
import { createPool, type DbPool } from "@rally/service-kit/db";
import { testService } from "@rally/service-kit/testing";
import { service } from "../src/service.js";
import { normalisePhone } from "../src/submissions.js";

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
});

describe.runIf(() => available)("enquiry form to inbox (FR-3.4, TDD §14.2)", () => {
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
