# Rally

**SaaS for event management companies:** from the first WhatsApp message to the final profit report.

Agencies use Rally to:
- capture enquiries from WhatsApp, Facebook and web forms in one inbox
- quote and take deposits online (cards, bKash, Nagad)
- manage vendors, expenses and client invoices
- run the event day with routes on Google Maps, live staff tracking and offline QR check-in

> **Status:** in development. Working today: sign-up and agencies, the public enquiry form, Inbox, Pipeline, notes and
> reminders, Dashboard and Clients. **[Look around the demo](https://rally-admin-dev.vercel.app/demo)** (no sign-up; the first
> load can take a minute). How to use it: [user manual](docs/USER-MANUAL.md); how to run it:
> [technical guide](docs/OPERATIONS.md).

## Try it locally

Needs Node 24, pnpm and Docker.

```bash
pnpm install
docker compose up -d --wait          # PostgreSQL, Redis, Mailpit (emails at http://localhost:8025) and friends
cp .env.example .env && pnpm keys:dev   # local settings and signing keys
pnpm turbo build --filter=@rally/bundle... && PORT=4500 node --env-file=.env services/bundle/dist/main.js   # every service in one process on :4500
pnpm --filter @rally/admin dev       # admin on http://localhost:5173
RALLY_API_URL=http://localhost:4500 pnpm --filter @rally/portal dev   # public pages on http://localhost:3001
pnpm seed:demo                       # demo agency "Alpha Events" with a week of enquiries
pnpm db:ui                           # browse every database schema at http://localhost:8081
```

Sign in to the admin as `owner@alpha-events.test` with `SEED_DEMO_PASSWORD` from `.env`, or create your own agency
with "Start a 14-day trial" (the confirmation email lands in Mailpit). Share the enquiry form from the Inbox; a
submission appears there within seconds.


## Documents
| Document | What it covers |
|---|---|
| [Running Rally](docs/RUNNING.md) | **Start here:** run it locally, on dev, and what to do for live. Same code everywhere; only settings change |
| [Technical overview](docs/TECHNICAL.md) | Rally as built today: services, packages, design rules, stack, quality gates |
| [Feature story](docs/FEATURE-STORY.md) | One agency's journey through every built feature, from first enquiry to profit |
| [Roadmap](docs/ROADMAP.md) | What we build next, in order, with effort |
| [Demo videos](docs/demo/README.md) | End-to-end videos of each feature |
| [User manual](docs/USER-MANUAL.md) | How to use Rally, step by step, in plain language |
| [Technical guide](docs/OPERATIONS.md) | Running Rally locally; settings and secrets; looking at every database schema |
| [Environments guide](docs/ENVIRONMENTS.md) | Local, dev and live: setting each up, deploying, releasing, rolling back and looking after them |
| [Brief plan](docs/PLAN.md) | One-page summary: users, money flows, stack, build order |
| [BRD](docs/BRD.md) | Business requirements: problem, goals, market, personas, processes, rules, risks, roadmap |
| [SRS](docs/SRS.md) | Software requirements: use cases, permissions, 120 functional requirements, screens, non-functional requirements |
| [TDD](docs/TDD.md) | Technical design: architecture, data model, API, flows, payments, maps, messaging, security, mobile, CI/CD, deployment |
| [Test plan](docs/TEST-PLAN.md) | Feature tests (Gherkin, Playwright, Maestro), fakes, load, accessibility and security testing |
| [Meta setup guide](docs/setup/meta-whatsapp-facebook.md) | Step-by-step WhatsApp, Facebook, Lead Ads, Pixel and Conversions API setup |
| [Monitoring setup guide](docs/setup/monitoring.md) | Step-by-step Datadog, Sentry, Firebase Crashlytics and Better Stack setup |
| [UI/UX design](docs/design/README.md) | The chosen look (A+B blend), design tokens and every admin, portal and app screen |
| [Datadog as code](ops/datadog/README.md) | Dashboards, monitors and SLOs as JSON, with a script to apply them |

## Task list
The whole build is a tree of 459 tickets in [tools/taskflow-import/rally-tasks.mjs](tools/taskflow-import/rally-tasks.mjs): 15 epics (one per build phase) → 64 features → 113 user stories → 267 tasks, monitoring included. Each ticket has a priority, labels, a due date, its source in the docs and a "Done when" check. `sync.mjs` puts it on the [TaskFlow](https://taskflow-ramzan.vercel.app) board and keeps it in step: it sets each ticket's type and parent, adds missing tickets, attaches the documents, lists the project links and posts each commit as a comment. Run it again after changes; it only touches what differs.

```bash
node tools/taskflow-import/sync.mjs --dry-run   # summary, no sign-in
node tools/taskflow-import/sync.mjs             # sign in, review the changes, apply
```

A commit message line `TaskFlow: <ticket title>` also posts that commit on the ticket.

## Planned stack
| Part | Choice |
|---|---|
| Backend | Node.js 22, TypeScript, Fastify, PostgreSQL 17 + Drizzle ORM, Redis, BullMQ, Socket.IO |
| Web admin | React, Vite, TanStack Router and Query |
| Portal and forms | Next.js |
| Mobile | Kotlin Multiplatform + Compose Multiplatform (Android and iOS) |
| Integrations | Google Maps Platform, Stripe (Billing, Connect), SSLCommerz, WhatsApp Cloud API, Meta Graph, Marketing and Conversions APIs |
| Quality | GitHub Actions, Vitest, Testcontainers, Playwright + playwright-bdd, Maestro, k6, Lighthouse CI |
| Monitoring | OpenTelemetry, Datadog (APM, logs, RUM, dashboards, SLOs), Sentry, Firebase Crashlytics, Better Stack |
