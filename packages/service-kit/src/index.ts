// Shared building blocks for every Rally service (ADR-015, TDD §2.4): config, logs,
// problem+json errors, request ids, health checks, connections and the server factory.
export {
  checkEnvironment,
  ConfigError,
  loadConfig,
  parseEnv,
  RALLY_ENVS,
  type Config,
  type RallyEnv,
} from "./config.js";
export {
  CONTEXT_HEADER,
  CONTEXT_TTL_SECONDS,
  generateContextKeys,
  hasRole,
  privateKeyFrom,
  publicKeyFrom,
  requireContext,
  signContext,
  verifyContext,
  type RallyContext,
} from "./context.js";
export {
  aiConfig,
  aiFromEnv,
  createAi,
  requireAi,
  type Ai,
  type AiCall,
  type AiConfig,
  type AiRequest,
  type AiSpeech,
  type AiUsage,
} from "./ai.js";
export { rankByWords } from "./ai-search.js";
export { AppError, problem, registerErrorHandling } from "./errors.js";
export { checkPlanLimit, planOf, rememberPlan } from "./plans.js";
export { accessChangedAt, markAccessChanged } from "./access-changes.js";
export { registerHealthRoutes, type Check, type CheckResult, type HealthOptions } from "./health.js";
export { createInfra, createJobsRedis, createRedis, redisCheck, type Infra } from "./infra.js";
export { createLogger, loggerOptions } from "./logger.js";
export { contactHash, newTraceparent, sampledWarn, traceFields } from "./log-fields.js";
export { genRequestId } from "./request-id.js";
export { buildServer, type ServerDeps } from "./server.js";
export {
  buildService,
  defineService,
  prepareService,
  serviceEnv,
  startService,
  type BuildServiceDeps,
  type PreparedService,
  type ServiceDefinition,
  type RouteContext,
} from "./service.js";
export * from "./bus/index.js";
export { migrateWithLock, type MigrateOptions } from "./db/migrate.js";
export {
  IDEMPOTENCY_HEADER,
  REPLAYED_HEADER,
  memoryIdempotencyStore,
  redisIdempotencyStore,
  registerIdempotency,
  type IdempotencyOptions,
  type IdempotencyStore,
} from "./idempotency.js";
export {
  Jobs,
  SCHEDULED_JOB_TABLE,
  defineQueue,
  type JobInfo,
  type JobsOptionsInit,
  type QueueDefinition,
} from "./jobs/index.js";
export {
  ACCESS_TOKEN_TTL_SECONDS,
  signAccessToken,
  tenantKey,
  verifyAccessToken,
  type AccessClaims,
} from "./access-token.js";
export {
  FILE_KINDS,
  FileStorage,
  fileStorageFromEnv,
  type FileKind,
  type FileStorageOptions,
  type UploadTicket,
} from "./files.js";
export { startTelemetry, telemetryEndpoints, type Telemetry, type TelemetryBackend } from "./telemetry.js";
export { assertLowCardinality, count, isFast, observeGauge, record, recordHttp } from "./metrics.js";
export { typedDate } from "./dates.js";
export { DEMO_AGENCY_KEY, DEMO_EMAIL, DEMO_USER_ID, demoEnabled, isDemoUser, undeliverable } from "./demo.js";
