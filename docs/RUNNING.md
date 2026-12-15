# Running Rally: local, dev and live

One page that tells you how to run Rally in each of its three places. The deep guides behind it are
[ENVIRONMENTS.md](ENVIRONMENTS.md) (setting up dev and live, step by step) and [OPERATIONS.md](OPERATIONS.md)
(day-to-day running, the database, troubleshooting).

## The one rule: same code, different settings

Rally is built once and runs the same everywhere. **The only thing that changes between local, dev and live is
the settings** (environment variables). There are no "dev builds", no `if (dev)` features and no separate
branches of code that behave differently.

| What changes | Where it is set |
|---|---|
| Which environment this is | `RALLY_ENV` = `local`, `dev` or `live` |
| Which database, Redis and file bucket | `DATABASE_URL_*`, `REDIS_URL`, `S3_*` |
| Signing keys | `ACCESS_TOKEN_*`, `CONTEXT_*` (fresh for each environment) |
| Email | `SMTP_URL`, `MAIL_FROM` (Mailpit locally, Brevo on dev and live) |
| Payments | `SSLCOMMERZ_*` (sandbox on local and dev; real only on live) |
| AI help | `AI_API_KEY` (empty = off), `AI_BASE_URL`, `AI_MODEL`. See [AI.md](AI.md) |
| Addresses | `API_PUBLIC_URL`, `WEB_ADMIN_URL`, `PORTAL_URL`, `CORS_ORIGINS` |

`RALLY_ENV` doesn't switch features on or off. It only turns on **safety checks** that stop a hosted copy
from starting with unsafe settings (see [ENVIRONMENTS.md §1](ENVIRONMENTS.md#1-the-rules-that-keep-them-apart)).
For example, real payments are refused anywhere but live, and dev and live insist on an encrypted database
connection.

The settings for each place are listed (names only, never values) in:

| Environment | Settings file | Where the real values live |
|---|---|---|
| Local | [`.env.example`](../.env.example) → copy to `.env` | `.env` on your laptop (never committed) |
| Dev | [`ops/env/dev.env.example`](../ops/env/dev.env.example) | Render and Vercel settings for the dev services |
| Live | [`ops/env/live.env.example`](../ops/env/live.env.example) | Render and Vercel settings for the live services |

```mermaid
flowchart LR
  code["One codebase<br/>(main branch)"] --> L["Local<br/>.env on your laptop"]
  code --> D["Dev<br/>main, auto-deployed<br/>settings in Render/Vercel"]
  code --> V["Live<br/>live branch, deployed on release<br/>settings in Render/Vercel"]
```

## Local: on your computer

You need **Node 24**, **pnpm** and **Docker Desktop**.

```bash
pnpm install
docker compose up -d --wait                  # PostgreSQL, Redis, Mailpit, MinIO (file storage)
cp .env.example .env && pnpm keys:dev        # local settings and fresh signing keys
pnpm turbo build --filter=@rally/bundle...   # build every service
PORT=4500 node --env-file=.env services/bundle/dist/main.js   # all services in one process on :4500
```

Then, in two more terminals:

```bash
pnpm --filter @rally/admin dev                                  # agency admin: http://localhost:5173
RALLY_API_URL=http://localhost:4500 pnpm --filter @rally/portal dev   # public pages: http://localhost:3001
```

Fill it with a demo agency and look around:

```bash
pnpm seed:demo        # "Alpha Events" with enquiries, quotes, events and invoices
```

Sign in at http://localhost:5173 as `owner@alpha-events.test` with the `SEED_DEMO_PASSWORD` from your `.env`.

| What | Address |
|---|---|
| Admin (agency staff) | http://localhost:5173 |
| Public pages (forms, booking page, RSVP) | http://localhost:3001 |
| API (one process for all services) | http://localhost:4500 — health at `/health` |
| Emails Rally sent | http://localhost:8025 (Mailpit) |
| Files (MinIO console) | http://localhost:9001 (user `rally`, password `rally-minio`) |
| Database browser | `pnpm db:ui` → http://localhost:8081 |

Before you push a change, run the same checks CI runs:

```bash
npx prettier --check . && pnpm turbo lint typecheck && pnpm openapi:check && pnpm lint:deps && pnpm test
```

To stop: `Ctrl+C` in each terminal, then `docker compose stop`. To wipe local data: `docker compose down -v`.

Running each service in its own container instead of one process: `pnpm services:up`
([OPERATIONS.md §3.4](OPERATIONS.md#34-each-service-in-its-own-container)).

## Dev: the hosted copy you show people

Dev runs the **`main` branch**. Every merge to `main` deploys it by itself. It has its own database, its own
keys and the SSLCommerz sandbox, so nothing on dev can touch real money or real data.

- **Set it up once** (about an hour, free plans): [ENVIRONMENTS.md §4](ENVIRONMENTS.md#4-dev-set-up-once).
  In short: a free PostgreSQL server, Render (API + Redis from [`render.yaml`](../render.yaml)), Vercel
  (admin and portal), Brevo (email), Neon (database and files), SSLCommerz sandbox.
- **Every day:** merge a pull request to `main`; Render and Vercel deploy it. Check `<api>/health` shows
  `"environment": "dev"` and the new `"version"`.
- **Demo data:** sign up a demo agency on the dev admin, or run `pnpm seed:demo` against the dev API
  ([ENVIRONMENTS.md §5](ENVIRONMENTS.md#5-dev-everyday-use)).

## Live: what to do when you are ready

Live is **not running yet**. Everything it needs is in the repository:

- [`ops/render/live.yaml`](../ops/render/live.yaml): the Render blueprint for the live API and Redis
- [`ops/env/live.env.example`](../ops/env/live.env.example): every setting live needs

When you decide to launch:

1. **Get the accounts:** a paid PostgreSQL with daily backups, your own domain, Brevo sending from that domain,
   an SSLCommerz **live** store (needs your trade licence and bank details), file storage (Neon or Cloudflare R2).
2. **Make fresh secrets** for live: new signing keys and database passwords. Never reuse dev's.
3. **Create the `live` branch** from a `main` that has been checked on dev.
4. **Create the services** from `ops/render/live.yaml` on Render and two new Vercel projects pointing at the
   `live` branch, and fill in the settings from `live.env.example`. Set `SSLCOMMERZ_LIVE=true` only here.
5. **Point your domain** at them (admin, portal and API addresses).
6. **Check** `<api>/health` says `"environment": "live"`, sign up a real agency, and take a small real payment
   and refund it.

From then on, **releasing** means: check the change on dev, then merge `main` into `live`
([ENVIRONMENTS.md §7](ENVIRONMENTS.md#7-releasing-to-live)). Never edit live by hand, and never run
`seed:demo` against it (it refuses to).

The full launch checklist, backups, monitoring and rollback are in
[ENVIRONMENTS.md §6–8](ENVIRONMENTS.md#6-live-when-you-are-ready).
