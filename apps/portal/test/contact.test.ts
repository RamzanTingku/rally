import { describe, expect, it } from "vitest";
import { contactLinks } from "../lib/branding";

describe("booking page contact buttons (FR-5.6)", () => {
  it("opens WhatsApp with the booking named, and the dialler with the number", () => {
    expect(contactLinks("+8801711223344", "Hello, about booking #0007: Wedding")).toEqual({
      whatsapp: "https://wa.me/8801711223344?text=Hello%2C%20about%20booking%20%230007%3A%20Wedding",
      call: "tel:+8801711223344",
    });
  });

  it("shows no buttons without a usable number", () => {
    expect(contactLinks(null, "x")).toBeNull();
    expect(contactLinks("01711223344", "x")).toBeNull();
    expect(contactLinks("+12 javascript:", "x")).toBeNull();
  });
});
