// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, createMemoryHistory } from "../app";
import { dictionaries } from "../i18n";
import { NAV } from "../nav";
import { DEMO_SESSION } from "../session";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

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

/** A fake gateway: answers by path, records calls. */
function fakeApi(routes: Record<string, (body: unknown) => { status: number; body?: unknown }>) {
  const calls: { path: string; body: unknown; headers: Record<string, string> }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = new URL(url, "http://x").pathname.replace(/^\/v1/, "");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, body, headers: init.headers as Record<string, string> });
    const r = routes[path]?.(body) ?? { status: 401, body: { status: 401, title: "You need to sign in" } };
    return new Response(r.status === 204 ? null : JSON.stringify(r.body), { status: r.status });
  });
  return calls;
}

describe("sign-in and sign-up", () => {
  it("signs in with email and password and opens the shell with the user's name", async () => {
    const calls = fakeApi({
      "/auth/login": (b) =>
        (b as { password: string }).password === "correct horse battery"
          ? { status: 200, body: { accessToken: "at_1", expiresIn: 900 } }
          : { status: 401, body: { status: 401, title: "You need to sign in", detail: "Email or password is wrong" } },
      "/auth/me": () => ({ status: 200, body: { id: "u_1", email: "nadia@alpha.test", name: "Nadia Rahman" } }),
    });
    render(<App history={at("/")} />);
    fireEvent.change(await screen.findByLabelText("Work email"), { target: { value: "nadia@alpha.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Email or password is wrong");

    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Nadia Rahman/ })).toBeTruthy();
    expect(calls.find((c) => c.path === "/auth/me")!.headers.authorization).toBe("Bearer at_1");
    expect(calls.every((c) => c.headers["x-rally-client"] === "web")).toBe(true);
  });

  it("restores the session from the refresh cookie after a reload, with a single refresh", async () => {
    const calls = fakeApi({
      "/auth/refresh": () => ({ status: 200, body: { accessToken: "at_2", expiresIn: 900 } }),
      "/auth/me": () => ({ status: 200, body: { id: "u_1", email: "nadia@alpha.test", name: "Nadia Rahman" } }),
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
});
