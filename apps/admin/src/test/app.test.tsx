// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, createMemoryHistory } from "../app";
import { dictionaries, I18nProvider } from "../i18n";
import { NAV } from "../nav";
import { DEMO_SESSION } from "../session";
import { VideosPage } from "../videos";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

// A stand-in socket: tests trigger its events by hand.
const socketHandlers = vi.hoisted(() => new Map<string, () => void>());
vi.mock("socket.io-client", () => ({
  io: () => ({ on: (e: string, h: () => void) => socketHandlers.set(e, h), disconnect: () => socketHandlers.clear() }),
}));

const at = (path: string) => createMemoryHistory({ initialEntries: [path] });

describe("admin shell", () => {
  it("sends a visitor without a session to sign-in", async () => {
    render(<App history={at("/inbox")} />);
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
  });

  it("opens the signed-in shell with every section of SRS §5.1", async () => {
    render(<App history={at("/")} />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue as a demo planner" }));
    const nav = await screen.findByRole("navigation", { name: "Main navigation" });
    const links = [...nav.querySelectorAll("a")].map((a) => a.textContent);
    expect(links.slice(0, NAV.length)).toEqual(NAV.map((n) => dictionaries.en[n.label]));
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeTruthy();

    fireEvent.click(screen.getByRole("link", { name: "Pipeline" }));
    expect(await screen.findByRole("heading", { name: "Pipeline" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
  });

  it("switches between English and Bangla, and has every label in both", async () => {
    for (const key of Object.keys(dictionaries.en) as (keyof typeof dictionaries.en)[]) {
      expect(dictionaries.bn[key], key).toBeTruthy();
    }
    render(<App history={at("/events")} session={DEMO_SESSION} />);
    expect(await screen.findByRole("heading", { name: "Events" })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "বাংলা" })));
    expect(await screen.findByRole("heading", { name: "ইভেন্ট" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("bn");
    expect(window.localStorage.getItem("rally.lang")).toBe("bn");
  });

  it("shows a not-found page for unknown paths", async () => {
    render(<App history={at("/nope")} session={DEMO_SESSION} />);
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
  });
});

/** The user already owns an agency: the token is switched into it and its name is loaded. */
const AGENCY_ROUTES = {
  "/auth/me": () => ({
    status: 200,
    body: {
      id: "u_1",
      email: "nadia@alpha.test",
      name: "Nadia Rahman",
      memberships: [{ tenantId: "t_1", role: "owner" }],
    },
  }),
  "/auth/switch-agency": () => ({ status: 200, body: { accessToken: fakeJwt({ tid: "t_1" }), expiresIn: 900 } }),
  "/tenant": () => ({
    status: 200,
    body: {
      id: "t_1",
      slug: "alpha",
      name: "Alpha Events",
      country: "BD",
      currency: "BDT",
      plan: "pro",
      status: "trialing",
      trialEndsAt: "2026-12-27T00:00:00.000Z",
    },
  }),
};
function fakeJwt(claims: object) {
  const b = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${b({ alg: "EdDSA" })}.${b(claims)}.sig`;
}

/** A fake gateway: answers by path, records calls. */
function fakeApi(routes: Record<string, (body: unknown) => { status: number; body?: unknown }>) {
  const calls: { path: string; query: string; body: unknown; headers: Record<string, string> }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const u = new URL(url, "http://x");
    const path = u.pathname.replace(/^\/v1/, "");
    const query = u.search.replace(/^\?/, "");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, query, body, headers: init.headers as Record<string, string> });
    const r = routes[path]?.(body) ?? { status: 401, body: { status: 401, title: "You need to sign in" } };
    return new Response(r.status === 204 ? null : JSON.stringify(r.body), { status: r.status });
  });
  return calls;
}

describe("failed requests (NFR-09)", () => {
  it("shows one banner when a screen's data fails, and retries it", async () => {
    let up = false;
    fakeApi({
      ...AGENCY_ROUTES,
      "/leads/contacts": () =>
        up ? { status: 200, body: { clients: [] } } : { status: 503, body: { status: 503, title: "Unavailable" } },
    });
    render(<App history={at("/clients")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    const banner = await screen.findByTestId("request-failed", {}, { timeout: 5000 });
    expect(banner.textContent).toContain("didn't load");
    up = true;
    fireEvent.click(within(banner).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByTestId("request-failed")).toBeNull());
  }, 10_000);
});

describe("sign-in and sign-up", () => {
  it("signs in with email and password and opens the shell with the user's name", async () => {
    const calls = fakeApi({
      "/auth/login": (b) =>
        (b as { password: string }).password === "correct horse battery"
          ? { status: 200, body: { accessToken: "at_1", expiresIn: 900 } }
          : { status: 401, body: { status: 401, title: "You need to sign in", detail: "Email or password is wrong" } },
      ...AGENCY_ROUTES,
    });
    render(<App history={at("/")} />);
    fireEvent.change(await screen.findByLabelText("Work email"), { target: { value: "nadia@alpha.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "nope" } });
    const box = screen.getByLabelText<HTMLInputElement>("Password");
    expect(box.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect([box.type, box.value]).toEqual(["text", "nope"]);
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(box.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Email or password is wrong");

    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Nadia Rahman/ })).toBeTruthy();
    expect(screen.getByText("Alpha Events")).toBeTruthy();
    expect(screen.getByText(/Pro trial · ends 27 Dec/)).toBeTruthy();
    expect(calls.find((c) => c.path === "/auth/me")!.headers.authorization).toBe("Bearer at_1");
    expect(calls.find((c) => c.path === "/tenant")!.headers.authorization).toMatch(/^Bearer ey/);
    expect(calls.every((c) => c.headers["x-rally-client"] === "web")).toBe(true);
  });

  it("restores the session from the refresh cookie after a reload, with a single refresh", async () => {
    const calls = fakeApi({
      "/auth/refresh": () => ({ status: 200, body: { accessToken: "at_2", expiresIn: 900 } }),
      ...AGENCY_ROUTES,
    });
    render(
      <StrictMode>
        <App history={at("/pipeline")} />
      </StrictMode>,
    );
    expect(await screen.findByRole("heading", { name: "Pipeline" })).toBeTruthy();
    // Strict mode runs the effect twice; only one refresh may go out, or the second would look like reuse.
    expect(calls.filter((c) => c.path === "/auth/refresh")).toHaveLength(1);
  });

  it("creates an account and asks the user to check their email, showing field problems", async () => {
    fakeApi({
      "/auth/register": (b) =>
        (b as { password: string }).password.length < 8
          ? {
              status: 400,
              body: {
                status: 400,
                title: "Some fields need attention",
                errors: [{ path: "password", message: "Use at least 8 characters" }],
              },
            }
          : { status: 202, body: { message: "ok" } },
    });
    render(<App history={at("/sign-up")} />);
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Nadia" } });
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "nadia@alpha.test" } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Use at least 8 characters")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "correct horse battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("heading", { name: "Check your email" })).toBeTruthy();
    expect(screen.getByText(/nadia@alpha.test/)).toBeTruthy();
  });

  it("confirms an email from the emailed link", async () => {
    const calls = fakeApi({ "/auth/verify-email": () => ({ status: 204 }) });
    render(<App history={at("/verify-email?token=abcdefghijklmnopqrstuvwxyz")} session={null} />);
    expect(await screen.findByRole("heading", { name: "Email confirmed" })).toBeTruthy();
    expect(calls[0]!.body).toEqual({ token: "abcdefghijklmnopqrstuvwxyz" });
  });

  it("sends a user without an agency to create one, then into the shell on its trial", async () => {
    let member = false;
    const calls = fakeApi({
      "/auth/login": () => ({ status: 200, body: { accessToken: "at_1", expiresIn: 900 } }),
      "/auth/me": () => ({
        status: 200,
        body: { id: "u_1", email: "nadia@alpha.test", name: "Nadia Rahman", memberships: [] },
      }),
      "/tenant/slug-available": () => ({ status: 200, body: { available: true } }),
      "/tenant": (b) => {
        if (b) {
          setTimeout(() => (member = true), 50); // identity handles tenant.created a moment later
          return { status: 201, body: { id: "t_1" } };
        }
        return AGENCY_ROUTES["/tenant"]();
      },
      "/auth/switch-agency": () =>
        member
          ? AGENCY_ROUTES["/auth/switch-agency"]()
          : { status: 403, body: { status: 403, title: "You can't do that" } },
    });
    render(<App history={at("/")} />);
    fireEvent.change(await screen.findByLabelText("Work email"), { target: { value: "nadia@alpha.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Create your agency" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Agency name"), { target: { value: "Alpha Events Ltd." } });
    expect((screen.getByLabelText(/Agency address/) as HTMLInputElement).value).toBe("alpha-events-ltd");
    fireEvent.click(screen.getByRole("button", { name: "Start my trial" }));
    expect(await screen.findByRole("heading", { name: "Dashboard" }, { timeout: 3000 })).toBeTruthy();
    expect(calls.find((c) => c.path === "/tenant" && c.body)!.body).toMatchObject({
      name: "Alpha Events Ltd.",
      slug: "alpha-events-ltd",
      country: "BD",
      currency: "BDT",
      contactEmail: "nadia@alpha.test",
    });
  });
});

describe("inbox", () => {
  it("acts on chosen enquiries at once and lists the rows a CSV import couldn't take (FR-3.17)", async () => {
    const lead = (id: string, name: string, tags: string[] = []) => ({
      id,
      name,
      phone: "+8801712345678",
      email: null,
      stage: "new",
      channel: "form",
      formTitle: null,
      answers: {},
      createdAt: "2026-12-13T09:00:00.000Z",
      tags,
    });
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/leads": () => ({
        status: 200,
        body: { leads: [lead("l_1", "Rina", ["vip"]), lead("l_2", "Tanvir"), lead("l_3", "Mitu")] },
      }),
      "/team": () => ({
        status: 200,
        body: { myRole: "owner", members: [{ userId: "u_9", name: "Karim" }], invites: [] },
      }),
      "/leads/bulk": () => ({ status: 200, body: { changed: 2 } }),
      "/leads/import": () => ({
        status: 200,
        body: { imported: 0, failed: [{ row: 3, message: '"12345" isn\'t a valid mobile number' }] },
      }),
    });
    render(<App history={at("/inbox")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    expect(await screen.findByText("vip")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose Rina" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose Mitu" }));
    expect(screen.getByText("2 chosen")).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Move to stage" }), { target: { value: "contacted" } });
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/leads/bulk")?.body).toEqual({
        ids: ["l_1", "l_3"],
        action: "stage",
        stage: "contacted",
      }),
    );
    await waitFor(() => expect(screen.queryByText("2 chosen")).toBeNull());
    // Choose all, then assign.
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose all shown" }));
    expect(screen.getByText("3 chosen")).toBeTruthy();
    await screen.findByRole("option", { name: "Karim" });
    fireEvent.change(screen.getByRole("combobox", { name: "Assign to" }), { target: { value: "u_9" } });
    fireEvent.click(screen.getByRole("button", { name: "Assign" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.path === "/leads/bulk")[1]?.body).toEqual({
        ids: ["l_1", "l_2", "l_3"],
        action: "assign",
        userId: "u_9",
      }),
    );
    // Import: the failed rows are listed.
    const file = new File(["name,phone\nRina,01711000001\nTanvir,12345\n"], "leads.csv", { type: "text/csv" });
    fireEvent.change(screen.getByLabelText("Choose a CSV file to import"), { target: { files: [file] } });
    expect((await screen.findByText(/Nothing was imported/)).textContent).toContain("Row 3");
    expect(calls.find((c) => c.path === "/leads/import")?.body).toEqual({
      csv: "name,phone\nRina,01711000001\nTanvir,12345\n",
    });
  });

  it("lists enquiries newest first with the form link to share", async () => {
    fakeApi({
      "/leads": () => ({
        status: 200,
        body: {
          leads: [
            {
              id: "l_2",
              name: "Farhana Akter",
              phone: "+8801712345678",
              email: null,
              stage: "new",
              channel: "form",
              formTitle: "Event enquiry",
              answers: { eventType: "wedding", eventDate: "2027-02-14", guests: 350 },
              createdAt: "2026-12-13T09:00:00.000Z",
            },
          ],
        },
      }),
    });
    render(
      <App
        history={at("/inbox")}
        session={{ ...DEMO_SESSION, tenantId: "t_1", agencySlug: "alpha-events", accessToken: "at" }}
      />,
    );
    expect(await screen.findByText("Farhana Akter")).toBeTruthy();
    expect(screen.getByText("Wedding")).toBeTruthy();
    expect(screen.getByText(/350 guests/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "+8801712345678" }).getAttribute("href")).toBe(
      "https://wa.me/8801712345678",
    );
    expect(screen.getByRole("link", { name: "http://localhost:3001/alpha-events/f/enquiry" })).toBeTruthy();
  });
});

describe("pipeline", () => {
  it("moves a card, asks why for Lost, and shows the timeline", async () => {
    let stage = "new";
    let lost: string | null = null;
    const lead = () => ({
      id: "01J0LEAD00000000000000000A",
      name: "Tanvir Hasan",
      phone: "+8801819112233",
      email: null,
      stage,
      channel: "form",
      formTitle: "Event enquiry",
      answers: { eventType: "corporate", guests: 120 },
      lostReason: lost,
      createdAt: "2026-12-13T09:00:00.000Z",
    });
    const calls = fakeApi({
      "/leads": () => ({ status: 200, body: { leads: [lead()] } }),
      "/leads/01J0LEAD00000000000000000A/stage": (b) => {
        const body = b as { stage: string; lostReason?: string };
        stage = body.stage;
        lost = body.lostReason ?? null;
        return { status: 200, body: { id: "x", stage, from: "new" } };
      },
      "/leads/01J0LEAD00000000000000000A": () => ({
        status: 200,
        body: {
          ...lead(),
          timeline: [
            {
              id: "e1",
              kind: "submitted",
              data: { form: "Event enquiry" },
              actorUserId: null,
              createdAt: "2026-12-13T09:00:00.000Z",
            },
            {
              id: "e2",
              kind: "stage-changed",
              data: { from: "new", to: "contacted" },
              actorUserId: "u",
              createdAt: "2026-12-13T09:05:00.000Z",
            },
          ],
        },
      }),
    });
    render(<App history={at("/pipeline")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    const card = await screen.findByRole("article", { name: "Tanvir Hasan" });
    expect(card.closest("section")!.getAttribute("aria-label")).toBe("New");

    fireEvent.change(within(card).getByLabelText(/Move to/), { target: { value: "contacted" } });
    await waitFor(() =>
      expect(screen.getByRole("article", { name: "Tanvir Hasan" }).closest("section")!.getAttribute("aria-label")).toBe(
        "Contacted",
      ),
    );

    fireEvent.change(within(screen.getByRole("article", { name: "Tanvir Hasan" })).getByLabelText(/Move to/), {
      target: { value: "lost" },
    });
    const dialog = await screen.findByRole("dialog", { name: "Mark as lost" });
    fireEvent.change(within(dialog).getByLabelText("Why was it lost?"), { target: { value: "Budget too small" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark lost" }));
    expect(await screen.findByText("Budget too small")).toBeTruthy();
    expect(calls.filter((c) => c.path.endsWith("/stage")).map((c) => c.body)).toEqual([
      { stage: "contacted" },
      { stage: "lost", lostReason: "Budget too small" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Tanvir Hasan" }));
    expect(await screen.findByText("Sent the form “Event enquiry”")).toBeTruthy();
    expect(screen.getByText("New → Contacted")).toBeTruthy();
  });
});

describe("inbox filters and live updates", () => {
  it("searches, filters by stage, saves a view, and refreshes when a lead arrives", async () => {
    let arrived = false;
    const calls = fakeApi({
      "/leads": () => ({
        status: 200,
        body: {
          leads: arrived
            ? [
                {
                  id: "l_9",
                  name: "Live Arrival",
                  phone: "+8801700000000",
                  email: null,
                  stage: "new",
                  channel: "form",
                  formTitle: null,
                  answers: {},
                  createdAt: "2026-12-13T10:00:00.000Z",
                },
              ]
            : [],
        },
      }),
    });
    render(
      <App
        history={at("/inbox")}
        session={{ ...DEMO_SESSION, tenantId: "t_1", agencySlug: "alpha", accessToken: "at" }}
      />,
    );
    fireEvent.change(await screen.findByRole("searchbox", { name: "Search name or phone" }), {
      target: { value: "01712" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Stage" }), { target: { value: "quoted" } });
    await waitFor(() =>
      expect(calls.some((c) => c.path === "/leads" && c.query === "stage=quoted&q=01712")).toBe(true),
    );

    fireEvent.change(screen.getByRole("textbox", { name: "View name" }), { target: { value: "Hot quotes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    expect(await screen.findByRole("button", { name: "Hot quotes" })).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem("rally.inboxViews.t_1")!)).toEqual([
      { name: "Hot quotes", stage: "quoted", q: "01712" },
    ]);

    // Clear the filters, then a lead arrives over the socket: the list refreshes and a notice shows.
    fireEvent.change(screen.getByRole("searchbox", { name: "Search name or phone" }), { target: { value: "" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Stage" }), { target: { value: "" } });
    arrived = true;
    await waitFor(() => expect(socketHandlers.has("lead.created")).toBe(true));
    act(() => socketHandlers.get("lead.created")!());
    expect(await screen.findByText("Live Arrival")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("New enquiry just arrived");
  });
});

describe("notes and reminders", () => {
  it("saves a note from the lead panel and shows a due reminder until it is done", async () => {
    let reminders = [
      { id: "r_1", leadId: "l_1", leadName: "Rumana Akter", dueAt: "2026-12-13T09:00:00.000Z", text: "Call back" },
    ];
    let mentions = [
      {
        id: "m_1",
        leadId: "l_1",
        leadName: "Rumana Akter",
        byUserId: "u_rahim",
        text: "@Test Owner she wants a rooftop",
        at: "2026-12-13T09:00:00.000Z",
      },
    ];
    const calls = fakeApi({
      "/leads": () => ({
        status: 200,
        body: {
          leads: [
            {
              id: "l_1",
              name: "Rumana Akter",
              phone: "+8801911000111",
              email: null,
              stage: "new",
              channel: "form",
              formTitle: null,
              answers: {},
              lostReason: null,
              createdAt: "2026-12-13T08:00:00.000Z",
            },
          ],
        },
      }),
      "/leads/l_1": () => ({
        status: 200,
        body: {
          id: "l_1",
          name: "Rumana Akter",
          phone: "+8801911000111",
          email: null,
          stage: "new",
          channel: "form",
          formTitle: null,
          answers: {},
          lostReason: null,
          createdAt: "2026-12-13T08:00:00.000Z",
          timeline: [],
        },
      }),
      "/leads/l_1/notes": () => ({ status: 201, body: { ok: true } }),
      "/leads/l_1/duplicates": () => ({
        status: 200,
        body: {
          duplicates: [
            {
              id: "l_9",
              name: "Rumana A.",
              phone: "+8801711000111",
              email: null,
              stage: "new",
              channel: "web",
              createdAt: "2026-12-12T08:00:00.000Z",
              reason: "same-phone",
            },
          ],
        },
      }),
      "/leads/l_1/merge": () => ({ status: 204, body: null }),
      "/reminders/due": () => ({ status: 200, body: { reminders } }),
      "/team": () => ({
        status: 200,
        body: {
          myRole: "owner",
          invites: [],
          members: [
            { userId: "u_me", name: "Test Owner", email: "o@x.test", role: "owner", you: true },
            { userId: "u_rahim", name: "Rahim", email: "r@x.test", role: "planner", you: false },
          ],
        },
      }),
      "/mentions": () => ({ status: 200, body: { mentions } }),
      "/mentions/m_1/seen": () => {
        mentions = [];
        return { status: 200, body: { ok: true } };
      },
      "/reminders/r_1/done": () => {
        reminders = [];
        return { status: 200, body: { ok: true } };
      },
    });
    render(<App history={at("/pipeline")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    const alert = await screen.findByText("⏰ Call back");
    fireEvent.click(within(alert.parentElement!).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByText("⏰ Call back")).toBeNull());

    fireEvent.click(await screen.findByRole("button", { name: "Rumana Akter" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Add a note" }), {
      target: { value: "Wants a rooftop venue" },
    });
    // FR-3.13: @mention a teammate; they're sent with the note.
    fireEvent.click(await screen.findByRole("button", { name: "Mention: Rahim" }));
    expect((screen.getByRole("textbox", { name: "Add a note" }) as HTMLInputElement).value).toBe(
      "Wants a rooftop venue @Rahim ",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/leads/l_1/notes")?.body).toEqual({
        text: "Wants a rooftop venue @Rahim",
        mentions: ["u_rahim"],
      }),
    );
    // A note that mentions you shows until you mark it seen.
    const mention = await screen.findByText("💬 Rahim mentioned you on Rumana Akter");
    fireEvent.click(within(mention.parentElement!).getByRole("button", { name: "Seen" }));
    await waitFor(() => expect(screen.queryByText("💬 Rahim mentioned you on Rumana Akter")).toBeNull());
    // FR-3.14: another enquiry from the same phone can be merged into this one.
    expect(screen.getByRole("heading", { name: "Same person? 1 other enquiry" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Merge into this one: Rumana A." }));
    fireEvent.click(await screen.findByRole("button", { name: "Yes, go ahead" }));
    await waitFor(() => expect(calls.find((c) => c.path === "/leads/l_1/merge")?.body).toEqual({ from: "l_9" }));
  });
});

describe("catalogue", () => {
  it("lists items with margin, adds an item priced by markup, and builds a package", async () => {
    const items = [
      {
        id: "i_1",
        name: "Kacchi dinner",
        description: null,
        category: "Catering",
        unit: "per_guest",
        currency: "BDT",
        priceMinor: 125_000,
        costMinor: 90_000,
        vendorName: "Star Caterers",
        archived: false,
      },
    ];
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/catalog": () => ({ status: 200, body: { items, packages: [] } }),
      "/catalog/items": () => ({ status: 201, body: { id: "i_2" } }),
      "/catalog/packages": () => ({ status: 201, body: { id: "p_1" } }),
      "/reminders/due": () => ({ status: 200, body: { reminders: [] } }),
    });
    render(<App history={at("/catalogue")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    expect(await screen.findByText("Kacchi dinner")).toBeTruthy();
    expect(screen.getByText("28.0%")).toBeTruthy(); // (1250 − 900) / 1250
    expect(screen.getByText("Catering · Star Caterers")).toBeTruthy();

    // Add an item: ৳55,000 cost with a 25% markup sells for ৳68,750.
    fireEvent.click(screen.getByRole("button", { name: "Add item" }));
    const dialog = await screen.findByRole("dialog", { name: "Add item" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "Stage décor" } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Your cost/ }), { target: { value: "55,000" } });
    fireEvent.click(within(dialog).getByRole("radio", { name: /markup/ }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Markup %" }), { target: { value: "25" } });
    expect(within(dialog).getByText(/68,750/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/catalog/items")?.body).toMatchObject({
        name: "Stage décor",
        unit: "each",
        currency: "BDT",
        costMinor: 5_500_000,
        priceMinor: 6_875_000,
      }),
    );

    // A package from the catalogue's items.
    fireEvent.click(screen.getByRole("button", { name: "Add package" }));
    const pkg = await screen.findByRole("dialog", { name: "Add package" });
    fireEvent.change(within(pkg).getByRole("textbox", { name: "Name" }), { target: { value: "Wedding dinner" } });
    fireEvent.change(within(pkg).getByRole("combobox", { name: "Item" }), { target: { value: "i_1" } });
    expect(within(pkg).getByText(/per guest/, { selector: "strong" })).toBeTruthy();
    fireEvent.click(within(pkg).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/catalog/packages")?.body).toEqual({
        name: "Wedding dinner",
        category: null,
        currency: "BDT",
        parts: [{ itemId: "i_1", qtyMilli: 1000 }],
      }),
    );
  });
});

describe("quotes", () => {
  it("lists quotes and edits one: guest count drives per-head lines, totals and the private margin", async () => {
    const quote = {
      id: "q_1",
      number: 7,
      leadId: null,
      clientName: "Farhana Akter",
      clientPhone: null,
      clientEmail: null,
      title: "Wedding reception",
      eventDate: "2027-02-14",
      guests: 200,
      currency: "BDT",
      discountBp: 0,
      vatBp: 1500,
      notes: null,
      terms: null,
      validUntil: "2027-01-10",
      status: "draft",
      version: 3,
      lines: [
        {
          section: "Catering",
          catalogItemId: "i_1",
          name: "Kacchi dinner",
          description: null,
          unit: "per_guest",
          qtyMilli: 1000,
          unitPriceMinor: 125_000,
          unitCostMinor: 90_000,
          discountBp: 0,
        },
      ],
    };
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/quotes": () => ({
        status: 200,
        body: {
          quotes: [
            {
              id: "q_1",
              number: 7,
              clientName: "Farhana Akter",
              title: "Wedding reception",
              eventDate: "2027-02-14",
              guests: 200,
              currency: "BDT",
              status: "draft",
              totalMinor: 28_750_000,
              marginMinor: 7_000_000,
              validUntil: "2027-01-10",
              updatedAt: "2026-12-13T08:00:00.000Z",
            },
          ],
        },
      }),
      "/quotes/q_1": () => ({ status: 200, body: quote }),
      "/quote-approvals": () => ({
        status: 200,
        body: { quotes: [{ id: "q_1", number: 7, title: "Office party", clientName: "Nadia" }] },
      }),
      "/catalog": () => ({ status: 200, body: { items: [], packages: [] } }),
      "/reminders/due": () => ({ status: 200, body: { reminders: [] } }),
    });
    render(<App history={at("/quotes")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    // FR-4.4: the owner sees low-margin quotes waiting for them.
    expect(await screen.findByRole("heading", { name: "1 low-margin quote waits for your approval" })).toBeTruthy();
    expect(await screen.findByText("Q-0007")).toBeTruthy();
    expect(screen.getByText("Draft")).toBeTruthy();

    fireEvent.click(screen.getByText("Farhana Akter"));
    expect(await screen.findByRole("heading", { name: "Wedding reception" })).toBeTruthy();
    // 200 × ৳1,250 = ৳250,000 + 15% VAT = ৳287,500; margin 28%.
    await waitFor(() => expect(screen.getByTestId("quote-total").textContent).toContain("287,500.00"));
    expect(screen.getByTestId("quote-margin").textContent).toContain("28.0%");

    fireEvent.change(screen.getByRole("textbox", { name: "Guests" }), { target: { value: "250" } });
    expect(screen.getByTestId("quote-total").textContent).toContain("359,375.00");
    fireEvent.change(screen.getByRole("textbox", { name: "Discount %" }), { target: { value: "10" } });
    // 312,500 − 10% = 281,250 + VAT 42,187.50
    expect(screen.getByTestId("quote-total").textContent).toContain("323,437.50");
    expect(screen.getByTestId("quote-margin").textContent).toContain("20.0%");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/quotes/q_1" && c.body)).toBe(true));
    expect(calls.find((c) => c.path === "/quotes/q_1" && c.body)?.body).toMatchObject({
      guests: 250,
      discountBp: 1000,
      vatBp: 1500,
      version: 3,
      lines: [{ name: "Kacchi dinner", unit: "per_guest", unitPriceMinor: 125_000, unitCostMinor: 90_000 }],
    });
  });
});

describe("enquiry to quote (FR-3.16)", () => {
  it("starts a quote from the lead panel with the enquiry's details, and links quotes on the timeline", async () => {
    const lead = {
      id: "01J0LEAD00000000000000000B",
      name: "Sadia Islam",
      phone: "+8801678990011",
      email: "sadia@example.test",
      stage: "qualified",
      channel: "form",
      formTitle: "Event enquiry",
      answers: { eventType: "wedding", eventDate: "2027-04-18", guests: 500 },
      lostReason: null,
      createdAt: "2026-12-13T09:00:00.000Z",
    };
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/leads": () => ({ status: 200, body: { leads: [lead] } }),
      [`/leads/${lead.id}`]: () => ({
        status: 200,
        body: {
          ...lead,
          timeline: [
            {
              id: "e1",
              kind: "quote-drafted",
              data: { quoteId: "01J0QUOTE0000000000000000A", number: 4 },
              actorUserId: null,
              createdAt: "2026-12-13T10:00:00.000Z",
            },
          ],
        },
      }),
      "/quotes": () => ({ status: 201, body: { id: "01J0QUOTE0000000000000000B" } }),
      "/reminders/due": () => ({ status: 200, body: { reminders: [] } }),
    });
    render(<App history={at("/pipeline")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Sadia Islam" }));
    expect(await screen.findByRole("link", { name: "Q-0004" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Make a quote/ }));
    const dialog = await screen.findByRole("dialog", { name: "New quote" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create draft" }));
    await waitFor(() => expect(calls.find((c) => c.path === "/quotes")?.body).toBeTruthy());
    expect(calls.find((c) => c.path === "/quotes")?.body).toMatchObject({
      clientName: "Sadia Islam",
      clientPhone: "+8801678990011",
      clientEmail: "sadia@example.test",
      title: "Wedding",
      eventDate: "2027-04-18",
      guests: 500,
      currency: "BDT",
      leadId: lead.id,
    });
  });
});

describe("sending a quote (FR-4.5)", () => {
  it("sends by email from the editor and shows how often the client opened it", async () => {
    let sent = false;
    const quote = () => ({
      id: "q_2",
      number: 12,
      leadId: null,
      clientName: "Tanvir Hasan",
      clientPhone: "+8801819112233",
      clientEmail: "tanvir@example.test",
      title: "Sales conference",
      eventDate: null,
      guests: 120,
      currency: "BDT",
      discountBp: 0,
      vatBp: 1500,
      notes: null,
      terms: null,
      validUntil: "2027-01-10",
      status: sent ? "sent" : "draft",
      version: 2,
      lines: [
        {
          section: null,
          catalogItemId: null,
          name: "Hall",
          description: null,
          unit: "each",
          qtyMilli: 1000,
          unitPriceMinor: 5_000_000,
          unitCostMinor: 4_000_000,
          discountBp: 0,
        },
      ],
      sentAt: sent ? "2026-12-13T09:00:00.000Z" : null,
      sentVia: sent ? "email" : null,
      link: sent ? "http://localhost:3001/q/abc" : null,
      firstOpenedAt: sent ? "2026-12-13T09:05:00.000Z" : null,
      lastOpenedAt: sent ? "2026-12-13T09:30:00.000Z" : null,
      openCount: sent ? 3 : 0,
    });
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/quotes/q_2": () => ({ status: 200, body: quote() }),
      "/quotes/q_2/margin": () => ({
        status: 200,
        body: { state: "needed", marginBp: 1000, minMarginBp: 1500, note: null, canDecide: false },
      }),
      "/quotes/q_2/margin/request": () => ({
        status: 200,
        body: { state: "requested", marginBp: 1000, minMarginBp: 1500, note: null, canDecide: false },
      }),
      "/quotes/q_2/link/reset": () => ({
        status: 200,
        body: { link: "http://localhost:3001/q/new", quote: quote() },
      }),
      "/quotes/q_2/send": () => {
        sent = true;
        return { status: 200, body: { link: "http://localhost:3001/q/abc", whatsappUrl: null, quote: quote() } };
      },
      "/catalog": () => ({ status: 200, body: { items: [], packages: [] } }),
      "/reminders/due": () => ({ status: 200, body: { reminders: [] } }),
    });
    render(<App history={at("/quotes/q_2")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    // FR-4.4: a low margin asks the owner first.
    expect((await screen.findByTestId("margin-approval")).textContent).toContain(
      "The margin is 10%, below your agency's 15%.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Ask the owner" }));
    expect(await screen.findByText("Margin 10% (below 15%): waiting for the owner's approval.")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Send" }));
    const dialog = await screen.findByRole("dialog", { name: "Send" });
    expect(within(dialog).getByRole("radio", { name: /By email/ })).toHaveProperty("checked", true);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Here's our offer" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/quotes/q_2/send")?.body).toEqual({
        via: "email",
        message: "Here's our offer",
      }),
    );
    expect((await screen.findByTestId("quote-opens")).textContent).toContain("Opened 3 times");
    expect(screen.getByRole("button", { name: "Send again" })).toBeTruthy();
    // FR-2.8: a new link, after a warning that the old one stops.
    const newLink = screen.getByRole("button", { name: /New link/ });
    const question = async () => {
      fireEvent.click(newLink);
      return within(await screen.findByRole("dialog", { name: /The old link stops working at once/ }));
    };
    // Cancel and Escape change nothing.
    fireEvent.click((await question()).getByRole("button", { name: "Cancel" }));
    await question();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.some((c) => c.path === "/quotes/q_2/link/reset")).toBe(false);
    fireEvent.click((await question()).getByRole("button", { name: "Yes, go ahead" }));
    expect(await screen.findByText("New link made. Copy it and send it to the client.")).toBeTruthy();
    expect(calls.some((c) => c.path === "/quotes/q_2/link/reset")).toBe(true);
  });
});

describe("quote versions and acceptance (FR-4.6)", () => {
  const base = {
    leadId: null,
    clientName: "Nusrat Jahan",
    clientPhone: null,
    clientEmail: null,
    title: "Holud night",
    eventDate: null,
    guests: 80,
    currency: "BDT",
    discountBp: 0,
    vatBp: 1500,
    notes: null,
    terms: null,
    validUntil: "2027-01-10",
    version: 3,
    lines: [
      {
        section: null,
        catalogItemId: null,
        name: "Stage",
        description: null,
        unit: "each",
        qtyMilli: 1000,
        unitPriceMinor: 45_000,
        unitCostMinor: 100,
        discountBp: 0,
      },
    ],
    sentAt: null,
    sentVia: null,
    link: null,
    firstOpenedAt: null,
    lastOpenedAt: null,
    openCount: 0,
    previousId: null,
    nextId: null,
    changeNote: null,
    changesRequestedAt: null,
    acceptedAt: null,
    acceptedName: null,
  };

  it("shows the client's note on the new version, with a link to the one they saw", async () => {
    fakeApi({
      ...AGENCY_ROUTES,
      "/quotes/q_v2": () => ({
        status: 200,
        body: {
          ...base,
          id: "q_v2",
          number: 7,
          revision: 2,
          status: "draft",
          previousId: "q_v1",
          changeNote: "Add mehendi",
        },
      }),
      "/catalog": () => ({ status: 200, body: { items: [], packages: [] } }),
      "/reminders/due": () => ({ status: 200, body: { reminders: [] } }),
    });
    render(<App history={at("/quotes/q_v2")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    expect(await screen.findByText("“Add mehendi”")).toBeTruthy();
    expect(screen.getByText(/Q-0007 v2/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "See the version they saw" }).getAttribute("href")).toBe("/quotes/q_v1");
  });

  it("shows who accepted and locks the quote", async () => {
    fakeApi({
      ...AGENCY_ROUTES,
      "/quotes/q_ok": () => ({
        status: 200,
        body: {
          ...base,
          id: "q_ok",
          number: 8,
          revision: 1,
          status: "accepted",
          acceptedAt: "2026-12-13T10:00:00.000Z",
          acceptedName: "Nusrat Jahan",
        },
      }),
      "/catalog": () => ({ status: 200, body: { items: [], packages: [] } }),
      "/reminders/due": () => ({ status: 200, body: { reminders: [] } }),
    });
    render(<App history={at("/quotes/q_ok")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    expect((await screen.findByTestId("quote-accepted")).textContent).toContain("Accepted by Nusrat Jahan");
    expect(screen.queryByRole("button", { name: /^Send/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  });
});

describe("invoices (FR-10.2)", () => {
  it("lists what's owed and records a bKash payment", async () => {
    let paid = 0;
    const inv = () => ({
      id: "i_1",
      number: "INV-2026-0001",
      quoteId: null,
      clientName: "Farhana Akter",
      title: "Wedding deposit",
      currency: "BDT",
      issueDate: "2026-12-13",
      dueDate: "2026-12-20",
      status: paid ? "partially_paid" : "sent",
      overdue: false,
      subtotalMinor: 10_000_000,
      vatMinor: 1_500_000,
      totalMinor: 11_500_000,
      paidMinor: paid,
      balanceMinor: 11_500_000 - paid,
      voidReason: null,
      lines: [
        { description: "Deposit", qtyMilli: 1000, unitPriceMinor: 10_000_000, vatBp: 1500, amountMinor: 10_000_000 },
      ],
      payments: paid ? [{ id: "p_1", amountMinor: paid, method: "bkash", paidOn: "2026-12-13", reference: "TX9" }] : [],
    });
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/invoices": () => ({ status: 200, body: { invoices: [inv()] } }),
      "/invoices/i_1": () => ({ status: 200, body: inv() }),
      "/invoices/i_1/payments": () => {
        paid = 5_000_000;
        return { status: 200, body: inv() };
      },
      "/reminders/due": () => ({ status: 200, body: { reminders: [] } }),
    });
    render(<App history={at("/finance")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    fireEvent.click(await screen.findByText("INV-2026-0001"));
    expect(screen.getByTestId("inv-owed").textContent).toContain("115,000.00");
    const dialog = await screen.findByRole("dialog", { name: "INV-2026-0001" });
    // FR-10.1: the invoice prints on its own, or saves as PDF from the print dialog.
    const print = vi.fn();
    vi.stubGlobal("print", print);
    fireEvent.click(await within(dialog).findByRole("button", { name: /Print or save as PDF/ }));
    expect(print).toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Amount (৳)"), { target: { value: "50000" } });
    fireEvent.change(within(dialog).getByLabelText("Method"), { target: { value: "bkash" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Record payment" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/invoices/i_1/payments")?.body).toMatchObject({
        amountMinor: 5_000_000,
        method: "bkash",
      }),
    );
    expect((await within(dialog).findByTestId("inv-balance")).textContent).toContain("65,000.00");
  });
});

describe("speaking a request (FR-16.6)", () => {
  const setup = async (mic: () => Promise<unknown>, heard = "Wedding for 200 guests") => {
    class FakeRecorder {
      static isTypeSupported = (t: string) => t === "audio/mp4";
      state = "inactive";
      mimeType = "audio/mp4";
      ondataavailable?: (e: { data: Blob }) => void;
      onstop?: () => void;
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["sound"]) });
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: mic } });
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/ai": () => ({ status: 200, body: { enabled: true } }),
      "/quotes": () => ({ status: 200, body: { quotes: [] } }),
      "/quotes/ai-listen": () => ({ status: 200, body: { text: heard } }),
    });
    render(<App history={at("/quotes")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    fireEvent.click(await screen.findByRole("button", { name: /Quote from a message/ }));
    const dialog = within(await screen.findByRole("dialog", { name: "Quote from a message" }));
    return { calls, dialog, box: dialog.getByLabelText("The client's message") as HTMLTextAreaElement };
  };
  const listens = (calls: { path: string }[]) => calls.filter((c) => c.path === "/quotes/ai-listen");

  it("adds what was said to the message and lets go of the microphone", async () => {
    const stop = vi.fn();
    const { calls, dialog, box } = await setup(async () => ({ getTracks: () => [{ stop }] }));
    fireEvent.change(box, { target: { value: "From Tania." } });
    fireEvent.change(dialog.getByLabelText("Language you speak"), { target: { value: "bn" } });
    fireEvent.click(dialog.getByRole("button", { name: /Speak/ }));
    fireEvent.click(await dialog.findByRole("button", { name: /Stop 0:00/ }));
    await waitFor(() => expect(box.value).toBe("From Tania.\nWedding for 200 guests"));
    expect(stop).toHaveBeenCalled();
    expect(listens(calls)[0]).toMatchObject({
      body: { audio: `data:audio/mp4;base64,${btoa("sound")}`, language: "bn" },
    });
  });

  it("explains a blocked microphone and silence", async () => {
    const blocked = await setup(async () => Promise.reject(new Error("denied")));
    fireEvent.click(blocked.dialog.getByRole("button", { name: /Speak/ }));
    expect((await blocked.dialog.findByRole("alert")).textContent).toContain("can't use the microphone");
    cleanup();
    const silent = await setup(async () => ({ getTracks: () => [] }), "");
    fireEvent.click(silent.dialog.getByRole("button", { name: /Speak/ }));
    fireEvent.click(await silent.dialog.findByRole("button", { name: /Stop/ }));
    expect((await silent.dialog.findByRole("alert")).textContent).toContain("Nothing was heard");
  });

  it("sends nothing when the window is closed while recording", async () => {
    const stop = vi.fn();
    const { calls, dialog } = await setup(async () => ({ getTracks: () => [{ stop }] }));
    fireEvent.click(dialog.getByRole("button", { name: /Speak/ }));
    await dialog.findByRole("button", { name: /Stop/ });
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(stop).toHaveBeenCalled());
    expect(listens(calls)).toHaveLength(0);
  });
});

describe("a sleeping server (BRD R6)", () => {
  it("counts the wait, then opens by itself", async () => {
    let up = false;
    const calls = fakeApi({
      "/auth/demo": () =>
        up ? { status: 200, body: { ready: true } } : { status: 503, body: { status: 503, title: "Unavailable" } },
    });
    render(<App history={at("/sign-in")} waitForServer />);
    expect(await screen.findByText("Waking up the server")).toBeTruthy();
    expect(screen.getByTestId("wake-count").textContent).toMatch(/^[2-9]s$/);
    // Asking for a session now would sign a returning person out.
    expect(calls.some((c) => c.path === "/auth/refresh")).toBe(false);
    up = true;
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
  }, 15_000);

  it("goes straight in when the server is awake, even where there is no demo", async () => {
    fakeApi({ "/auth/demo": () => ({ status: 404, body: { status: 404, title: "Not found" } }) });
    render(<App history={at("/sign-in")} waitForServer />);
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByTestId("wake-count")).toBeNull();
  });

  it("keeps someone signed in when the server naps during a token refresh", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let status = 503;
      const calls = fakeApi({
        ...AGENCY_ROUTES,
        "/auth/refresh": () => ({ status, body: { status, title: "No" } }),
      });
      render(<App history={at("/")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
      await screen.findByRole("heading", { name: "Dashboard" });
      const refreshes = () => calls.filter((c) => c.path === "/auth/refresh").length;
      await act(async () => void vi.advanceTimersByTime(12 * 60_000));
      await waitFor(() => expect(refreshes()).toBeGreaterThan(0));
      expect(screen.getByRole("heading", { name: "Dashboard" })).toBeTruthy();
      status = 401;
      await act(async () => void vi.advanceTimersByTime(12 * 60_000));
      expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the public demo (FR-1.15)", () => {
  const me = { id: "u_d", email: "visitor@demo.invalid", name: "Demo Visitor", demo: true, memberships: [] };

  it("opens from its own link, says what it is, and can be left", async () => {
    fakeApi({
      ...AGENCY_ROUTES,
      "/auth/me": () => ({ status: 200, body: me }),
      "/auth/demo": () => ({
        status: 200,
        body: { accessToken: fakeJwt({ tid: "t_1" }), expiresIn: 900, ready: true },
      }),
      "/auth/logout": () => ({ status: 204 }),
    });
    render(<App history={at("/demo")} />);
    expect(await screen.findByText("This is a demo.")).toBeTruthy();
    expect(screen.queryByText(/trial · ends/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Leave the demo" }));
    expect(await screen.findByRole("link", { name: "Look around the demo" })).toBeTruthy();
  });

  it("isn't offered where there is none, and explains a refusal", async () => {
    fakeApi({ "/auth/demo": () => ({ status: 404, body: { status: 404, title: "Not found" } }) });
    render(<App history={at("/sign-in")} />);
    await screen.findByRole("heading", { name: "Sign in" });
    expect(screen.queryByRole("link", { name: "Look around the demo" })).toBeNull();
    cleanup();
    render(<App history={at("/demo")} />);
    expect((await screen.findByRole("alert")).textContent).toContain("Not found");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("refunds (FR-10.7)", () => {
  it("gives back part of a payment, refuses too much, and shows sums that add up", async () => {
    let back = 0;
    const inv = () => ({
      id: "i_1",
      number: "INV-2026-0001",
      quoteId: null,
      clientName: "Farhana Akter",
      clientEmail: "farhana@example.test",
      title: "Wedding deposit",
      currency: "BDT",
      issueDate: "2026-12-01",
      dueDate: "2026-12-20",
      status: "paid",
      overdue: false,
      subtotalMinor: 10_000_000,
      vatMinor: 0,
      totalMinor: 10_000_000,
      paidMinor: 10_000_000 - back,
      creditedMinor: back,
      balanceMinor: 0,
      voidReason: null,
      lines: [],
      payments: [
        {
          id: "p_1",
          amountMinor: 10_000_000,
          method: "sslcommerz",
          paidOn: "2026-12-02",
          reference: "V1",
          refundedMinor: back,
        },
      ],
      refunds: back
        ? [
            {
              id: "r_1",
              amountMinor: back,
              method: "sslcommerz",
              refundedOn: "2026-12-12",
              reason: "Cancelled",
              reference: null,
            },
          ]
        : [],
    });
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/invoices": () => ({ status: 200, body: { invoices: [inv()] } }),
      "/invoices/i_1": () => ({ status: 200, body: inv() }),
      "/invoices/i_1/refunds": () => {
        back = 4_000_000;
        return { status: 200, body: inv() };
      },
      "/reminders/due": () => ({ status: 200, body: { reminders: [] } }),
    });
    render(<App history={at("/finance")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    fireEvent.click(await screen.findByText("INV-2026-0001"));
    const dialog = await screen.findByRole("dialog", { name: "INV-2026-0001" });
    fireEvent.click(await within(dialog).findByRole("button", { name: /^Refund:/ }));
    const form = within(within(dialog).getByRole("form", { name: "Give money back" }));
    expect(form.getByText(/SSLCommerz panel first.*gets an email/)).toBeTruthy();
    fireEvent.change(form.getByLabelText("Amount (৳)"), { target: { value: "100001" } });
    expect(form.getByRole("alert").textContent).toContain("100,000.00");
    expect((form.getByRole("button", { name: "Record refund" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(form.getByLabelText("Amount (৳)"), { target: { value: "40000" } });
    fireEvent.change(form.getByLabelText("Why? The client sees this"), { target: { value: "Cancelled" } });
    fireEvent.click(form.getByRole("button", { name: "Record refund" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/invoices/i_1/refunds")?.body).toMatchObject({
        paymentId: "p_1",
        amountMinor: 4_000_000,
        method: "sslcommerz",
        reason: "Cancelled",
        owedAgain: false,
      }),
    );
    expect((await within(dialog).findByText(/^Refunded/)).textContent).toContain("Cancelled");
    expect(within(dialog).getByText("Taken off this invoice").parentElement!.textContent).toContain("40,000.00");
    expect(within(dialog).queryByRole("form", { name: "Give money back" })).toBeNull();
  });
});

describe("vendor bills (FR-7.5)", () => {
  it("shows what is owed by age, highlights late bills and pays part of one", async () => {
    const bill = {
      id: "b_1",
      bookingId: "k_1",
      eventId: "e_1",
      eventName: "Office dinner",
      vendorName: "Dhaka Kitchen",
      what: "Dinner for 80",
      reference: "DK-17",
      amountMinor: 5_000_000,
      paidMinor: 3_000_000,
      balanceMinor: 2_000_000,
      currency: "BDT",
      dueDate: "2026-11-03",
      status: "overdue",
      daysLate: 40,
      payments: [{ amountMinor: 3_000_000, method: "bkash", paidOn: "2026-12-01" }],
    };
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/invoices": () => ({ status: 200, body: { invoices: [] } }),
      "/invoices/claims": () => ({ status: 200, body: { claims: [] } }),
      "/reminders/due": () => ({ status: 200, body: { reminders: [] } }),
      "/bills": () => ({
        status: 200,
        body: {
          bills: [bill],
          aging: [
            {
              currency: "BDT",
              notYetDue: 0,
              late1to30: 0,
              late31to60: 2_000_000,
              late61to90: 0,
              lateOver90: 0,
              totalMinor: 2_000_000,
            },
          ],
        },
      }),
      "/bills/b_1/payments": () => ({ status: 201, body: { id: "p_1" } }),
      "/events": () => ({ status: 200, body: { events: [{ id: "e_1", name: "Office dinner" }] } }),
      "/team": () => ({
        status: 200,
        body: {
          members: [
            { userId: "u_rahim", name: "Rahim" },
            { userId: "u_karim", name: "Karim" },
          ],
        },
      }),
      "/reimbursements": (body) =>
        body
          ? { status: 201, body: { id: "st_1" } }
          : {
              status: 200,
              body: {
                balances: [
                  { party: "u_karim", balanceMinor: 200_000 },
                  { party: "u_rahim", balanceMinor: -200_000 },
                ],
                suggested: [{ from: "u_rahim", to: "u_karim", amountMinor: 200_000 }],
                history: [],
              },
            },
      "/ledger": () => ({
        status: 200,
        body: {
          entries: [
            {
              id: "x_1",
              direction: "in",
              date: "2026-12-10",
              amountMinor: 2_000_000,
              currency: "BDT",
              method: "bank",
              eventId: "e_1",
              party: "Acme Ltd",
              detail: "INV-2026-0001 · Deposit",
              reference: "TX1",
            },
            {
              id: "x_2",
              direction: "out",
              date: "2026-12-06",
              amountMinor: 1_500_000,
              currency: "BDT",
              method: "cash",
              eventId: "e_1",
              party: "Light House",
              detail: "Stage lights",
              reference: null,
            },
          ],
          totals: [{ currency: "BDT", inMinor: 2_000_000, outMinor: 1_500_000, netMinor: 500_000 }],
        },
      }),
    });
    render(<App history={at("/finance")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    const aging = await screen.findByTestId("aging-BDT");
    expect(aging.textContent).toContain("31–60 days late");
    expect(aging.textContent).toContain("20,000.00");
    const row = screen.getByTestId("bill-b_1");
    expect(row.textContent).toContain("40 days late");
    expect(row.textContent).toContain("Office dinner");
    expect(calls.find((c) => c.path === "/bills")?.query).toBe("open=1");
    // FR-10.8: the ledger shows money in and out with totals, and filters by method.
    const totals = await screen.findByTestId("ledger-BDT");
    expect(totals.textContent).toContain("Money in");
    expect(totals.textContent).toContain("5,000.00");
    expect(screen.getByText("−৳15,000.00", { exact: false })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Method"), { target: { value: "cash" } });
    await waitFor(() => expect(calls.some((c) => c.path === "/ledger" && c.query === "method=cash")).toBe(true));
    // FR-11.4: who is owed what, and one click records a suggested settle-up payment.
    expect((await screen.findByTestId("reim-u_karim")).textContent).toBe("Karim is owed ৳2,000.00");
    expect(screen.getByTestId("reim-u_rahim").textContent).toBe("Rahim owes ৳2,000.00");
    expect(screen.getByText("Settle up in 1 payment")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mark as paid" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/reimbursements" && c.body)?.body).toMatchObject({
        from: "u_rahim",
        to: "u_karim",
        amountMinor: 200_000,
        currency: "BDT",
      }),
    );
    fireEvent.click(within(row).getByRole("button", { name: "Pay" }));
    fireEvent.change(within(row).getByLabelText("Amount to pay: Dhaka Kitchen"), { target: { value: "15000" } });
    fireEvent.change(within(row).getByLabelText("Paid by"), { target: { value: "bank" } });
    fireEvent.click(within(row).getByRole("button", { name: "Record payment" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/bills/b_1/payments")?.body).toMatchObject({
        amountMinor: 1_500_000,
        method: "bank",
      }),
    );
  });
});

describe("events (FR-6.1)", () => {
  it("starts an event with no sessions from a template (FR-6.2)", async () => {
    let applied = false;
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/events/e_9": () => ({
        status: 200,
        body: {
          id: "e_9",
          quoteId: null,
          leadId: null,
          name: "Rina & Arif",
          type: "wedding",
          startDate: "2027-02-10",
          venue: null,
          clientName: "Rina",
          clientPhone: null,
          guests: 300,
          status: "confirmed",
          nextStatuses: [],
          currency: "BDT",
          revenueMinor: 0,
          budgetMinor: 0,
          budgetAlerts: [],
        },
      }),
      "/events/e_9/agenda": () => ({ status: 200, body: { items: [], conflicts: 0 } }),
      "/event-templates": () => ({
        status: 200,
        body: {
          templates: [
            {
              id: "wedding",
              name: "Wedding: holud, biye and bou-bhat",
              days: ["Gaye holud", "Biye", "Bou-bhat"],
              sessions: 11,
              tasks: 7,
            },
            {
              id: "tour",
              name: "Tour: three days",
              days: ["Departure", "Sightseeing", "Return"],
              sessions: 8,
              tasks: 3,
            },
          ],
        },
      }),
      "/events/e_9/template": () => {
        applied = true;
        return { status: 201, body: { sessions: 11, tasks: 7, endDate: "2027-02-12" } };
      },
    });
    render(<App history={at("/events/e_9")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    const pick = await screen.findByLabelText("Start from a template");
    await waitFor(() => expect(within(pick).getAllByRole("option")).toHaveLength(3));
    fireEvent.change(pick, { target: { value: "wedding" } });
    expect(screen.getByText("Adds Gaye holud, Biye, Bou-bhat: 11 sessions and 7 tasks")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use template" }));
    await waitFor(() => expect(applied).toBe(true));
    expect(calls.find((c) => c.path === "/events/e_9/template")?.body).toEqual({ template: "wedding" });
  });

  it("shows an event made from a quote, its money and invoices, and moves its status", async () => {
    let status = "confirmed";
    const ev = () => ({
      id: "e_1",
      quoteId: "q_1",
      leadId: null,
      name: "Wedding reception",
      type: "wedding",
      startDate: "2027-02-14",
      venue: null,
      clientName: "Farhana Akter",
      clientPhone: null,
      guests: 250,
      status,
      nextStatuses: status === "confirmed" ? ["live", "completed", "cancelled"] : ["completed"],
      currency: "BDT",
      revenueMinor: 48_587_500,
      budgetMinor: 34_000_000,
      budgetAlerts: [
        { threshold: 80, spentMinor: 30_000_000, budgetMinor: 34_000_000, at: "2026-12-10T08:00:00.000Z" },
        { threshold: 100, spentMinor: 36_000_000, budgetMinor: 34_000_000, at: "2026-12-13T08:00:00.000Z" },
      ],
    });
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/events/e_1": () => ({ status: 200, body: ev() }),
      "/events/e_1/status": () => {
        status = "live";
        return { status: 200, body: ev() };
      },
      "/invoices": () => ({
        status: 200,
        body: {
          invoices: [
            {
              id: "i_1",
              number: "INV-2026-0004",
              title: "Deposit (30%)",
              dueDate: "2026-12-16",
              status: "paid",
              overdue: false,
              totalMinor: 14_576_250,
              paidMinor: 14_576_250,
              currency: "BDT",
            },
          ],
        },
      }),
      "/reminders/due": () => ({ status: 200, body: { reminders: [] } }),
      "/events/e_1/tasks": () => ({
        status: 200,
        body: {
          tasks: [
            {
              id: "t_1",
              eventId: "e_1",
              eventName: "Wedding reception",
              title: "Confirm the venue booking",
              dueDate: "2026-12-16",
              done: false,
            },
          ],
        },
      }),
      "/events/e_1/tasks/t_1": () => ({ status: 200, body: {} }),
      "/events/e_1/bookings": () => ({
        status: 200,
        body: {
          bookings: [
            {
              id: "b_1",
              vendorId: "v_1",
              vendorName: "Dhaka Kitchen",
              category: "catering",
              phone: null,
              service: "Dinner for 250",
              amountMinor: 20_000_000,
              status: "confirmed",
              quality: null,
              onTime: null,
            },
          ],
          totalMinor: 20_000_000,
        },
      }),
      "/bookings/b_1": () => ({ status: 204, body: null }),
      "/events/e_1/agenda": () => ({
        status: 200,
        body: {
          items: [
            {
              id: "a_1",
              title: "Stage entry",
              day: "2027-02-12",
              start: "18:00",
              end: "19:00",
              place: "Main hall",
              staff: ["u_rahim"],
              conflicts: [
                {
                  kind: "overlap",
                  withId: "a_2",
                  withTitle: "Dance",
                  withEvent: null,
                  withTime: "18:30–20:00",
                  userId: null,
                },
                {
                  kind: "staff",
                  withId: "a_9",
                  withTitle: "Welcome",
                  withEvent: "Office dinner",
                  withTime: "18:45–19:15",
                  userId: "u_rahim",
                },
              ],
            },
          ],
        },
      }),
      "/agenda/a_1": () => ({ status: 204, body: null }),
      "/events/e_1/ticket-types": () => ({
        status: 200,
        body: {
          ticketTypes: [
            {
              id: "tt_1",
              name: "Student",
              priceMinor: 0,
              currency: "BDT",
              quantity: 3,
              sold: 2,
              held: 1,
              available: 0,
              salesStart: null,
              salesEnd: null,
              perOrderLimit: 2,
              state: "sold-out",
            },
          ],
        },
      }),
      "/team": () => ({
        status: 200,
        body: {
          myRole: "owner",
          invites: [],
          members: [{ userId: "u_rahim", name: "Rahim", email: "r@x.test", role: "planner", you: false }],
        },
      }),
      "/events/e_1/guests": () => ({
        status: 200,
        body: {
          guests: [
            {
              id: "g_1",
              name: "Shila Akter",
              phone: "01711000111",
              group: "Bride's side",
              plusOnes: 2,
              rsvp: "pending",
              notes: "Vegetarian",
              token: "tok_shila_000000000000000",
              respondedAt: null,
            },
          ],
          counts: { pending: 1, yes: 3, no: 1, maybe: 0, attending: 7 },
        },
      }),
      "/guests/g_1": () => ({ status: 204, body: null }),
      "/expenses/x_2/approve": () => ({ status: 204, body: null }),
      "/expenses": (body) =>
        body
          ? { status: 201, body: {} }
          : {
              status: 200,
              body: {
                expenses: [
                  {
                    id: "x_1",
                    description: "Catering advance",
                    paidTo: "Dhaka Kitchen",
                    amountMinor: 36_000_000,
                    currency: "BDT",
                    method: "bkash",
                    paidOn: "2026-12-13",
                  },
                  {
                    id: "x_2",
                    description: "Generator",
                    paidTo: null,
                    amountMinor: 2_500_000,
                    currency: "BDT",
                    method: "cash",
                    paidOn: "2026-12-13",
                    status: "submitted",
                    reviewComment: null,
                    mine: false,
                    canReview: true,
                  },
                ],
                totalMinor: 36_000_000,
                waitingMinor: 2_500_000,
              },
            },
    });
    render(<App history={at("/events/e_1")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    expect(await screen.findByRole("heading", { name: "Wedding reception" })).toBeTruthy();
    // FR-6.4: the checklist ticks off.
    fireEvent.click(await screen.findByRole("checkbox", { name: "Confirm the venue booking" }));
    await waitFor(() => expect(calls.find((c) => c.path === "/events/e_1/tasks/t_1")?.body).toEqual({ done: true }));
    expect((await screen.findByTestId("ev.collected")).textContent).toContain("145,762.50");
    // FR-11.5: spent more than the budget, so the profit is the price less what was spent.
    await waitFor(() => expect(screen.getByTestId("ev.spent").textContent).toContain("360,000.00"));
    expect(screen.getByTestId("ev.margin").textContent).toContain("125,875.00");
    // FR-11.3: budget use, and the latest warning.
    expect(screen.getByTestId("budget-use").textContent).toBe("৳360,000.00 of ৳340,000.00 (106%)");
    expect(screen.getByRole("alert").textContent).toBe("⚠ Spending reached the full budget on 13 Dec.");
    fireEvent.change(screen.getByLabelText("Expense"), { target: { value: "Stage lights" } });
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "15000" } });
    fireEvent.click(screen.getByRole("button", { name: "Add expense" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/expenses" && c.body)?.body).toMatchObject({
        eventId: "e_1",
        description: "Stage lights",
        amountMinor: 1_500_000,
        method: "cash",
      }),
    );
    // FR-11.2: an expense over the recorder's limit waits; finance approves it.
    expect(screen.getByText("Waiting for approval")).toBeTruthy();
    expect(screen.getByText(/৳25,000.00 waiting for approval/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/expenses/x_2/approve")).toBe(true));
    expect(await screen.findByText("INV-2026-0004")).toBeTruthy();
    // FR-6.3: clashes show in red with the reason; dragging a session saves its new time in 15-minute steps.
    expect(await screen.findByText("⚠ Same place as Dance (18:30–20:00)")).toBeTruthy();
    expect(screen.getByText("⚠ Rahim is also at Welcome (Office dinner), 18:45–19:15")).toBeTruthy();
    expect(screen.getByText("1 session clashes. It is in red below.")).toBeTruthy();
    // FR-6.8: the run sheet lists sessions with staff, then the client and vendors to call, and no money.
    fireEvent.click(screen.getByRole("button", { name: /Run sheet/ }));
    const sheet = await screen.findByRole("dialog", { name: "Run sheet" });
    await waitFor(() => expect(sheet.textContent).toContain("18:00–19:00Stage entryMain hallRahim"));
    expect(sheet.textContent).toContain("Dhaka KitchenDinner for 250");
    expect(sheet.textContent).not.toContain("৳");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Run sheet" })).toBeNull();
    const block = screen.getByTestId("agenda-a_1");
    fireEvent.pointerDown(block, { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(block, { clientY: 160, pointerId: 1 });
    fireEvent.pointerUp(block, { clientY: 160, pointerId: 1 });
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/agenda/a_1")?.body).toEqual({ start: "19:00", end: "20:00" }),
    );
    // FR-6.7: a sold-out free ticket says so; a new paid type posts its price in minor units.
    const tix = await screen.findByTestId("tix-tt_1");
    expect(tix.textContent).toContain("Free");
    expect(tix.textContent).toContain("Sold out");
    expect(tix.textContent).toContain("2 sold, 1 held, of 3");
    fireEvent.change(screen.getByLabelText("Ticket name (e.g. Early bird)"), { target: { value: "VIP" } });
    fireEvent.change(screen.getByLabelText("Price"), { target: { value: "5000" } });
    fireEvent.change(screen.getByLabelText("How many"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Add ticket type" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/events/e_1/ticket-types" && c.body)?.body).toMatchObject({
        name: "VIP",
        priceMinor: 500_000,
        quantity: 20,
        perOrderLimit: 10,
      }),
    );
    // FR-6.6: guests by group with live counts; the planner records an RSVP by hand.
    expect((await screen.findByTestId("guest-counts")).textContent).toBe("7 comingWaiting: 1Yes: 3Maybe: 0No: 1");
    expect(screen.getByText("Bride's side")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("RSVP: Shila Akter"), { target: { value: "yes" } });
    await waitFor(() => expect(calls.find((c) => c.path === "/guests/g_1")?.body).toEqual({ rsvp: "yes" }));
    expect(
      screen
        .getByRole("link", { name: "Send on WhatsApp" })
        .getAttribute("href")
        ?.startsWith("https://wa.me/8801711000111?text="),
    ).toBe(true);
    // FR-7.6: rate a confirmed vendor; the first score fills both until the other is picked.
    fireEvent.change(await screen.findByLabelText("Work: Dhaka Kitchen"), { target: { value: "4" } });
    await waitFor(() => expect(calls.find((c) => c.path === "/bookings/b_1")?.body).toEqual({ quality: 4, onTime: 4 }));
    fireEvent.click(screen.getByRole("button", { name: "Start (Live)" }));
    await waitFor(() => expect(calls.find((c) => c.path === "/events/e_1/status")?.body).toEqual({ status: "live" }));
    expect(await screen.findByRole("button", { name: "Mark completed" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit date, venue and guests" }));
    fireEvent.change(screen.getByLabelText("Venue"), { target: { value: "Bashundhara Convention Hall" } });
    expect((screen.getByLabelText("Budget") as HTMLInputElement).value).toBe("340000");
    fireEvent.change(screen.getByLabelText("Budget"), { target: { value: "400000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/events/e_1" && c.body)?.body).toMatchObject({
        venue: "Bashundhara Convention Hall",
        startDate: "2027-02-14",
        guests: 250,
        budgetMinor: 40_000_000,
      }),
    );
  });
});

describe("clients (FR-4.1)", () => {
  it("shows lifetime revenue and the client's quotes, events and invoices", async () => {
    fakeApi({
      ...AGENCY_ROUTES,
      "/leads/contacts": () => ({
        status: 200,
        body: {
          clients: [
            {
              id: "c_1",
              name: "Farhana Akter",
              phone: "01711223344",
              email: null,
              enquiries: 2,
              won: 1,
              lastEnquiryAt: "2026-12-10T10:00:00.000Z",
            },
          ],
        },
      }),
      "/invoices": () => ({
        status: 200,
        body: {
          invoices: [
            {
              id: "i_1",
              number: "INV-2026-0001",
              clientPhone: "+8801711223344",
              title: "Deposit (30%)",
              status: "paid",
              overdue: false,
              totalMinor: 6_000_000,
              paidMinor: 6_000_000,
              balanceMinor: 0,
              currency: "BDT",
            },
            {
              id: "i_2",
              number: "INV-2026-0002",
              clientPhone: "+8801711223344",
              title: "Second payment (50%)",
              status: "sent",
              overdue: false,
              totalMinor: 10_000_000,
              paidMinor: 0,
              balanceMinor: 10_000_000,
              currency: "BDT",
            },
          ],
        },
      }),
      "/quotes": () => ({
        status: 200,
        body: {
          quotes: [{ id: "q_1", number: 4, revision: 2, title: "Wedding", status: "accepted", totalMinor: 20_000_000 }],
        },
      }),
      "/events": () => ({
        status: 200,
        body: { events: [{ id: "e_1", name: "Wedding reception", startDate: "2027-02-14", status: "confirmed" }] },
      }),
      "/reminders/due": () => ({ status: 200, body: { reminders: [] } }),
    });
    render(<App history={at("/clients")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    await waitFor(() => expect(screen.getByTestId("client-revenue").textContent).toContain("60,000.00"));
    fireEvent.click(screen.getByText("Farhana Akter"));
    const dialog = await screen.findByRole("dialog", { name: "Farhana Akter" });
    await waitFor(() => expect(within(dialog).getByTestId("client-lifetime").textContent).toContain("60,000.00"));
    expect(await within(dialog).findByText("Q-0004 v2")).toBeTruthy();
    expect(await within(dialog).findByText("Wedding reception")).toBeTruthy();
    expect(within(dialog).getByText(/INV-2026-0002/)).toBeTruthy();
  });
});

describe("team (FR-2.4)", () => {
  it("lists members and invites someone by email with a role", async () => {
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/tenant/branding": (body) => ({
        status: 200,
        body: body ?? { color: "#ffd400", logoUrl: null, senderName: null, footer: "Gulshan 2, Dhaka" },
      }),
      "/team": () => ({
        status: 200,
        body: {
          myRole: "owner",
          members: [
            { userId: "u_1", name: "Ayesha Rahman", email: "ayesha@example.test", role: "owner", you: true },
            { userId: "u_2", name: "Karim", email: "karim@example.test", role: "planner", you: false, suspended: true },
          ],
          invites: [],
        },
      }),
      "/team/members/u_2/resume": () => ({ status: 204 }),
      "/team/members/u_2": () => ({ status: 204 }),
      "/audit-log": () => ({ status: 200, body: { entries: [], actions: [] } }),
      "/team/invites": () => ({
        status: 201,
        body: { id: "i_1", email: "rina@example.test", role: "finance", expiresAt: "2026-12-20T00:00:00.000Z" },
      }),
    });
    render(<App history={at("/settings")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    expect(await screen.findByText("Ayesha Rahman", { selector: "b" })).toBeTruthy();
    // FR-2.4: a suspended member is marked, and the owner can resume them.
    expect(screen.getByText("Suspended")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/team/members/u_2/resume")).toBe(true));
    // FR-2.10: planner and finance together.
    fireEvent.change(screen.getByLabelText("Role: Karim"), { target: { value: "planner+finance" } });
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/team/members/u_2")?.body).toEqual({ roles: ["planner", "finance"] }),
    );
    expect(screen.getByRole("option", { name: "Planner + Finance" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "rina@example.test" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "finance" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/team/invites")?.body).toEqual({
        email: "rina@example.test",
        role: "finance",
      }),
    );
    // FR-1.6: a light brand colour warns about contrast; a darker one saves without a warning.
    expect((await screen.findByRole("alert")).textContent).toContain("WCAG AA needs 4.5:1");
    expect(screen.getByTestId("brand-preview").textContent).toContain("Gulshan 2, Dhaka");
    fireEvent.change(screen.getByLabelText("Colour code"), { target: { value: "#1f4e8c" } });
    expect(screen.queryByText(/WCAG AA needs/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save branding" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/tenant/branding" && c.body)?.body).toMatchObject({
        color: "#1f4e8c",
        footer: "Gulshan 2, Dhaka",
      }),
    );
  });

  it("shows the audit log to the owner with names, filters and a CSV, and hides it from planners (FR-14.4)", async () => {
    const team = (myRole: string) => ({
      status: 200,
      body: {
        myRole,
        members: [{ userId: "u_1", name: "Ayesha Rahman", email: "ayesha@example.test", role: myRole, you: true }],
        invites: [],
      },
    });
    let role = "owner";
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/tenant/branding": () => ({
        status: 200,
        body: { color: null, logoUrl: null, senderName: null, footer: null, contactPhone: null },
      }),
      "/team": () => team(role),
      "/audit-log": () => ({
        status: 200,
        body: {
          entries: [
            {
              id: "a_2",
              at: "2026-12-13T05:00:00.000Z",
              actorId: "u_1",
              action: "bill.paid",
              entity: "bill",
              entityId: "b_1",
              summary: {
                billId: "b_1",
                vendorName: "Dhaka Kitchen",
                amount: { amountMinor: 1_500_000, currency: "BDT" },
                method: "cash",
              },
            },
            {
              id: "a_1",
              at: "2026-12-12T05:00:00.000Z",
              actorId: null,
              action: "lead.created",
              entity: "lead",
              entityId: "l_1",
              summary: { leadId: "l_1", channel: "form" },
            },
          ],
          actions: ["bill.paid", "lead.created"],
        },
      }),
    });
    const { unmount } = render(
      <App history={at("/settings")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />,
    );
    const rows = await screen.findAllByTestId("audit-entry");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("Ayesha Rahman");
    expect(rows[0]!.textContent).toContain("Vendor bill paid");
    expect(rows[0]!.textContent).toContain("Dhaka Kitchen");
    expect(rows[0]!.textContent).toContain("15,000.00");
    expect(rows[0]!.textContent).not.toContain("b_1");
    expect(rows[1]!.textContent).toContain("Rally or the client");
    expect(rows[1]!.textContent).toContain("New enquiry");
    // Filters go to the API.
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "bill.paid" } });
    fireEvent.change(screen.getByLabelText("Person"), { target: { value: "u_1" } });
    await waitFor(() =>
      expect(calls.some((c) => c.path === "/audit-log" && c.query === "action=bill.paid&actorId=u_1")).toBe(true),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Download CSV" })).toHaveProperty("disabled", false));
    unmount();

    // A planner doesn't see it, and the screen never asks for it.
    role = "planner";
    calls.length = 0;
    render(<App history={at("/settings")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    expect(await screen.findByText("Ayesha Rahman", { selector: "b" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Audit log" })).toBeNull();
    expect(calls.some((c) => c.path === "/audit-log")).toBe(false);
  });

  it("says plainly when the trial has ended and the agency is read-only (FR-1.4)", async () => {
    fakeApi(AGENCY_ROUTES);
    render(
      <App
        history={at("/")}
        session={{
          ...DEMO_SESSION,
          tenantId: "t_1",
          accessToken: "at",
          agencyStatus: "read_only",
          trialEndsAt: "2026-12-01T00:00:00Z",
        }}
      />,
    );
    const banner = await screen.findByTestId("read-only");
    expect(banner.textContent).toContain("Your free trial has ended.");
    expect(banner.textContent).toContain("export everything");
    expect(screen.queryByText(/Pro trial · ends/)).toBeNull();
  });

  it("shows the upgrade note when the plan is full (FR-1.2)", async () => {
    fakeApi({
      ...AGENCY_ROUTES,
      "/tenant/branding": () => ({
        status: 200,
        body: { color: null, logoUrl: null, senderName: null, footer: null, contactPhone: null },
      }),
      "/team": () => ({
        status: 200,
        body: {
          myRole: "owner",
          members: [{ userId: "u_1", name: "Ayesha Rahman", email: "a@example.test", role: "owner", you: true }],
          invites: [],
        },
      }),
      "/audit-log": () => ({ status: 200, body: { entries: [], actions: [] } }),
      "/team/invites": () => ({
        status: 402,
        body: {
          status: 402,
          title: "Your plan's limit is reached",
          detail: "Your starter plan has room for 3 people, counting open invitations. Remove someone, or upgrade.",
        },
      }),
    });
    render(<App history={at("/settings")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "rina@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    const note = await screen.findByTestId("plan-limit");
    expect(note.textContent).toContain("Your plan's limit is reached.");
    expect(note.textContent).toContain("room for 3 people");
    fireEvent.click(within(note).getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("plan-limit")).toBeNull();
  });

  it("joins from the emailed link with a name and password", async () => {
    const calls = fakeApi({
      "/public/invites/tok123456789012345678901": () => ({
        status: 200,
        body: { email: "rina@example.test", role: "planner", hasAccount: false },
      }),
      "/public/invites/tok123456789012345678901/accept": () => ({ status: 200, body: { email: "rina@example.test" } }),
    });
    render(<App history={at("/join?token=tok123456789012345678901")} />);
    expect(await screen.findByText(/joining as Planner with rina@example.test/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Rina" } });
    fireEvent.change(screen.getByLabelText(/New password/), { target: { value: "a-long-password-9" } });
    fireEvent.click(screen.getByRole("button", { name: "Join the team" }));
    expect(await screen.findByText(/You're in/)).toBeTruthy();
    expect(calls.find((c) => c.path.endsWith("/accept"))?.body).toEqual({
      name: "Rina",
      password: "a-long-password-9",
    });
  });
});

describe("payments to check (FR-10.4)", () => {
  it("shows what clients reported and verifies one", async () => {
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/invoices": () => ({ status: 200, body: { invoices: [] } }),
      "/invoices/claims": () => ({
        status: 200,
        body: {
          claims: [
            {
              id: "c_1",
              invoiceNumber: "INV-2026-0007",
              clientName: "Nusrat",
              amountMinor: 1_000_000,
              currency: "BDT",
              method: "bkash",
              reference: "TXN8K2J9Q",
              paidOn: "2026-12-13",
            },
          ],
        },
      }),
      "/invoices/claims/c_1/verify": () => ({ status: 204 }),
    });
    render(<App history={at("/finance")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    const claim = await screen.findByTestId("claim");
    expect(claim.textContent).toContain("TXN8K2J9Q");
    expect(claim.textContent).toContain("INV-2026-0007");
    fireEvent.click(within(claim).getByRole("button", { name: /Verify/ }));
    await waitFor(() => expect(calls.some((c) => c.path === "/invoices/claims/c_1/verify")).toBe(true));
  });
});

describe("vendors (FR-7.1)", () => {
  it("lists vendors and adds one", async () => {
    const calls = fakeApi({
      ...AGENCY_ROUTES,
      "/vendors": (body) =>
        body
          ? { status: 201, body: { id: "v_2", bookings: 0, ...(body as object) } }
          : {
              status: 200,
              body: {
                vendors: [
                  {
                    id: "v_1",
                    name: "Dhaka Kitchen",
                    category: "catering",
                    phone: "01711000000",
                    email: null,
                    notes: null,
                    bookings: 3,
                    rating: 4.5,
                    ratings: 2,
                  },
                ],
              },
            },
    });
    render(<App history={at("/vendors")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    expect(await screen.findByText("Dhaka Kitchen")).toBeTruthy();
    expect(screen.getByText("3 bookings")).toBeTruthy();
    // FR-7.6: the average rating shows in the directory.
    expect(screen.getByTestId("rating-v_1").textContent).toBe("★ 4.5 · 2 ratings");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Bloom Decor" } });
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "decor" } });
    fireEvent.click(screen.getByRole("button", { name: "Add vendor" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/vendors" && c.body)?.body).toMatchObject({
        name: "Bloom Decor",
        category: "decor",
      }),
    );
  });
});

describe("dashboard work row (FR-14.1)", () => {
  it("shows upcoming events, money owed with overdue invoices, and tasks due", async () => {
    fakeApi({
      ...AGENCY_ROUTES,
      "/leads": () => ({ status: 200, body: { leads: [] } }),
      "/events": () => ({
        status: 200,
        body: { events: [{ id: "e_1", name: "Rahman wedding", startDate: "2099-02-14", status: "confirmed" }] },
      }),
      "/invoices": () => ({
        status: 200,
        body: {
          invoices: [
            {
              id: "i_1",
              number: "INV-2026-0003",
              clientName: "Rahman",
              status: "sent",
              overdue: true,
              balanceMinor: 5_000_000,
              currency: "BDT",
            },
            {
              id: "i_2",
              number: "INV-2026-0004",
              clientName: "Acme",
              status: "partially_paid",
              overdue: false,
              balanceMinor: 2_500_000,
              currency: "BDT",
            },
            {
              id: "i_3",
              number: "INV-2026-0005",
              clientName: "Acme",
              status: "paid",
              overdue: false,
              balanceMinor: 0,
              currency: "BDT",
            },
          ],
        },
      }),
      "/events/tasks/due": () => ({
        status: 200,
        body: {
          tasks: [
            {
              id: "t_1",
              eventId: "e_1",
              eventName: "Rahman wedding",
              title: "Confirm the venue booking",
              dueDate: "2026-12-01",
              done: false,
            },
          ],
        },
      }),
    });
    render(<App history={at("/")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    expect(await screen.findByText("Rahman wedding")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("dash-owed").textContent).toContain("75,000.00"));
    expect(screen.getByTestId("dash-overdue").textContent).toBe("Overdue invoices: 1");
    expect(await screen.findByText("Confirm the venue booking")).toBeTruthy();
  });
});

describe("my account (FR-2.6, FR-2.7)", () => {
  it("saves the name and language, lists devices, signs out the others and changes the password", async () => {
    let name = "Demo Planner";
    let devices = [
      {
        id: "s_here",
        current: true,
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
        createdAt: "2026-12-01T10:00:00.000Z",
        lastUsedAt: new Date().toISOString(),
      },
      {
        id: "s_phone",
        current: false,
        userAgent: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
        createdAt: "2026-12-05T10:00:00.000Z",
        lastUsedAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
      },
    ];
    const calls = fakeApi({
      "/auth/me": (b) => {
        if (b) name = (b as { name: string }).name;
        return { status: 200, body: { id: "u_1", email: "dana@alpha.test", name, language: "en", memberships: [] } };
      },
      "/auth/sessions": () => ({ status: 200, body: { sessions: devices } }),
      "/auth/sessions/sign-out-others": () => {
        devices = devices.filter((d) => d.current);
        return { status: 200, body: { signedOut: 1 } };
      },
      "/auth/password": (b) =>
        (b as { currentPassword: string }).currentPassword === "old secret phrase"
          ? { status: 204 }
          : { status: 400, body: { status: 400, title: "Invalid request", detail: "Your current password is wrong" } },
      "/reminders/due": () => ({ status: 200, body: { reminders: [] } }),
    });
    render(<App history={at("/account")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    expect(await screen.findByRole("heading", { name: "My account" })).toBeTruthy();
    const nameBox = await screen.findByLabelText("Name");
    await waitFor(() => expect((nameBox as HTMLInputElement).value).toBe("Demo Planner"));
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("dana@alpha.test");

    // Devices: this one, and a phone that can be signed out.
    expect(await screen.findByText("Chrome on macOS")).toBeTruthy();
    expect(screen.getByText("Chrome on Android")).toBeTruthy();
    expect(screen.getByText("This device")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign out everywhere else" }));
    fireEvent.click(await screen.findByRole("button", { name: "Yes, go ahead" }));
    expect(await screen.findByText("Signed out of 1 other device.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Chrome on Android")).toBeNull());

    // Rename and switch to Bangla: the sidebar shows the new name and the page is in Bangla.
    fireEvent.change(nameBox, { target: { value: "Dana Rahman" } });
    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "bn" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: "আমার অ্যাকাউন্ট" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Dana Rahman/ })).toBeTruthy();
    expect(calls.find((c) => c.path === "/auth/me" && c.body)?.body).toEqual({ name: "Dana Rahman", language: "bn" });

    // Password: a wrong current one is refused, the right one goes through.
    fireEvent.change(screen.getByLabelText("বর্তমান পাসওয়ার্ড"), { target: { value: "not it at all" } });
    fireEvent.change(screen.getByLabelText(/নতুন পাসওয়ার্ড/), { target: { value: "a brand new phrase" } });
    fireEvent.click(screen.getByRole("button", { name: "পাসওয়ার্ড বদলান" }));
    expect(await screen.findByText("Your current password is wrong")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("বর্তমান পাসওয়ার্ড"), { target: { value: "old secret phrase" } });
    fireEvent.click(screen.getByRole("button", { name: "পাসওয়ার্ড বদলান" }));
    expect(await screen.findByText(/পাসওয়ার্ড বদলেছে/)).toBeTruthy();
  });
});

describe("reply time (FR-3.18)", () => {
  it("shows the median first reply and lists enquiries waiting longest first, with how long", async () => {
    const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const lead = (id: string, name: string, createdMin: number, firstReplyAt: string | null, stage = "new") => ({
      id,
      name,
      phone: "+8801711000000",
      email: null,
      stage,
      channel: "form",
      formTitle: "Event enquiry",
      answers: { eventType: "wedding" },
      lostReason: null,
      createdAt: ago(createdMin),
      firstReplyAt,
    });
    fakeApi({
      ...AGENCY_ROUTES,
      "/leads": () => ({
        status: 200,
        body: {
          leads: [
            lead("l_1", "Sadia Karim", 40, null),
            lead("l_2", "Farhana Akter", 22 * 60 + 10, null),
            lead("l_3", "Imran Hasan", 5 * 60, ago(60), "contacted"),
            lead("l_4", "Old Lost", 3000, null, "lost"),
          ],
        },
      }),
      "/leads/reply-time": () => ({ status: 200, body: { days: 30, medianMinutes: 105, replied: 1, waiting: 2 } }),
      "/events": () => ({ status: 200, body: { events: [] } }),
      "/invoices": () => ({ status: 200, body: { invoices: [] } }),
      "/events/tasks/due": () => ({ status: 200, body: { tasks: [] } }),
      "/reminders/due": () => ({ status: 200, body: { reminders: [] } }),
    });
    render(<App history={at("/")} session={{ ...DEMO_SESSION, tenantId: "t_1", accessToken: "at" }} />);
    const tile = await screen.findByTestId("dash.firstReply");
    await waitFor(() => expect(tile.textContent).toContain("1.8h"));
    expect(tile.textContent).toContain("2 waiting, 1 near the 24 h window");

    // Waiting longest first; the answered and the lost ones aren't waiting.
    const waiting = screen.getAllByLabelText(/^Waiting for a reply: /).map((b) => b.getAttribute("aria-label"));
    expect(waiting).toEqual(["Waiting for a reply: 22h 10m", "Waiting for a reply: 40m"]);
    expect(screen.queryByText("Imran Hasan")).toBeNull();
  });
});

describe("videos before sign-up", () => {
  it("lists them on the sign-up page, in order and timed", async () => {
    render(<App history={at("/sign-up")} />);
    const link = await screen.findByRole("link", { name: /An enquiry arrives/ });
    expect(link.getAttribute("href")).toBe("/videos#2");
    expect(link.textContent).toContain("0:58");
  });

  it("plays the one that is picked, without asking the server for anything", () => {
    const asked = vi.spyOn(globalThis, "fetch");
    window.history.replaceState(null, "", "/videos");
    const { container } = render(
      <I18nProvider initial="en">
        <VideosPage />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole("link", { name: /Price it and send/ }));
    expect(container.querySelector("video")?.getAttribute("src")).toBe("/clips/4.mp4");
    expect(window.location.hash).toBe("#4");
    expect(asked).not.toHaveBeenCalled();
  });
});
