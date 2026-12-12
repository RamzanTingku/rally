/**
 * Load with `node --import @rally/service-kit/instrument dist/main.js` so tracing hooks are in place
 * before Fastify, pg and ioredis are imported (TDD §23.2). Does nothing when TELEMETRY_BACKEND=none.
 */
import { register } from "node:module";
import { startTelemetry } from "./telemetry.js";

if ((process.env.TELEMETRY_BACKEND ?? "none") !== "none") {
  // ES modules are patched through import-in-the-middle's loader hook.
  register("@opentelemetry/instrumentation/hook.mjs", import.meta.url);
}
const telemetry = startTelemetry();

// Flush buffered spans, metrics and logs on a normal stop (Render sends SIGTERM).
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    void telemetry.shutdown().finally(() => process.kill(process.pid, signal));
  });
}
