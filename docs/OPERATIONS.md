# Rally technical guide: running local, dev and live, and looking at the database

This guide is for whoever runs Rally: on a laptop, in the test pipeline, and on the internet. It covers starting and stopping everything, where settings live, how a change reaches production, and how to look inside every database schema.

The design behind it is in [TDD §2, §17 and §22](TDD.md). Monitoring has its own guide: [setup/monitoring.md](setup/monitoring.md). For how to *use* the product, see the [user manual](USER-MANUAL.md).

## Contents

1. [The three environments at a glance](#1-the-three-environments-at-a-glance)
2. [How Rally is put together](#2-how-rally-is-put-together)
3. [Local: run Rally on your computer](#3-local-run-rally-on-your-computer)
4. [Dev: pull requests and the test pipeline](#4-dev-pull-requests-and-the-test-pipeline)
5. [Look at the database: every schema](#5-look-at-the-database-every-schema)
6. [Live: production](#6-live-production)
7. [Settings and secrets](#7-settings-and-secrets)
8. [Changing the database](#8-changing-the-database)
9. [Everyday commands](#9-everyday-commands)
10. [Troubleshooting](#10-troubleshooting)
11. [Where each MVP feature lives](#11-where-each-mvp-feature-lives)

---

## 1. The three environments at a glance

Rally runs in three places: **local** (your laptop), **dev** (a hosted copy with sandboxes and its own database, shown to people) and **live** (real clients, not in use yet). How to set up, deploy and look after dev and live is in **[ENVIRONMENTS.md](ENVIRONMENTS.md)**. This guide is mostly about local.

| | **Local** | **Dev** | **Live** |
|---|---|---|---|
| `RALLY_ENV` | `local` | `dev` | `live` |
| Status today | ✅ Works | ⏳ Ready to set up | 💤 Later |
| API | `services/bundle` on :4500, or each service in its own container | Render `rally-api-dev` ([`render.yaml`](../render.yaml)) | Render `rally-api-live` ([`ops/render/live.yaml`](../ops/render/live.yaml)) |
| Admin and portal | Vite on :5173, Next.js on :3001 | Vercel `rally-admin-dev`, `rally-portal-dev` | Vercel, on your own domain |
| PostgreSQL | Docker `rally-postgres-1` on :5432 | Its own free server (Aiven or Neon) | Its own paid server with backups |
| Email | Mailpit catches everything at :8025 | Brevo (real emails) | Brevo, your verified domain |
| Payments | SSLCommerz sandbox, if set in `.env` | SSLCommerz sandbox | SSLCommerz live store |
| Deployed | — | By itself after each merge to `main` | When `main` is pushed to `live` |
| Settings | `.env` (never committed) | Render and Vercel ([list](../ops/env/dev.env.example)) | Render and Vercel ([list](../ops/env/live.env.example)) |

Every pull request is also checked by CI in GitHub Actions ([§4](#4-dev-pull-requests-and-the-test-pipeline)) before it can reach dev.

## 2. How Rally is put together

```mermaid
flowchart LR
  admin["Admin (React, Vite)<br/>:5173"] --> gw
  portal["Portal and forms (Next.js)<br/>:3001"] --> gw
  gw["Gateway<br/>:4500 bundle / :4000 split"]
  svc["Services: identity, tenancy, leads, sales,<br/>events, logistics, money, comms, marketing, reports"]
  rt["realtime (Socket.IO)"]
  pg[("PostgreSQL 'rally'<br/>one schema per service")]
  redis[("Redis<br/>event bus, queues, cache")]
  gw --> svc
  gw --- rt
  svc --> pg
  svc --> redis
  redis --> rt
```

- **Microservices, one database.** There are 11 services plus the gateway and realtime. They share one PostgreSQL database called `rally`, but each service has **its own schema and its own login role** (`rally_leads` can only see the `rally_leads` schema). Services never read each other's tables; they talk through the event bus on Redis (ADR-017).
- **Bundle mode.** On the free tier, and usually on your laptop, every service runs inside **one Node process** (`services/bundle`). The code is the same; only the packaging differs. `pnpm services:up` runs them as separate containers instead.
- **Migrations run themselves.** When a service starts it applies its own pending migrations under a PostgreSQL advisory lock, so two copies never migrate at once.

## 3. Local: run Rally on your computer

### 3.1 What you need once

- **Node 24** (22.12 or newer works) and **pnpm 10**: `corepack enable`
- **Docker Desktop**, running
- Free ports: 5432, 6379, 9000, 9001, 1025, 8025, 4500, 5173, 3001 (and 8081 for the database viewer). To move one, set its `*_PORT` variable in `.env`, for example `POSTGRES_PORT=5434`, and change the matching URLs.

### 3.2 First start

Run these from the repo folder, one at a time:

```bash
pnpm install
```

```bash
docker compose up -d --wait
```

This starts PostgreSQL, Redis, MinIO, Mailpit, stripe-mock and WireMock. On first start PostgreSQL creates the 10 `rally_<service>` schemas and roles from `ops/postgres/init/`.

```bash
cp .env.example .env && pnpm keys:dev
```

`keys:dev` adds the local signing keys to `.env`. Then set `SEED_DEMO_PASSWORD=<a password of your choice>` in `.env` for the demo account.

### 3.3 Start the apps

Three terminals:

```bash
pnpm turbo build --filter=@rally/bundle... && PORT=4500 node --env-file=.env services/bundle/dist/main.js
```

```bash
pnpm --filter @rally/admin dev
```

```bash
RALLY_API_URL=http://localhost:4500 pnpm --filter @rally/portal dev
```

Then fill it with a demo agency:

```bash
pnpm seed:demo
```

| Open | Address |
|---|---|
| Admin | http://localhost:5173 (sign in as `owner@alpha-events.test` with `SEED_DEMO_PASSWORD`) |
| Public enquiry form | http://localhost:3001/alpha-events-demo/f/enquiry |
| API health | http://localhost:4500/health and /ready |
| Emails Rally sent | http://localhost:8025 (Mailpit) |
| File storage | http://localhost:9001 (MinIO console) |
| Database viewer | http://localhost:8081 after `pnpm db:ui` ([§5](#5-look-at-the-database-every-schema)) |

> **After you change service code**, stop the bundle (Ctrl+C) and run the build-and-start command again. The admin and portal reload by themselves.

### 3.4 Each service in its own container

Closer to production's later, paid layout:

```bash
pnpm services:up
```

The gateway is then on :4000 and the services on 4101–4111. Point the admin at it with `VITE_API_URL=http://localhost:4000` and the portal with `RALLY_API_URL=http://localhost:4000`.

### 3.5 Stop, reset, start over

| To… | Run |
|---|---|
| Stop the containers, keep the data | `docker compose stop` |
| Start them again | `docker compose up -d --wait` |
| **Delete all local data** and start empty | `docker compose down -v`, then `docker compose up -d --wait` and `pnpm seed:demo` |
| Re-create the schemas and roles on an existing volume | `pnpm db:services` |

## 4. Dev: pull requests and the test pipeline

Every change goes through a pull request. `.github/workflows/ci.yml` runs on each one:

| Job | What it checks |
|---|---|
| Quality | Prettier, `turbo build lint typecheck`, dependency rules (`lint:deps`: services may not import each other or use raw SQL outside `src/db`), migration check (`db:check`), OpenAPI drift (`openapi:check`) |
| Tests | Starts PostgreSQL, Redis and MinIO in Docker and runs every test. It **fails if an integration test was skipped**, so a missing database can't hide a failure. |
| Security | gitleaks (no secrets in any commit) and `pnpm audit` (no high or critical advisories) |

Run the same checks locally before you push:

```bash
pnpm prettier --check . && pnpm turbo build lint typecheck && pnpm lint:deps && pnpm db:check && pnpm openapi:check && pnpm turbo test
```

The working rule for this repo: when all checks pass, the PR is merged into `main` with a **merge commit** (not squash), so each commit keeps its `TaskFlow: <ticket>` line, which the TaskFlow board picks up.

After a merge, `deploy.yml` deploys dev by itself once CI passes ([ENVIRONMENTS.md §2](ENVIRONMENTS.md#2-how-a-change-moves-from-local-to-live)).

## 5. Look at the database: every schema

### 5.1 The schemas

All data lives in one database, `rally`. Each service owns one schema:

| Schema | Owned by | Tables today |
|---|---|---|
| `rally_identity` | identity | `users`, `sessions`, `refresh_tokens`, `email_tokens`, `memberships` (with each member's role), `invites` |
| `rally_tenancy` | tenancy | `tenants` (agencies, plan, trial) |
| `rally_leads` | leads | `forms`, `contacts`, `leads`, `lead_events` (timeline), `reminders` |
| `rally_sales` | sales | `catalog_items`, `catalog_package_items`, `quotes` (every version), `quote_lines` |
| `rally_events` | events | `events`, `event_tasks` (checklists), `vendors`, `vendor_bookings` |
| `rally_logistics` | logistics | (Phase 7) |
| `rally_money` | money | `invoices`, `invoice_lines`, `payments`, `payment_claims` (payments clients reported), `expenses` |
| `rally_comms` | comms | (later) |
| `rally_marketing` | marketing | (later) |
| `rally_reports` | reports | (later) |

Every schema also has three plumbing tables:
- `__drizzle_migrations`: which migrations have run.
- `outbox`: events waiting to be published to the bus.
- `processed_event`: events already handled, so none is handled twice.

Almost every business table has a `tenant_id` column: the agency the row belongs to. Agencies are in `rally_tenancy.tenants`.

### 5.2 In the browser: Adminer (easiest)

```bash
pnpm db:ui
```

1. Open http://localhost:8081.
2. Log in with System **PostgreSQL**, Server **postgres**, Username **rally**, Password **rally-root**, Database **rally**. These are the local-only values from `docker-compose.yml`, not secrets.
3. Pick a schema from the **Schema** dropdown on the left, for example `rally_leads`.
4. Click a table, then **Select data** to see the rows. **SQL command** runs any query.

The `rally` user is the local superuser, so it sees every schema. To see exactly what one service sees, log in as that service's role instead, for example user `rally_leads`, password `rally-leads-dev`.

Stop Adminer when you're done:

```bash
docker compose --profile tools stop adminer
```

### 5.3 In the terminal: psql

```bash
pnpm db:psql
```

Useful commands inside psql:

| Command | What it does |
|---|---|
| `\dn` | List schemas |
| `\dt rally_leads.*` | List one schema's tables |
| `\d rally_leads.leads` | Show a table's columns and indexes |
| `SET search_path = rally_leads;` | Use a schema without typing its name each time |
| `\x auto` | Readable layout for wide rows |
| `\q` | Quit |

### 5.4 In a desktop app (TablePlus, DBeaver, pgAdmin, DataGrip)

Create a PostgreSQL connection with Host `127.0.0.1`, Port `5432` (or your `POSTGRES_PORT`), User `rally`, Password `rally-root`, Database `rally`, SSL off. Every `rally_*` schema shows up in the tree.

### 5.5 Handy queries

```sql
-- How many rows each agency has, per main table
SELECT t.name AS agency,
  (SELECT count(*) FROM rally_leads.leads l WHERE l.tenant_id = t.id) AS leads,
  (SELECT count(*) FROM rally_leads.contacts c WHERE c.tenant_id = t.id) AS contacts,
  (SELECT count(*) FROM rally_identity.memberships m WHERE m.tenant_id = t.id) AS members
FROM rally_tenancy.tenants t ORDER BY t.created_at;

-- Latest enquiries with the person's name
SELECT l.created_at, c.name, c.phone, l.stage, l.answers->>'eventType' AS event
FROM rally_leads.leads l JOIN rally_leads.contacts c ON c.id = l.contact_id
ORDER BY l.created_at DESC LIMIT 20;

-- One lead's timeline
SELECT created_at, kind, data FROM rally_leads.lead_events WHERE lead_id = '<lead id>' ORDER BY created_at;

-- Which migrations ran in a schema
SELECT id, hash, to_timestamp(created_at / 1000) FROM rally_leads.__drizzle_migrations ORDER BY id;

-- The MVP flow for one agency: quotes, the events they made, money in and out
SELECT q.title, q.status, q.total_minor / 100.0 AS quote_total,
  e.status AS event_status,
  (SELECT sum(i.paid_minor) FROM rally_money.invoices i WHERE i.quote_id = q.id) / 100.0 AS collected,
  (SELECT sum(x.amount_minor) FROM rally_money.expenses x WHERE x.event_id = e.id) / 100.0 AS spent
FROM rally_sales.quotes q LEFT JOIN rally_events.events e ON e.quote_id = q.id
WHERE q.tenant_id = '<agency id>' ORDER BY q.created_at DESC;

-- Payments clients reported that wait for the agency to check
SELECT c.created_at, c.method, c.reference, c.amount_minor / 100.0 AS amount, c.status
FROM rally_money.payment_claims c WHERE c.status = 'pending' ORDER BY c.created_at;

-- Who is in which agency, with their role
SELECT t.name AS agency, u.email, m.role
FROM rally_identity.memberships m JOIN rally_identity.users u ON u.id = m.user_id
JOIN rally_tenancy.tenants t ON t.id = m.tenant_id ORDER BY t.name, m.role;

-- Events not yet published to the bus (should be 0 or close to it)
SELECT 'leads' AS schema, count(*) FROM rally_leads.outbox WHERE published_at IS NULL
UNION ALL SELECT 'tenancy', count(*) FROM rally_tenancy.outbox WHERE published_at IS NULL
UNION ALL SELECT 'identity', count(*) FROM rally_identity.outbox WHERE published_at IS NULL;
```

The joins across schemas above work only because `rally` is a superuser. That is fine for looking around; the services themselves can never do it.

### 5.6 The live database

Never browse production as a service role or the admin user. Once a live database exists, create a **read-only role** once, as the admin user:

```sql
CREATE ROLE rally_readonly LOGIN PASSWORD '<long random password from your password manager>';
DO $$ DECLARE s text; BEGIN
  FOR s IN SELECT nspname FROM pg_namespace WHERE nspname LIKE 'rally\_%' LOOP
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO rally_readonly', s);
    EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA %I TO rally_readonly', s);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA %I GRANT SELECT ON TABLES TO rally_readonly', s, s);
  END LOOP;
END $$;
```

Then connect with any tool from §5.2–5.4 using the host, port and database from the Aiven console, user `rally_readonly`, and **SSL required** (download Aiven's CA certificate if the tool asks). Keep that password in your password manager only. Remember that live data is real people's data: look only at what you need, and don't copy it to your laptop.

## 6. Live: production

Moved to **[ENVIRONMENTS.md](ENVIRONMENTS.md)**: setting up dev ([§4](ENVIRONMENTS.md#4-dev-set-up-once)) and live ([§6](ENVIRONMENTS.md#6-live-when-you-are-ready)), releasing ([§7](ENVIRONMENTS.md#7-releasing-to-live)), and rolling back, rotating secrets and monitoring ([§8](ENVIRONMENTS.md#8-looking-after-all-three)).

## 7. Settings and secrets

| Where | What goes there |
|---|---|
| `.env` (local) | Copied from `.env.example`. Local-only values plus keys from `pnpm keys:dev`. **Never commit it.** |
| GitHub → Settings → Environments (`dev`, `live`) | Only what the deploy job needs, per environment: the Render deploy hook, the Vercel token and the addresses ([ENVIRONMENTS.md §4.8](ENVIRONMENTS.md#48-github-let-the-workflow-deploy-dev)) |
| Render → Environment | Every API variable: database URLs, `REDIS_URL`, signing keys, provider keys. The full list is in [TDD §22.3](TDD.md#223-service-environment-variables) |
| GitHub → Settings → Environments | `API_URL`, `ADMIN_URL`, `PORTAL_URL` and the deploy secrets; the workflow passes the addresses to Vercel |
| Your password manager | A copy of every production secret |

Rules:
- Production keys are made fresh for production. Never reuse a local key.
- No secret goes in code, a commit, a chat or a ticket.
- An agency's own credentials (SSLCommerz store, WhatsApp number, Meta token) are stored encrypted in the database, not in environment variables.

## 8. Changing the database

Each service keeps its tables in `services/<name>/src/db/schema.ts` (Drizzle).

1. Edit `schema.ts`.
2. Generate the migration:
   ```bash
   pnpm --filter @rally/<service> db:generate
   ```
3. Open the new SQL file in `services/<name>/drizzle/`, read it, and remove any `"public".` prefix in `REFERENCES` lines (each service's tables live in its own schema).
4. Restart the service; it applies the migration on start.
5. Check: `pnpm db:check`, and look at the table in Adminer.
6. Commit the schema change and the SQL file together.

Raw SQL is only allowed inside a service's `src/db/` folder; `pnpm lint:deps` enforces it.

## 9. Everyday commands

| Command | What it does |
|---|---|
| `docker compose up -d --wait` | Start PostgreSQL, Redis, MinIO, Mailpit, stripe-mock, WireMock |
| `pnpm services:up` | Gateway and every service, each in its own container |
| `pnpm seed:demo` | Add the demo agency "Alpha Events": enquiries, catalogue, vendors, a booked wedding (deposit paid, a payment to check, vendors, expenses) and a quote waiting for the client. Safe to run again |
| `pnpm db:ui` | Database viewer (Adminer) at :8081 |
| `pnpm db:psql` | psql in the local database as the superuser |
| `pnpm db:services` | Re-create the service schemas and roles |
| `pnpm keys:dev` | Add any missing local signing keys to `.env` |
| `pnpm turbo test` | Every test (needs the containers up) |
| `pnpm --filter @rally/<pkg> test` | One package's tests |
| `pnpm openapi:generate` | Rebuild the API spec and clients after route changes |
| `node tools/taskflow-import/sync.mjs --dry-run` | Preview what the TaskFlow sync would change |

## 10. Troubleshooting

| Problem | Fix |
|---|---|
| `port is already allocated` | Another container uses the port. Stop it, or set the matching `*_PORT` in `.env`. |
| `role "rally_sales" does not exist` | The Postgres volume is older than the init scripts: `pnpm db:services`. |
| `password authentication failed` | Check the `DATABASE_URL_*` lines in `.env` against `.env.example`. |
| Bundle logs `Stream isn't writeable` once at start | Harmless: Redis wasn't connected yet and the bus retries. |
| Admin shows a blank page or 401s | The bundle isn't running, or was started before `pnpm keys:dev`. Restart it. |
| No confirmation email | Look in Mailpit at http://localhost:8025. |
| Tests say "skipped" | The containers aren't up: `docker compose up -d --wait postgres redis minio`. |
| Live site takes a minute to answer | Render's free service was asleep; it wakes on the first request. |

## 11. Where each MVP feature lives

A map for developers: for each step in [MVP.md](MVP.md), the service that owns it, its tables, its main routes and the admin or portal file.

| MVP step | Service | Tables | Main routes | Screen |
|---|---|---|---|---|
| Sign up, sign in | identity, tenancy | `users`, `sessions`, `tenants` | `/auth/*`, `/tenant` | `apps/admin/src/auth-pages.tsx` |
| Team and roles | identity, gateway | `memberships`, `invites` | `/team`, `/team/invites`, `/public/invites/:token` | `apps/admin/src/team.tsx` (Settings), `JoinPage` |
| Event documents | events | `event_documents` (files in the private bucket) | `/events/:id/documents`, `/events/:id/documents/uploads` | `documents.tsx` on the event page |
| Enquiries | leads | `forms`, `contacts`, `leads`, `lead_events`, `reminders`, `assignment_rules` | `/public/forms/*`, `/leads`, `/leads/assignment-rules` | `inbox.tsx`, `pipeline.tsx`, `assignment.tsx` (Settings) |
| Quotes | sales | `quotes`, `quote_lines`, `catalog_*` | `/quotes`, `/quotes/:id/send`, `/public/quotes/:token` | `quotes.tsx`, portal `app/q/[token]` |
| Booking on acceptance | events, money (bus handlers) | `events`, `invoices` | event `quote.accepted` → event + 30/50/20 invoices; `invoice.paid` → Confirmed | `events.tsx` |
| Invoices and payments | money | `invoices`, `invoice_lines`, `payments` | `/invoices`, `/invoices/:id/send`, `/invoices/:id/payments` | `finance.tsx` |
| Payments clients report | money | `payment_claims` | `POST /public/invoices/claims`, `/invoices/claims/:id/verify` and `/reject` | portal Payments, `finance.tsx` (`PaymentChecks`) |
| Checklist | events | `event_tasks` | `/events/:id/tasks`, `/events/tasks/due` | `events.tsx` (`Checklist`) |
| Vendors | events | `vendors`, `vendor_bookings` | `/vendors`, `/events/:id/bookings`, `/bookings/:id` | `vendors.tsx` |
| Expenses and profit | money | `expenses` | `/expenses?eventId=` | `events.tsx` (`Expenses`, money tiles) |
| Clients | leads, sales, events, money | (read from the others by phone) | `/leads/contacts`, `?phone=` on `/quotes`, `/events`, `/invoices` | `clients.tsx` |
| Dashboard | (reads) | | `/leads`, `/events`, `/invoices`, `/events/tasks/due` | `dashboard.tsx` |

**Role limits.** The access token carries the member's role in the agency. The gateway checks every change against `services/gateway/src/roles.ts` before the request reaches a service: owners change everything; planners change enquiries, quotes, catalogue, events, vendors and expenses; finance changes invoices and expenses. Reads are open to every member. Team changes are checked again inside identity.

**Changes apply on the next request.** When an owner changes someone's roles, suspends or removes them, or the agency turns read-only or back, identity writes a mark in Redis (`rally:access-changed:<tenant>[:<user>]`, kept 16 minutes; `packages/service-kit/src/access-changes.ts`). The gateway refuses an access token issued before that mark with a 401 and the header `x-rally-access-changed`, and the admin then fetches a fresh token and reloads its data. If Redis is down the request is allowed, and the old token simply lapses at its 15 minutes.

**Background work.** Jobs run inside the API process (bundle mode): quote expiry reminders (sales), overdue invoice reminders at 1, 3 and 7 days (money). They use Redis and survive a restart.

**Tests.** Each service has `test/integration.test.ts`, which makes its own throwaway database on the local PostgreSQL (port 5432) and runs every migration first. Run one service with `pnpm --filter @rally/<service> test`; the admin's screen tests are in `apps/admin/src/test/app.test.tsx` and need no database.
