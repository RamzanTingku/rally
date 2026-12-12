// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App, createMemoryHistory } from "../app";
import { dictionaries } from "../i18n";
import { NAV } from "../nav";
import { DEMO_SESSION } from "../session";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const at = (path: string) => createMemoryHistory({ initialEntries: [path] });

describe("admin shell", () => {
  it("sends a visitor without a session to sign-in", async () => {
    render(<App history={at("/inbox")} />);
    expect(await screen.findByRole("heading", { name: "Sign in to Rally" })).toBeTruthy();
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
    expect(await screen.findByRole("heading", { name: "Sign in to Rally" })).toBeTruthy();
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
