import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CallError, call, defineCall } from "../src/index.js";

const paymentLink = defineCall({
  service: "money",
  method: "POST",
  path: "/invoices/:id/payment-link",
  request: z.object({ returnUrl: z.url() }),
  response: z.object({ url: z.url() }),
});
const getInvoice = defineCall({
  service: "money",
  method: "GET",
  path: "/invoices/:id",
  request: z.object({}),
  response: z.object({ id: z.string() }),
});

describe("service calls", () => {
  it("sends the context token, fills the path and checks the answer", async () => {
    const fetchMock = vi.fn(async () => Response.json({ url: "https://pay.example/1" }));
    const res = await call(
      paymentLink,
      { returnUrl: "https://rally.app/b" },
      {
        baseUrl: "http://money",
        contextToken: "tok",
        params: { id: "inv 1" },
        fetch: fetchMock as unknown as typeof fetch,
      },
    );
    expect(res.url).toBe("https://pay.example/1");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://money/v1/internal/invoices/inv%201/payment-link");
    expect((init.headers as Record<string, string>)["x-rally-context"]).toBe("tok");
  });

  it("fails when the answer breaks the contract", async () => {
    const f = (async () => Response.json({ link: "x" })) as unknown as typeof fetch;
    await expect(
      call(paymentLink, { returnUrl: "https://a.b" }, { baseUrl: "http://m", contextToken: "t", fetch: f }),
    ).rejects.toThrow(/broke its contract/);
  });

  it("retries a read once but never a write", async () => {
    const failing = vi.fn(async () => {
      throw new Error("ECONNRESET");
    });
    await expect(
      call(getInvoice, {}, { baseUrl: "http://m", contextToken: "t", fetch: failing as unknown as typeof fetch }),
    ).rejects.toThrow(CallError);
    expect(failing).toHaveBeenCalledTimes(2);
    failing.mockClear();
    await expect(
      call(
        paymentLink,
        { returnUrl: "https://a.b" },
        { baseUrl: "http://m", contextToken: "t", fetch: failing as unknown as typeof fetch },
      ),
    ).rejects.toThrow(CallError);
    expect(failing).toHaveBeenCalledTimes(1);
  });
});
