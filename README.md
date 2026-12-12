# Rally

**SaaS for event management companies:** from the first WhatsApp message to the final profit report.

Agencies use Rally to:
- capture enquiries from WhatsApp, Facebook and web forms in one inbox
- quote and take deposits online (cards, bKash, Nagad)
- manage vendors, expenses and client invoices
- run the event day with routes on Google Maps, live staff tracking and offline QR check-in

> **Status:** design phase. The documents below are complete and the build starts next.

## Documents
| Document | What it covers |
|---|---|
| [Brief plan](docs/PLAN.md) | One-page summary: users, money flows, stack, build order |
| [BRD](docs/BRD.md) | Business requirements: problem, goals, market, personas, processes, rules, risks, roadmap |
| [SRS](docs/SRS.md) | Software requirements: use cases, permissions, 119 functional requirements, screens, non-functional requirements |
| [TDD](docs/TDD.md) | Technical design: architecture, data model, API, flows, payments, maps, messaging, security, mobile, CI/CD, deployment |
| [Test plan](docs/TEST-PLAN.md) | Feature tests (Gherkin, Playwright, Maestro), fakes, load, accessibility and security testing |
| [Meta setup guide](docs/setup/meta-whatsapp-facebook.md) | Step-by-step WhatsApp, Facebook, Lead Ads, Pixel and Conversions API setup |

## Task list
The whole build is broken into 210 tickets across 14 phases in [tools/taskflow-import/rally-tasks.mjs](tools/taskflow-import/rally-tasks.mjs). Each ticket has a priority, labels, a due date, its source in the docs and a "Done when" check. To load them into [TaskFlow](https://taskflow-ramzan.vercel.app) as a project board:

```bash
node tools/taskflow-import/import.mjs --dry-run   # show the summary
node tools/taskflow-import/import.mjs             # sign in and create the "Rally" project
```

## Planned stack
| Part | Choice |
|---|---|
| Backend | Node.js 22, TypeScript, Fastify, MySQL 8 + Drizzle ORM, Redis, BullMQ, Socket.IO |
| Web admin | React, Vite, TanStack Router and Query |
| Portal and forms | Next.js |
| Mobile | Kotlin Multiplatform + Compose Multiplatform (Android and iOS) |
| Integrations | Google Maps Platform, Stripe (Billing, Connect), SSLCommerz, WhatsApp Cloud API, Meta Graph, Marketing and Conversions APIs |
| Quality | GitHub Actions, Vitest, Testcontainers, Playwright + playwright-bdd, Maestro, k6, Lighthouse CI |
