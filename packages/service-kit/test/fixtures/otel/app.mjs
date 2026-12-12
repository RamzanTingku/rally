// Run by telemetry.test.ts as `node --import ../../dist/instrument.js app.mjs`: a real server, one
// request, one log line, then SIGTERM so the SDK flushes.
import { buildServer, createLogger, loadConfig } from "../../../dist/index.js";

const config = loadConfig({ NODE_ENV: "test", REDIS_URL: "redis://127.0.0.1:6379" }, { service: "rally-otel-test" });
const logger = createLogger(config);
const app = await buildServer({
  config,
  logger,
  healthChecks: [],
  routes: (v1) => {
    v1.get("/ping", async (req) => {
      req.log.info("pinged");
      return { pong: true };
    });
  },
});
const address = await app.listen({ port: 0, host: "127.0.0.1" });
await fetch(`${address}/v1/ping`);
await new Promise((r) => setTimeout(r, 1500)); // at least one metric export (interval 500 ms)
await app.close();
process.kill(process.pid, "SIGTERM");
