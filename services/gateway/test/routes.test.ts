import { describe, expect, it } from "vitest";
import { ROUTES, routeMatcher } from "../src/routes.js";

const match = routeMatcher();

describe("route table", () => {
  it("sends each path to the service that owns it, most specific first", () => {
    expect(match("/quotes/q_1/send")?.service).toBe("sales");
    expect(match("/events/e_1/agenda")?.service).toBe("events");
    expect(match("/events/e_1/pnl")?.service).toBe("money");
    expect(match("/events/e_1/itineraries")?.service).toBe("logistics");
    expect(match("/bookings/b_1/po")?.service).toBe("events");
    expect(match("/bookings/b_1/link/reset")?.service).toBe("sales");
    expect(match("/public/bookings/tok")?.service).toBe("sales");
    expect(match("/public/forms/alpha/wedding")?.service).toBe("leads");
  });

  it("marks sign-in, storefront, booking links, vendor links and webhooks public, and the rest signed-in", () => {
    expect(match("/auth/login")?.access).toBe("public");
    expect(match("/auth/sessions")?.access).toBe("user");
    expect(match("/public/offers/sreemangal")?.access).toBe("public");
    expect(match("/vendor-link/tok/confirm")?.access).toBe("public");
    expect(match("/webhooks/stripe")?.access).toBe("public");
    expect(match("/invoices")?.access).toBe("user");
  });

  it("does not match unknown paths or partial segments", () => {
    expect(match("/nope")).toBeUndefined();
    expect(match("/quotesx")).toBeUndefined();
  });

  it("has no duplicate paths", () => {
    const paths = ROUTES.map((r) => r.path);
    expect(new Set(paths).size).toBe(paths.length);
  });
});
