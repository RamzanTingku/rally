# Rally: technical overview (as built)

A short, current picture of how Rally is built today. The full design, with every diagram and decision, is in
[TDD.md](TDD.md); the database, routes and screens per MVP feature are in [OPERATIONS.md](OPERATIONS.md); running
it is in [RUNNING.md](RUNNING.md).

## What it is

A multi-tenant B2B SaaS for event agencies: enquiries → pipeline → quotes → bookings → events → invoices,
expenses and profit. Each agency is one tenant; its clients and vendors use passwordless links.

## Architecture

```mermaid
flowchart LR
  subgraph Browsers
    A["Admin (React + Vite)<br/>agency staff"]
    P["Portal (Next.js)<br/>forms, booking page, RSVP, pay"]
  end
  A & P --> G["Gateway<br/>auth, roles, rate limits,<br/>signed context token"]
  G --> ID[identity] & TN[tenancy] & LD[leads] & SL[sales] & EV[events] & MN[money] & CM[comms] & RP[reports] & LG[logistics] & MK[marketing]
  G --> RT["realtime (Socket.IO)"]
  ID & TN & LD & SL & EV & MN & CM & RP --> PG[("PostgreSQL<br/>one schema + login per service")]
  ID & LD & SL & EV & MN & CM & RP <--> RD[("Redis<br/>event bus, BullMQ jobs")]
  EV & MN --> S3[("S3 / R2 / MinIO<br/>signed URLs")]
  MN --> SSL[SSLCommerz]
  CM --> SMTP[Email: Mailpit / Brevo]
```

- **Services** (`services/*`), each a Fastify app built with `@rally/service-kit`'s `defineService`, owning
  one Postgres schema and nothing else. They never read another service's tables; they talk through **events**
  on the bus (`publish(tx, event, data)` inside the same transaction as the write: an outbox) and through
  the gateway.
- **Gateway** checks the access token (EdDSA JWT), the role, and whether the member's access changed since
  the token was issued; then forwards with a short-lived signed **context token** that services trust.
- **Bundle** (`services/bundle`) runs every service in one Node process. Local and the free dev tier use it;
  the same services can run as separate containers (`pnpm services:up`) with no code change.
- **Worker** (`apps/worker`) runs scheduled jobs (reminders, overdue invoices, trial ends).

| Service | Owns |
|---|---|
| identity | users, sessions, team, roles, invites, suspensions, access-change marks |
| tenancy | agencies, plans, limits, branding |
| leads | forms, submissions, leads, pipeline, notes, follow-ups, duplicates, assignment rules |
| sales | clients, catalogue, quotes and versions, bookings, booking links |
| events | events, agenda, tasks, guests and RSVPs, vendors, purchase orders, approvals, documents |
| money | invoices, payments (offline and SSLCommerz), expenses (with splits and rebilling), reimbursements, ledger |
| comms | email templates and sending |
| reports | dashboard read models, audit log |
| realtime | live inbox and pipeline updates |
| logistics, marketing | scaffolded for later phases (maps, check-in, Meta) |

44 tables across 8 schemas, 32 versioned event contracts (`packages/contracts/snapshots`).

## Shared packages

| Package | What |
|---|---|
| `service-kit` | `defineService`, config (zod-validated env, `RALLY_ENV` safety checks), errors, bus, jobs, file storage, roles, idempotency, health, logging, the AI client |
| `contracts` | zod schemas for every bus event, with frozen JSON snapshots so a breaking change fails CI |
| `api-client` | typed client generated from each service's OpenAPI |
| `shared` | money (integer poisha, exact splits), phone (E.164), dates |
| `telemetry` | OpenTelemetry traces and metrics, Datadog-ready |
| `ui` | design tokens and shared components |

## Key design rules

- **Tenant isolation:** every tenant-owned row has `tenant_id`; the data layer adds it to every query;
  tests try cross-tenant reads.
- **Money is integers** (poisha / cents); splits give the remainder to the first part so totals always add up.
- **Idempotency keys** on every create that a client might retry; payments are validated with SSLCommerz's
  validation API before they count.
- **Files never pass through the API:** the browser uploads to a signed URL; keys are tenant-prefixed and
  checked on save.
- **Same build everywhere:** behaviour never branches on the environment; only settings do
  ([RUNNING.md](RUNNING.md#the-one-rule-same-code-different-settings)).
- **Imports guarded:** `pnpm lint:deps` stops database imports outside `src/db/` and cross-service imports.

## Tech stack

Node 24, TypeScript, Fastify, zod, Drizzle ORM (pg-core), PostgreSQL 17, Redis + BullMQ, Socket.IO,
React 19 + Vite + TanStack Router/Query (admin), Next.js (portal), Vitest, Playwright, pnpm + Turborepo,
Docker Compose (Postgres, Redis, MinIO, Mailpit), GitHub Actions, Render + Vercel (dev and live).

## Quality gates (every pull request)

```bash
npx prettier --check .          # format
pnpm turbo lint typecheck       # 64 tasks
pnpm openapi:check              # generated clients match the API
pnpm lint:deps                  # architecture rules
pnpm db:check                   # migrations match the schema
pnpm test                       # unit + integration (Testcontainers Postgres)
```

Contract snapshots: `pnpm --filter @rally/contracts snapshot`. New migration:
`pnpm --filter @rally/<service> db:generate`.

## Where to read more

| Topic | Document |
|---|---|
| Business case, personas, processes | [BRD.md](BRD.md) |
| Every requirement (FR-x.y) | [SRS.md](SRS.md) |
| Full technical design | [TDD.md](TDD.md) |
| Tests and coverage | [TEST-PLAN.md](TEST-PLAN.md) |
| Running locally, database, troubleshooting | [OPERATIONS.md](OPERATIONS.md) |
| Local / dev / live | [RUNNING.md](RUNNING.md), [ENVIRONMENTS.md](ENVIRONMENTS.md) |
| AI help: setup, privacy, limits | [AI.md](AI.md) |
| For agency users | [USER-MANUAL.md](USER-MANUAL.md) |
| The story of each feature | [FEATURE-STORY.md](FEATURE-STORY.md) |
| What comes next | [ROADMAP.md](ROADMAP.md) |
