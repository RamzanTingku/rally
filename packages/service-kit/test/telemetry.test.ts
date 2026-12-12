import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { telemetryEndpoints } from "../src/index.js";

const instrument = fileURLToPath(new URL("../dist/instrument.js", import.meta.url));
const appFile = fileURLToPath(new URL("./fixtures/otel/app.mjs", import.meta.url));

/** A stand-in OTLP receiver that records which signal paths were posted to. */
async function receiver(): Promise<{ url: string; paths: string[]; server: Server }> {
  const paths: string[] = [];
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      paths.push(req.url ?? "");
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, paths, server };
}

function runApp(env: Record<string, string>): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", instrument, appFile], {
      env: {
        PATH: process.env.PATH ?? "",
        OTEL_SERVICE_NAME: "rally-otel-test",
        OTEL_METRIC_EXPORT_INTERVAL: "500",
        ...env,
      },
      stdio: ["ignore", "ignore", "inherit"],
    });
    child.on("error", reject);
    child.on("exit", (code) => resolve(code));
  });
}

let open: Server | undefined;
afterEach(() => {
  open?.close();
  open = undefined;
});

describe("OpenTelemetry (TDD §23.2, §23.9)", () => {
  it("with otlp, a local receiver gets traces, metrics and logs", async () => {
    const r = await receiver();
    open = r.server;
    await runApp({ TELEMETRY_BACKEND: "otlp", OTEL_EXPORTER_OTLP_ENDPOINT: r.url });
    expect(new Set(r.paths)).toEqual(new Set(["/v1/traces", "/v1/metrics", "/v1/logs"]));
  }, 20_000);

  it("with none, nothing is sent", async () => {
    const r = await receiver();
    open = r.server;
    await runApp({ TELEMETRY_BACKEND: "none", OTEL_EXPORTER_OTLP_ENDPOINT: r.url });
    expect(r.paths).toEqual([]);
  }, 20_000);

  it("builds the Datadog agentless intake from DD_SITE and refuses a half-set backend", () => {
    expect(telemetryEndpoints({ TELEMETRY_BACKEND: "datadog", DD_SITE: "us5.datadoghq.com", DD_API_KEY: "k" })).toEqual(
      {
        traces: "https://otlp.us5.datadoghq.com/v1/traces",
        metrics: "https://api.us5.datadoghq.com/api/intake/otlp/v1/metrics",
        logs: "https://otlp.us5.datadoghq.com/v1/logs",
        headers: { "dd-api-key": "k" },
      },
    );
    expect(telemetryEndpoints({})).toBeUndefined();
    expect(() => telemetryEndpoints({ TELEMETRY_BACKEND: "datadog" })).toThrow(/DD_SITE/);
    expect(() => telemetryEndpoints({ TELEMETRY_BACKEND: "otlp" })).toThrow(/OTEL_EXPORTER_OTLP_ENDPOINT/);
    expect(
      telemetryEndpoints({
        TELEMETRY_BACKEND: "otlp",
        OTEL_EXPORTER_OTLP_ENDPOINT: "http://c:4318/",
        OTEL_EXPORTER_OTLP_HEADERS: "a=1,b=x%3Dy",
      })?.headers,
    ).toEqual({ a: "1", b: "x=y" });
  });
});
