import { Queue, Worker, type ConnectionOptions, type JobsOptions } from "bullmq";
import type { DbPool, Queryable } from "../db/pg.js";
import { context, propagation, SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import { pino, type Logger } from "pino";
import { traceFields } from "../log-fields.js";
import { count, observeGauge, record } from "../metrics.js";

const tracer = trace.getTracer("@rally/service-kit/jobs");

/** The W3C traceparent of the active span, if there is one (no SDK running: none). */
function currentTraceparent(): string | undefined {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier.traceparent;
}

declare module "fastify" {
  interface FastifyInstance {
    /** The service's job queues, when it defines any (TDD §9). */
    jobs?: Jobs;
  }
}

/** A queue of one service (TDD §9). Its Redis keys start with rally:<service>:<queue>. */
export interface QueueDefinition<D = unknown> {
  name: string;
  /** Default retries; TDD §9 gives one per queue. */
  attempts?: number;
  backoff?: JobsOptions["backoff"];
  concurrency?: number;
  handle: (data: D, job: JobInfo) => Promise<void>;
}

export interface JobInfo {
  id: string;
  tenantId: string | undefined;
  attempt: number;
  /** Logger for this run: jobId, queue, tenantId and the trace of the request that queued the job. */
  log: Logger;
}

/**
 * BullMQ refuses ":" in custom job IDs, which Rally's use (hold:{orderId}), and keeps its own keys
 * beside the jobs' (meta, marker, events…), so each ID also gets a prefix that can't collide with them.
 */
const bullId = (id: string) => `j.${id.replaceAll(":", ".")}`;

const silent = pino({ level: "silent" });

export const defineQueue = <D>(q: QueueDefinition<D>): QueueDefinition<D> => q;

export const SCHEDULED_JOB_TABLE = [
  `CREATE TABLE IF NOT EXISTS scheduled_job (
    id VARCHAR(191) PRIMARY KEY,
    queue VARCHAR(64) NOT NULL,
    tenant_id CHAR(26) NULL,
    data JSONB NOT NULL,
    run_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    done_at TIMESTAMPTZ NULL
  )`,
  "CREATE INDEX IF NOT EXISTS scheduled_job_pending ON scheduled_job (run_at) WHERE done_at IS NULL",
];

interface Envelope {
  /** The job ID as the service wrote it (TDD §9 style, e.g. hold:{orderId}). */
  id: string;
  tenantId?: string;
  scheduled?: boolean;
  /** The trace of the request that queued the job, so its run joins that trace (TDD §23.2). */
  traceparent?: string;
  data: unknown;
}

export interface JobsOptionsInit {
  service: string;
  queues: QueueDefinition<never>[];
  pool: DbPool;
  /** Redis connection settings; BullMQ opens its own connections from these. */
  connection: ConnectionOptions;
  /** Redis key prefix; defaults to rally:<service>. */
  prefix?: string;
  logger?: Logger;
  now?: () => number;
}

export class Jobs {
  private readonly queues = new Map<string, Queue>();
  private readonly workers: Worker[] = [];
  private readonly defs: Map<string, QueueDefinition<never>>;

  constructor(private readonly o: JobsOptionsInit) {
    this.defs = new Map(o.queues.map((q) => [q.name, q]));
    for (const q of o.queues) {
      this.queues.set(
        q.name,
        new Queue(q.name, {
          connection: o.connection,
          prefix: o.prefix ?? `rally:${o.service}`,
          defaultJobOptions: {
            attempts: q.attempts ?? 3,
            backoff: q.backoff ?? { type: "exponential", delay: 1000 },
            removeOnComplete: 1000,
            removeOnFail: 5000,
          },
        }),
      );
    }
  }

  /** rally.queue.depth and rally.queue.oldest_age_s, read at each metrics export (TDD §23.4). */
  observeQueues(): void {
    const qs = [...this.queues.entries()];
    observeGauge("rally.queue.depth", async () =>
      Promise.all(qs.map(async ([name, q]) => ({ value: await q.getWaitingCount(), tags: { queue: name } }))),
    );
    observeGauge("rally.queue.oldest_age_s", async () =>
      Promise.all(
        qs.map(async ([name, q]) => {
          const [oldest] = await q.getJobs(["waiting"], 0, 0, true);
          const now = this.o.now?.() ?? Date.now();
          return { value: oldest ? Math.max(0, (now - oldest.timestamp) / 1000) : 0, tags: { queue: name } };
        }),
      ),
    );
  }

  private queue(name: string): Queue {
    const q = this.queues.get(name);
    if (!q) throw new Error(`${this.o.service} has no queue called ${name}`);
    return q;
  }

  async init(): Promise<void> {
    for (const sql of SCHEDULED_JOB_TABLE) await this.o.pool.query(sql);
  }

  /** Queues a job now. jobId should be deterministic (e.g. hold:{orderId}) so it is never queued twice. */
  async add(queue: string, jobId: string, data: unknown, opts: { tenantId?: string } = {}): Promise<void> {
    const tp = currentTraceparent();
    const env: Envelope = {
      id: jobId,
      data,
      ...(opts.tenantId ? { tenantId: opts.tenantId } : {}),
      ...(tp ? { traceparent: tp } : {}),
    };
    await this.queue(queue).add(queue, env, { jobId: bullId(jobId) });
  }

  /**
   * A delayed job that must survive losing Redis (the free Redis has no persistence): it is written
   * to scheduled_job with the caller's connection, so it commits with the change that caused it, and
   * then queued. On start-up every unfinished row is queued again.
   */
  async schedule(
    db: Queryable,
    queue: string,
    jobId: string,
    data: unknown,
    runAt: Date,
    opts: { tenantId?: string } = {},
  ): Promise<void> {
    this.queue(queue);
    await db.query(
      `INSERT INTO scheduled_job (id, queue, tenant_id, data, run_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, data = EXCLUDED.data,
         run_at = EXCLUDED.run_at, done_at = NULL`,
      [jobId, queue, opts.tenantId ?? null, JSON.stringify(data), runAt],
    );
    await this.enqueueScheduled(queue, jobId, data, runAt, opts.tenantId);
  }

  private async enqueueScheduled(queue: string, jobId: string, data: unknown, runAt: Date, tenantId?: string) {
    const tp = currentTraceparent();
    const env: Envelope = {
      id: jobId,
      data,
      scheduled: true,
      ...(tenantId ? { tenantId } : {}),
      ...(tp ? { traceparent: tp } : {}),
    };
    const delay = Math.max(0, runAt.getTime() - (this.o.now ?? Date.now)());
    // Replace any earlier copy (an old schedule, or a finished run) unless it is running right now.
    const q = this.queue(queue);
    const existing = await q.getJob(bullId(jobId));
    if (existing && !(await existing.isActive())) await existing.remove().catch(() => undefined);
    await q.add(queue, env, { jobId: bullId(jobId), delay });
  }

  /** Queues every scheduled job that hasn't run yet, e.g. after Redis lost them. Returns how many. */
  async requeueScheduled(): Promise<number> {
    const { rows } = await this.o.pool.query<{
      id: string;
      queue: string;
      tenant_id: string | null;
      data: unknown;
      run_at: Date;
    }>("SELECT id, queue, tenant_id, data, run_at FROM scheduled_job WHERE done_at IS NULL ORDER BY run_at");
    let n = 0;
    for (const r of rows) {
      if (!this.queues.has(r.queue)) continue;
      const data = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
      await this.enqueueScheduled(r.queue, r.id, data, new Date(r.run_at), r.tenant_id ?? undefined);
      n += 1;
    }
    return n;
  }

  /** Runs the workers in this process (JOBS_WORKERS=in-process, the default). */
  startWorkers(): void {
    for (const [name, def] of this.defs) {
      const worker = new Worker(
        name,
        async (job) => {
          const env = job.data as Envelope;
          // The run is a span in the trace of the request that queued it.
          const parent = env.traceparent
            ? propagation.extract(context.active(), { traceparent: env.traceparent })
            : context.active();
          return tracer.startActiveSpan(
            `job ${name}`,
            {
              kind: SpanKind.CONSUMER,
              attributes: { "messaging.system": "bullmq", "messaging.destination.name": name },
            },
            parent,
            async (span) => {
              const sc = span.spanContext();
              const own = trace.isSpanContextValid(sc)
                ? { trace_id: sc.traceId, span_id: sc.spanId }
                : traceFields(env.traceparent);
              const log = (this.o.logger ?? silent).child({
                queue: name,
                jobId: env.id,
                ...(env.tenantId ? { tenantId: env.tenantId } : {}),
                ...(own ?? {}),
              });
              const started = performance.now();
              try {
                if (env.scheduled) {
                  // A scheduled job whose row is gone or done (rolled back, cancelled, already run) is skipped.
                  const { rowCount } = await this.o.pool.query(
                    "SELECT 1 FROM scheduled_job WHERE id = $1 AND done_at IS NULL",
                    [env.id],
                  );
                  if (!rowCount) return;
                }
                await def.handle(env.data as never, {
                  id: env.id,
                  tenantId: env.tenantId,
                  attempt: job.attemptsMade + 1,
                  log,
                });
                if (env.scheduled) {
                  await this.o.pool.query("UPDATE scheduled_job SET done_at = now() WHERE id = $1", [env.id]);
                }
                count("rally.job.completed", { queue: name });
              } catch (e) {
                count("rally.job.failed", { queue: name });
                // The last attempt failed: the job stays in the failed set for a person to look at.
                if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) count("rally.job.dead_lettered", { queue: name });
                span.recordException(e as Error);
                span.setStatus({ code: SpanStatusCode.ERROR });
                throw e;
              } finally {
                record("rally.job.duration_ms", performance.now() - started, { queue: name }, "ms");
                span.end();
              }
            },
          );
        },
        {
          connection: this.o.connection,
          prefix: this.o.prefix ?? `rally:${this.o.service}`,
          concurrency: def.concurrency ?? 5,
        },
      );
      worker.on("failed", (job, err) =>
        this.o.logger?.warn({ err, queue: name, jobId: job?.id, attempt: job?.attemptsMade }, "job failed"),
      );
      this.workers.push(worker);
    }
  }

  async close(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.close()));
    await Promise.all([...this.queues.values()].map((q) => q.close()));
  }
}
