import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { aiFromEnv, createAi, requireAi } from "../src/ai.js";

const cfg = {
  apiKey: "test-key",
  baseUrl: "https://ai.test/v1",
  model: "m",
  visionModel: "eyes",
  speechModel: "ears",
  dailyPerAgency: 2,
};
const schema = z.object({ name: z.string(), guests: z.number().nullable() });
const req = { tenantId: "A", name: "enquiry", system: "Read it.", data: { message: "for 200 people" }, schema };
const says = (content: string, status = 200) =>
  vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status }));

describe("the AI client", () => {
  it("is off without a key, and says so", () => {
    expect(aiFromEnv({})).toBeNull();
    expect(() => requireAi(null)).toThrow("AI help isn't switched on here");
    expect(aiFromEnv({ AI_API_KEY: "k" })).not.toBeNull();
  });

  it("asks for JSON in the caller's shape and keeps the data apart from the instructions", async () => {
    const fetcher = says('{"name":"Tania","guests":200}');
    expect(await createAi(cfg, fetcher).ask(req)).toEqual({ name: "Tania", guests: 200 });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://ai.test/v1/chat/completions");
    const body = JSON.parse(String(init!.body));
    expect(body.messages[0].content).not.toContain("200 people");
    expect(body.messages[1].content).toContain("200 people");
    expect(body.response_format.json_schema).toMatchObject({
      name: "enquiry",
      strict: true,
      schema: { required: ["name", "guests"], additionalProperties: false },
    });
  });

  it("refuses answers that aren't JSON or don't fit, without repeating them", async () => {
    for (const bad of ["Sure! Here you go", '{"name":"Tania"}', '{"name":5,"guests":1}']) {
      const err = await createAi(cfg, says(bad))
        .ask(req)
        .catch((e: Error) => e);
      expect(err).toMatchObject({ type: "provider-error" });
      expect((err as Error).message).not.toContain("Tania");
    }
  });

  it("asks once more when the model breaks the shape, and only then", async () => {
    const answers = [
      new Response("{}", { status: 400 }),
      new Response(JSON.stringify({ choices: [{ message: { content: '{"name":"Tania","guests":1}' } }] })),
    ];
    const fetcher = vi.fn<typeof fetch>(async () => answers.shift()!);
    expect(await createAi(cfg, fetcher).ask(req)).toEqual({ name: "Tania", guests: 1 });
    const bad = says("no");
    await expect(createAi(cfg, bad).ask(req)).rejects.toThrow("couldn't be used");
    expect(bad).toHaveBeenCalledTimes(2);
    const busy = says("", 429);
    await expect(createAi(cfg, busy).ask(req)).rejects.toThrow("busy");
    expect(busy).toHaveBeenCalledTimes(1);
  });

  it("sends pictures to the model that can see", async () => {
    const fetcher = says('{"name":"T","guests":null}');
    const ai = createAi(cfg, fetcher);
    await ai.ask(req);
    await ai.ask({ ...req, image: "data:image/jpeg;base64,AA==" });
    expect(fetcher.mock.calls.map((c) => JSON.parse(String(c[1]!.body)).model)).toEqual(["m", "eyes"]);
  });

  it("explains a busy service, a refusal and no answer", async () => {
    await expect(createAi(cfg, says("", 429)).ask(req)).rejects.toMatchObject({ type: "rate-limited" });
    await expect(createAi(cfg, says("", 401)).ask(req)).rejects.toThrow("(401)");
    const down = vi.fn<typeof fetch>(async () => Promise.reject(new Error("offline")));
    await expect(createAi(cfg, down).ask(req)).rejects.toThrow("didn't answer");
  });

  it("writes down speech, and counts it towards the same allowance", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{"text":" Wedding for 200 guests "}'));
    const ai = createAi(cfg, fetcher);
    const speech = { tenantId: "A", audio: Buffer.from("sound"), type: "audio/mp4", language: "bn" } as const;
    expect(await ai.transcribe(speech)).toBe("Wedding for 200 guests");
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://ai.test/v1/audio/transcriptions");
    const form = init!.body as FormData;
    expect([form.get("model"), form.get("language")]).toEqual(["ears", "bn"]);
    const file = form.get("file") as File;
    expect([file.name, file.type, await file.text()]).toEqual(["speech.m4a", "audio/mp4", "sound"]);
    // The browser's boundary must survive: no content type of our own.
    expect(init!.headers).toEqual({ authorization: "Bearer test-key" });
    await ai.transcribe(speech);
    await expect(ai.transcribe(speech)).rejects.toThrow("today's AI help");
    await expect(createAi(cfg, says("", 429)).transcribe(speech)).rejects.toMatchObject({ type: "rate-limited" });
    await expect(createAi(cfg, says("x")).transcribe(speech)).rejects.toMatchObject({ type: "provider-error" });
  });

  it("gives each agency its own daily allowance", async () => {
    const again = { ...req, fresh: true };
    let today = new Date("2026-12-15T10:00:00Z");
    const ai = createAi(cfg, says('{"name":"T","guests":null}'), () => today);
    await ai.ask(again);
    await ai.ask(again);
    await expect(ai.ask(again)).rejects.toThrow("today's AI help");
    await expect(ai.ask({ ...req, tenantId: "B" })).resolves.toBeTruthy();
    today = new Date("2026-12-16T00:00:00Z");
    await expect(ai.ask(again)).resolves.toBeTruthy();
  });
});
