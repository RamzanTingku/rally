// Run by tracing.test.ts with --import dist/instrument.js: a request queues a job, the job calls an
// outside service (VENDOR_URL); all three should share one trace.
import { buildServer, createLogger, loadConfig, Jobs, defineQueue } from "../../../dist/index.js";
import { createPool } from "../../../dist/db/index.js";

const config = loadConfig({ NODE_ENV: "test", REDIS_URL: "redis://127.0.0.1:6379" }, { service: "rally-trace-test" });
const logger = createLogger(config);
let finished;
const done = new Promise((r) => (finished = r));
const jobs = new Jobs({
  service: "trace-test",
  prefix: process.env.QUEUE_PREFIX,
  pool: createPool("postgres://unused@127.0.0.1:1/unused"),
  connection: { host: "127.0.0.1", port: 6379 },
  logger,
  queues: [
    defineQueue({
      name: "notify",
      attempts: 1,
      handle: async (data, job) => {
        await fetch(`${process.env.VENDOR_URL}/vendor/notify`, { method: "POST", body: JSON.stringify(data) });
        job.log.info("vendor notified");
        finished();
      },
    }),
  ],
});
jobs.observeQueues();
jobs.startWorkers();
const app = await buildServer({
  config,
  logger,
  healthChecks: [],
  routes: (v1) => {
    v1.post("/bookings", async () => {
      await jobs.add("notify", `notify:${Date.now()}`, { booking: "b1" });
      return { queued: true };
    });
  },
});
const address = await app.listen({ port: 0, host: "127.0.0.1" });
await fetch(`${address}/v1/bookings`, { method: "POST" });
await Promise.race([done, new Promise((r) => setTimeout(r, 8000))]);
await new Promise((r) => setTimeout(r, 1200)); // one metrics export reads the queue gauges
await jobs.close();
await app.close();
process.kill(process.pid, "SIGTERM");
