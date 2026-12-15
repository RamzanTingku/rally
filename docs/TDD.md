# Rally: Technical Design Document (TDD)

| | |
|---|---|
| Product | Rally, SaaS for event management companies |
| Document | Technical Design Document |
| Version | 0.1 (draft for review) |
| Date | 12 December 2026 |
| Related | [Brief plan](PLAN.md) · [BRD](BRD.md) · [SRS](SRS.md) · [Test plan](TEST-PLAN.md) |

---

## 1. Introduction
This document explains **how** Rally is built to meet the [SRS](SRS.md). Section headings name the SRS modules (`FR-x`) they implement.

**Audience:** developers and reviewers.

**Design principles**
1. **Microservices (decided 2026-12-12).** Rally is split into small services, each owning one business area and its own data, behind one API gateway. Services talk through their APIs and through events. For the free-tier demo, the same services can run together in one process ("bundle mode", §2.5) without changing their code.
2. **Contract first.** Shared zod schemas generate the OpenAPI spec, and the typed clients for the admin, the portal and the KMP app come from that spec.
3. **Tenant safety by construction.** No query can run without a tenant scope (§5).
4. **Outside services are asynchronous.** Webhooks are acknowledged fast and processed from queues; outgoing calls are queued with retries.
5. **Money is exact.** Integer minor units, idempotency everywhere, and a ledger that reconciles.
6. **Offline-capable clients.** The app keeps working without a network where the event day needs it.
7. **Free-tier friendly.** It runs at $0 for the demo, with a clear path to paid hosting.

## 2. Architecture

### 2.1 System context (C4 level 1)
```mermaid
flowchart TB
  team(("Agency team"))
  staff(("Field staff"))
  client(("Clients, guests, vendors"))
  sa(("Platform owner"))
  rally["Rally<br/>event agency platform"]
  meta["Meta<br/>WhatsApp Cloud API, Graph API,<br/>Marketing API, Conversions API"]
  gmaps["Google Maps Platform"]
  stripe["Stripe<br/>Billing and Connect"]
  ssl["SSLCommerz"]
  mail["Brevo email"]
  push["FCM and APNs"]
  team -->|manage agency| rally
  staff -->|event day| rally
  client -->|forms, portal| rally
  sa -->|operate platform| rally
  rally <-->|messages, leads, webhooks| meta
  rally -->|maps, places, routes| gmaps
  rally <-->|payments, webhooks| stripe
  rally <-->|payments, IPN| ssl
  rally -->|email| mail
  rally -->|notifications| push
```

### 2.2 Containers (C4 level 2)
```mermaid
flowchart TB
  team(("Agency team"))
  rallyteam(("Rally team"))
  outside(("Customers, clients,<br/>guests, vendors"))
  mob(("Staff, clients<br/>and attendees"))
  subgraph vercel["Vercel"]
    admin["Admin SPA<br/>React, Vite"]
    console["Platform console SPA<br/>React, Vite"]
    portal["Storefront, booking page,<br/>forms and vendor links<br/>Next.js"]
  end
  app["Mobile app<br/>Kotlin Multiplatform"]
  subgraph svc["Services (Render)"]
    gw["gateway<br/>routing, auth check,<br/>rate limits"]
    rt["realtime<br/>Socket.IO"]
    identity["identity"]
    tenancy["tenancy"]
    leads["leads"]
    sales["sales"]
    events["events"]
    logistics["logistics"]
    money["money"]
    comms["comms"]
    marketing["marketing"]
    reports["reports"]
  end
  bus[("Event bus<br/>Redis Streams")]
  pg[("PostgreSQL 17<br/>one schema per service")]
  r2[("Object storage<br/>Cloudflare R2")]
  third["Meta, Google Maps,<br/>Stripe, SSLCommerz,<br/>Brevo, FCM, APNs"]
  team --> admin
  rallyteam --> console
  outside --> portal
  mob --> app
  admin --> gw
  console --> gw
  portal --> gw
  app --> gw
  admin -.->|WebSocket| rt
  app -.->|WebSocket| rt
  gw --> identity & tenancy & leads & sales & events & logistics & money & comms & marketing & reports
  identity & tenancy & leads & sales & events & logistics & money & comms & marketing & reports <--> bus
  rt --> bus
  identity & tenancy & leads & sales & events & logistics & money & comms & marketing & reports --> pg
  sales & events & money --> r2
  leads & money & comms & marketing & logistics <--> third
```

### 2.3 Services
Each service owns one area of the SRS, its own database schema and its own queues. No service reads another service's tables.

| Service | Owns (SRS) | Main data | Publishes (examples) | Listens to (examples) |
|---|---|---|---|---|
| `gateway` | Public entry for every client | None (routes, rate-limit counters in Redis) | — | — |
| `identity` | Users, sign-in, two-step email codes, sessions, team, roles and permissions (FR-2) | users, sessions, memberships, roles, trusted devices | `user.invited`, `member.roles-changed`, `session.revoked` | `tenant.created` |
| `tenancy` | Agencies, plans, subscriptions, branding, domains, flags, the platform console API (FR-1) | tenants, subscriptions, plans, domains, flags, announcements | `tenant.created`, `tenant.plan-changed`, `tenant.suspended` | `payment.subscription-paid` |
| `leads` | Forms, submissions, inbox, WhatsApp and Facebook channels (FR-3) | forms, submissions, leads, conversations | `lead.created`, `lead.converted` | `booking.created` |
| `sales` | Clients, catalogue, quotes, **storefront offers and bookings, the booking page and its links** (FR-4, FR-5, FR-15) | clients, catalogue, quotes, offers, departures, media, bookings, booking links, the booking-page read model | `quote.accepted`, `booking.created`, `booking.link-reset` | `invoice.issued`, `payment.succeeded`, `approval.requested`, `agenda.updated` |
| `events` | Events, agenda, tasks, documents, approvals, guests, tickets, vendors (FR-6, FR-7) | events, agenda, guests, tickets, vendors, bookings with vendors | `event.created`, `agenda.updated`, `approval.requested`, `ticket.issued` | `quote.accepted`, `booking.created`, `payment.succeeded` |
| `logistics` | Venues, maps, routes, shuttles, live ops, check-in, incidents (FR-8, FR-9) | venues, itineraries, runs, shifts, check-ins, incidents | `checkin.created`, `run.updated`, `incident.created` | `event.created`, `ticket.issued` |
| `money` | Payment providers, invoices, orders, payments, refunds, ledger, expenses, profit and loss (FR-10, FR-11) | invoices, payments, orders, ledger, expenses, budgets | `invoice.issued`, `payment.succeeded`, `payment.subscription-paid` | `quote.accepted`, `booking.created`, `event.created` |
| `comms` | Email, WhatsApp sends, push, templates, announcements, reminders, PDFs (FR-13) | templates, messages, preferences, consent | `message.delivered` | nearly every event that tells someone something |
| `marketing` | Pixel, Conversions API, ad insights, Lead Ads, Page posts (FR-12) | Meta connections, insights | — | `lead.created`, `booking.created`, `payment.succeeded` |
| `reports` | Dashboards, reports, search, audit log (FR-14) | read models built from events, audit log | — | every event |
| `realtime` | Socket.IO for the admin and app (§8) | none (Redis adapter) | — | events that change a screen |

**How they talk**
- **Requests:** clients call only the `gateway`. It checks the access token (public keys from `identity`), applies rate limits, and forwards to the owning service with a short-lived signed context token (`x-rally-context`: user, tenant, permissions, request ID, trace). Services trust only that token.
- **Service to service:** only when an answer is needed right now (for example `sales` asks `money` for a payment link). Calls use the generated clients from `packages/contracts`, a 2 s timeout, retries for reads only, and a circuit breaker.
- **Events:** everything else. A service writes its event to its own `outbox` table in the same transaction as the change; a relay publishes it to a Redis Stream. Consumers use consumer groups and record each event ID in `processed_event`, so handling is idempotent. Event schemas are versioned zod schemas in `packages/contracts`.
- **Read models:** pages that need data from several services read one local copy built from events. The booking page, for example, is served by `sales` from its `booking_view`, which listens to invoices, payments, approvals and agenda changes. So the page still loads if `money` or `events` is down.

```mermaid
sequenceDiagram
  autonumber
  participant C as Customer
  participant P as Storefront (Next.js)
  participant G as gateway
  participant S as sales
  participant B as Event bus
  participant M as money
  participant E as events
  participant N as comms
  C->>P: Book tour, 2 people
  P->>G: POST /public/offers/:id/bookings
  G->>S: forward (public, rate-limited)
  S->>S: hold 2 seats, create booking and link (one transaction + outbox)
  S-->>C: booking page link
  S->>B: booking.created
  B->>M: create deposit invoice
  B->>E: create event or add to departure
  B->>N: send link on WhatsApp
  M->>B: invoice.issued
  B->>S: update booking_view
```

### 2.4 Inside a service
Every service has the same shape, from `packages/service-kit`: config checked by zod, pino logs with redaction, problem+json errors, `/health` and `/ready`, request IDs, OpenTelemetry, context-token checks, tenant-scoped data access (§5), the outbox relay, the event consumer, idempotency keys, and BullMQ for its own delayed jobs.

```text
services/sales/
├── src/
│   ├── routes/        HTTP routes (zod in, zod out)
│   ├── domain/        business rules, no I/O
│   ├── db/            drizzle schema, migrations, scoped repositories (schema rally_sales)
│   ├── events/        handlers for events it listens to
│   ├── jobs/          its own queues
│   └── main.ts        startService({ name: "sales", routes, handlers, jobs })
├── test/
└── Dockerfile
```

### 2.5 Running the services
| Mode | Where | How |
|---|---|---|
| Separate | Paid hosting, staging | One container per service; the gateway finds services by URL (`SERVICE_URL_SALES`, …) |
| Bundle | Free-tier demo (Render free web service), local quick start | `services/bundle` imports every service's `startService` and mounts them in one Fastify process; the gateway calls them in-process. The event bus, schemas and contracts stay the same, so moving a service out needs no code change |
| Compose | Local and CI feature tests | `docker compose --profile services up` runs each service in its own container, to test the real network paths |

## 3. Technology choices (ADRs)
| ADR | Decision | Why | Trade-offs |
|---|---|---|---|
| ADR-001 | **Fastify + TypeScript** for every service. *The modular-monolith part was replaced by ADR-015 on 2026-12-12.* | Fast, explicit plugin model, first-class zod type provider; shows a second Node framework next to TaskFlow's NestJS | Less built-in structure than NestJS: a shared `service-kit` gives every service the same shape |
| ADR-002 | **PostgreSQL 17 + Drizzle ORM** (changed from PostgreSQL 8 in December 2026) | Rich SQL (JSONB, partial indexes, `SKIP LOCKED`, advisory locks) on the most widely hosted open-source database; Drizzle gives typed SQL and plain migrations | Tenant isolation lives in the data-access layer (§5); row-level security is a possible second wall later |
| ADR-003 | **Shared database, `tenant_id` on every row** | Cheapest and simplest for 100s of small agencies | Needs disciplined scoping and tests; a noisy-neighbour risk handled with per-tenant rate limits |
| ADR-004 | **Kotlin Multiplatform + Compose Multiplatform** | One codebase for Android and iOS UI and logic; native performance; new skill for the portfolio | iOS interop for Swift-only SDKs (Stripe) uses small Swift bridges |
| ADR-005 | **Google Maps Platform** | Best place data and traffic-aware routes in Bangladesh | Billing account; caching limits in the terms (§13) |
| ADR-006 | **Stripe Billing for subscriptions; Stripe Connect (Standard, direct charges) and SSLCommerz for agency payments** | Money goes straight to the agency; Rally stays out of fund flows; local wallets through SSLCommerz | Two providers to support behind one interface (§12) |
| ADR-007 | **Vite SPA for the admin, Next.js for the portal and forms** | The admin is an authenticated app; the portal needs server rendering for fast first loads and link previews | Two frontend setups |
| ADR-008 | **BullMQ on Redis** for jobs and delayed work | Retries, backoff, delays, repeatable jobs | Free Redis has no persistence: scheduled work is also stored in PostgreSQL and re-queued on boot (§9) |
| ADR-009 | **Socket.IO** with the Redis adapter | Rooms, reconnection, fallbacks, works with the Kotlin client | Heavier than raw WebSockets |
| ADR-010 | **ULID IDs; money as BIGINT minor units plus currency** | Sortable IDs without leaking counts; exact money | IDs are 26 characters |
| ADR-011 | **RFC 9457 problem details** for errors | One error shape for all clients | — |
| ADR-012 | **PDFs from HTML with headless Chromium** in the worker | Correct Bangla shaping and fonts, which pure-JS PDF libraries get wrong | Memory heavy: one PDF at a time, with a queue |
| ADR-013 | **OpenAPI-generated clients** (`openapi-typescript` for web, OpenAPI Generator `kotlin` multiplatform for the app) | No hand-written API code; drift caught in CI | Generator quirks |
| ADR-015 | **Microservices**: 11 business services plus a gateway and a realtime edge (§2.3), each owning its schema and deploying on its own | The owner's decision; teams and features can move and scale separately; a failing area doesn't take down bookings and payments | More moving parts: distributed tracing, contract tests and event versioning are required, not optional |
| ADR-016 | **Redis Streams as the event bus**, with a transactional outbox per service and idempotent consumers | Redis is already in the stack; consumer groups, replay and back-pressure without a new broker | Not a full broker: retention is capped (7 days); can move to NATS JetStream behind the same `bus` interface |
| ADR-017 | **One PostgreSQL database, one schema and one role per service** | Data ownership is enforced by grants, at the cost of one server | No cross-service joins: read models are built from events |
| ADR-018 | **API gateway** (Fastify) in front of all services, with signed context tokens | One public URL, one place for auth checks, CORS and rate limits | An extra hop (about 5 ms); the gateway must stay thin |
| ADR-019 | **Bundle mode** for the free tier (§2.5) | Free hosting has one small instance; the demo still costs $0 | Bundle mode can hide network problems, so CI also runs the Compose mode |
| ADR-014 | **OpenTelemetry for instrumentation; Datadog as the main backend; Sentry for errors; Crashlytics for app crashes** | One vendor-neutral instrumentation; Datadog connects traces, logs, metrics and sessions in one place; Sentry and Crashlytics are free and stay on when Datadog is off | Datadog APM, logs and RUM are paid, so the backend is switchable by an env var (§23.9); four monitoring tools to set up |

## 4. Repository structure
```text
rally/
├── services/
│   ├── gateway/             public entry: routing, token check, rate limits, CORS, merged OpenAPI
│   ├── realtime/            Socket.IO edge fed by the event bus
│   ├── identity/  tenancy/  leads/  sales/  events/
│   ├── logistics/ money/    comms/  marketing/  reports/
│   │   └── src/ routes, domain, db, events, jobs, main.ts   (same shape everywhere, §2.4)
│   └── bundle/              runs all services in one process for the free tier (§2.5)
├── apps/
│   ├── admin/               React + Vite admin for agency staff
│   ├── console/             React + Vite platform console for the Rally team
│   └── portal/              Next.js: storefront, booking page, public forms, vendor links
├── packages/
│   ├── service-kit/         config, logs, errors, health, context tokens, tenant scoping, outbox, bus, idempotency
│   ├── contracts/           zod schemas for every API and event, versioned; OpenAPI per service
│   ├── shared/              enums, money and date helpers, form schema
│   ├── api-client/          generated TypeScript clients
│   ├── ui/                  design tokens shared by admin, console and portal
│   └── telemetry/           OTel setup, log fields and redaction list, RUM and Sentry start-up for web
├── mobile/                  Gradle KMP project (shared + androidApp + iosApp)
├── tests/
│   ├── features/            Gherkin feature files (web and API)
│   ├── contracts/           consumer and provider contract tests between services
│   ├── e2e/                 Playwright step definitions and fixtures
│   ├── fakes/               WireMock mappings, webhook signers, fake maps
│   └── load/                k6 scripts
├── docs/                    PLAN, BRD, SRS, TDD, TEST-PLAN, setup guides, ADRs, design
├── ops/datadog/             dashboards, monitors and SLOs as JSON
├── docker-compose.yml       PostgreSQL, Redis, MinIO, Mailpit, stripe-mock, WireMock (+ "services" profile)
└── .github/workflows/       ci, mobile, cd, release, nightly
```

## 5. Multi-tenancy design (FR-1, NFR-01)

### 5.1 Rules
1. Every tenant-owned table has `tenant_id CHAR(26) NOT NULL`, and every index used for lookups starts with `tenant_id`.
2. Code outside a service's `db/` may not import the raw Drizzle client, and no service may connect to another service's schema: each service's database user only has grants on its own schema.
3. All queries go through `scoped(ctx)`, which adds `tenant_id = ctx.tenantId` to every select, update and delete, and sets it on every insert.
4. Jobs, socket rooms, cache keys and file keys all carry the tenant ID (`t:{tenantId}:...`).
5. Cross-tenant access is only possible through the explicit `platform(ctx)` repository, used only by platform-console routes (context tokens with a platform role) and always audited.

### 5.2 Resolving the tenant
```mermaid
sequenceDiagram
  autonumber
  participant B as Browser or app
  participant P as Portal (Next.js)
  participant A as gateway + service
  participant R as Redis
  participant D as PostgreSQL
  alt Admin or app request
    B->>A: Request with access token
    A->>A: Verify JWT, read tenant and role claims
    A->>R: Check session not revoked
  else Portal request on a custom domain
    B->>P: GET events.agency.com/f/wedding
    P->>A: Resolve host
    A->>R: Look up host to tenant (cache 10 min)
    R-->>A: Miss
    A->>D: SELECT tenant_id FROM domain WHERE host = ?
    A->>R: Cache result
    A-->>P: tenantId, branding
  end
  A->>A: Build request context (tenantId, userId, role, plan)
  A->>D: Scoped queries only
```

### 5.3 Scoped repository (sketch)
```ts
// db/scoped.ts
export function scoped(ctx: RequestContext) {
  const t = ctx.tenantId;
  return {
    select<T extends TenantTable>(table: T, where?: SQL) {
      return db.select().from(table).where(and(eq(table.tenantId, t), where));
    },
    insert<T extends TenantTable>(table: T, values: Omit<InferInsert<T>, "tenantId">[]) {
      return db.insert(table).values(values.map((v) => ({ ...v, tenantId: t })));
    },
    update<T extends TenantTable>(table: T, set: Partial<InferInsert<T>>, where: SQL) {
      return db.update(table).set(set).where(and(eq(table.tenantId, t), where));
    },
    delete<T extends TenantTable>(table: T, where: SQL) {
      return db.delete(table).where(and(eq(table.tenantId, t), where));
    },
  };
}
```

### 5.4 Plans and entitlements
- `plan_entitlement` holds limits and feature flags per plan; `tenant_override` holds exceptions set by super-admins.
- They are resolved once per request (cached in Redis for 5 minutes and cleared on change).
- `ent.require(ctx, "feature.whatsapp")` throws a 402 `plan-limit` problem; `ent.checkCount(ctx, "events.active")` counts before inserts.

### 5.5 Isolation tests
The integration suite seeds two agencies (A and B) with one of everything. It then:
- calls **every route in the OpenAPI spec** as a user of A with B's IDs and expects 404
- joins B's socket rooms and expects refusal
- fetches B's signed file URLs with A's session and expects refusal

New routes are tested automatically because the list comes from the spec (see [TEST-PLAN §9.1](TEST-PLAN.md#91-tenant-isolation)).

## 6. Data design

### 6.1 Conventions
- IDs: ULID `CHAR(26)`. Time: `DATETIME(3)` in UTC; each event stores its IANA time zone (default `Asia/Dhaka`).
- Money: `BIGINT` minor units (paisa, cents) plus `CHAR(3)` currency; stored FX rate `DECIMAL(18,8)` and `base_amount`.
- Soft delete only where users expect undo (`deleted_at`); financial records are never deleted (void instead).
- `created_at`, `updated_at`, `created_by` on every table; `version INT` for optimistic locking on documents that are often edited (quotes, agendas).
- JSON columns only for flexible data (form schemas and answers, provider payloads) with generated columns for anything that is queried.

### 6.2 Tenancy and identity
```mermaid
erDiagram
  TENANT ||--o{ MEMBERSHIP : has
  USER ||--o{ MEMBERSHIP : joins
  TENANT ||--o{ ROLE : defines
  MEMBERSHIP ||--o{ MEMBER_ROLE : holds
  ROLE ||--o{ MEMBER_ROLE : "given as"
  USER ||--o{ TRUSTED_DEVICE : trusts
  TENANT ||--o{ INVITE : sends
  TENANT ||--|| SUBSCRIPTION : pays
  USER ||--o{ SESSION : opens
  TENANT ||--o{ PROVIDER_ACCOUNT : connects
  TENANT ||--o{ DOMAIN : uses
  TENANT ||--o{ AUDIT_LOG : records
  TENANT {
    char id PK
    varchar slug UK
    varchar name
    varchar status "trialing active read_only suspended closed"
    char base_currency
    varchar timezone
    json branding
    datetime trial_ends_at
  }
  SUBSCRIPTION {
    char id PK
    char tenant_id FK
    varchar plan "starter pro business"
    varchar provider "stripe sslcommerz manual"
    varchar provider_subscription_id
    varchar status
    datetime current_period_end
  }
  USER {
    char id PK
    varchar email UK
    varchar name
    varchar password_hash
    varchar google_sub
    boolean two_step_email "off by default"
    boolean is_super_admin
  }
  MEMBERSHIP {
    char tenant_id PK
    char user_id PK
    varchar status "active suspended"
    boolean all_events
    json staff_skills
  }
  ROLE {
    char id PK
    char tenant_id FK
    varchar key "owner admin planner finance field or custom"
    varchar name
    boolean built_in
    json permissions "list of permission keys"
  }
  MEMBER_ROLE {
    char tenant_id PK
    char user_id PK
    char role_id PK
  }
  TRUSTED_DEVICE {
    char id PK
    char user_id FK
    varchar token_hash
    datetime expires_at
  }
  INVITE {
    char id PK
    char tenant_id FK
    varchar email
    json role_ids
    varchar token_hash
    datetime expires_at
  }
  SESSION {
    char id PK
    char user_id FK
    char family_id
    varchar refresh_hash
    datetime expires_at
    datetime revoked_at
  }
  PROVIDER_ACCOUNT {
    char id PK
    char tenant_id FK
    varchar provider "stripe sslcommerz whatsapp meta"
    varchar external_id
    blob credentials_enc
    varchar status
  }
  DOMAIN {
    char id PK
    char tenant_id FK
    varchar host UK
    varchar status "pending verified active"
  }
  AUDIT_LOG {
    char id PK
    char tenant_id FK
    char actor_id
    varchar action
    varchar entity
    char entity_id
    json diff
    varchar ip
    datetime at
  }
```

### 6.3 Forms, leads and conversations
```mermaid
erDiagram
  FORM ||--o{ FORM_VERSION : versions
  FORM_VERSION ||--o{ SUBMISSION : receives
  CONTACT ||--o{ SUBMISSION : makes
  CONTACT ||--o{ LEAD : becomes
  LEAD ||--o{ SUBMISSION : groups
  LEAD ||--o{ LEAD_ACTIVITY : logs
  CONTACT ||--o{ CONVERSATION : has
  CONVERSATION ||--o{ MESSAGE : contains
  FORM {
    char id PK
    char tenant_id FK
    varchar slug
    varchar kind "enquiry registration rsvp feedback custom"
    char event_id FK
    char current_version_id
    varchar status "draft published closed"
  }
  FORM_VERSION {
    char id PK
    char tenant_id FK
    char form_id FK
    int version
    json schema
    char whatsapp_flow_id
    datetime published_at
  }
  CONTACT {
    char id PK
    char tenant_id FK
    varchar name
    varchar phone_e164
    varchar email
    datetime wa_opt_in_at
    datetime wa_opt_out_at
  }
  SUBMISSION {
    char id PK
    char tenant_id FK
    char form_version_id FK
    char contact_id FK
    char lead_id FK
    varchar channel "web whatsapp_flow fb_lead_ads import"
    json answers
    json utm
    boolean phone_verified
  }
  LEAD {
    char id PK
    char tenant_id FK
    char contact_id FK
    varchar stage
    varchar lost_reason
    char assignee_id
    bigint estimated_value
    datetime first_reply_at
  }
  LEAD_ACTIVITY {
    char id PK
    char tenant_id FK
    char lead_id FK
    varchar type
    json data
    datetime at
  }
  CONVERSATION {
    char id PK
    char tenant_id FK
    char contact_id FK
    varchar channel "whatsapp messenger portal"
    datetime window_expires_at
  }
  MESSAGE {
    char id PK
    char tenant_id FK
    char conversation_id FK
    varchar direction "in out"
    varchar provider_message_id UK
    varchar template_name
    text body
    varchar status
  }
```

### 6.4 Sales and money
```mermaid
erDiagram
  CLIENT ||--o{ QUOTE : receives
  QUOTE ||--o{ QUOTE_LINE : contains
  CATALOG_ITEM ||--o{ QUOTE_LINE : priced_from
  QUOTE ||--o| EVENT : creates
  CLIENT ||--o{ INVOICE : billed
  INVOICE ||--o{ INVOICE_LINE : contains
  INVOICE ||--o{ PAYMENT : settled_by
  PAYMENT ||--o{ REFUND : reversed_by
  CLIENT {
    char id PK
    char tenant_id FK
    varchar kind "person company"
    varchar name
    char contact_id FK
  }
  CATALOG_ITEM {
    char id PK
    char tenant_id FK
    varchar name
    varchar unit "each per_head per_day"
    bigint cost_price
    bigint sell_price
    char default_vendor_id
  }
  QUOTE {
    char id PK
    char tenant_id FK
    char client_id FK
    char lead_id FK
    int version
    char supersedes_id
    varchar status
    char currency
    int guest_count
    bigint total
    bigint cost_total
    date valid_until
    json payment_schedule
    datetime accepted_at
  }
  QUOTE_LINE {
    char id PK
    char quote_id FK
    varchar section
    varchar description
    decimal quantity
    bigint unit_price
    bigint unit_cost
    int vat_bp
  }
  INVOICE {
    char id PK
    char tenant_id FK
    char client_id FK
    char event_id FK
    varchar number UK
    varchar status
    char currency
    bigint total
    bigint paid
    date due_date
  }
  INVOICE_LINE {
    char id PK
    char invoice_id FK
    varchar description
    bigint amount
    int vat_bp
  }
  PAYMENT {
    char id PK
    char tenant_id FK
    char invoice_id FK
    char order_id FK
    varchar provider "stripe sslcommerz offline"
    varchar provider_ref UK
    varchar method
    bigint amount
    bigint fee
    varchar status
  }
  REFUND {
    char id PK
    char tenant_id FK
    char payment_id FK
    bigint amount
    varchar provider_ref
    varchar status
  }
```
`WEBHOOK_EVENT (id, provider, provider_event_id UNIQUE, tenant_id, payload, status, attempts)` stores every inbound webhook before it is processed.

### 6.4b Storefront and bookings (`sales`, FR-15, FR-5)
```mermaid
erDiagram
  OFFER ||--o{ OFFER_MEDIA : shows
  OFFER ||--o{ DEPARTURE : runs
  OFFER ||--o{ OFFER_SECTION : has
  OFFER ||--o{ BOOKING : receives
  DEPARTURE ||--o{ BOOKING : fills
  BOOKING ||--|| BOOKING_LINK : opens
  BOOKING ||--|| BOOKING_VIEW : "read model"
  OFFER {
    char id PK
    char tenant_id FK
    varchar type "tour wedding corporate concert custom"
    varchar slug
    varchar title
    json price "per person or package, minor units"
    varchar status "draft published archived"
  }
  OFFER_MEDIA {
    char id PK
    char offer_id FK
    varchar kind "photo video"
    varchar file_key
    int position
  }
  OFFER_SECTION {
    char id PK
    char offer_id FK
    varchar kind "itinerary inclusions menu agenda speakers policies custom"
    json body
    int position
  }
  DEPARTURE {
    char id PK
    char offer_id FK
    date starts_on
    int seats_total
    int seats_held
    int seats_sold
  }
  BOOKING {
    char id PK
    char tenant_id FK
    char offer_id FK
    char departure_id FK
    int people
    varchar name
    varchar phone
    varchar status "held booked paid cancelled"
    datetime hold_expires_at
  }
  BOOKING_LINK {
    char booking_id PK
    char token_hash UK
    datetime expires_at
    datetime reset_at
  }
  BOOKING_VIEW {
    char booking_id PK
    json page "event, quote, invoices, approvals, agenda, documents"
    datetime updated_at
  }
```
Seat holds use `UPDATE departure SET seats_held = seats_held + ? WHERE id = ? AND seats_total - seats_held - seats_sold >= ?`, so two customers can never take the last seat; a `sales:holds` job releases expired holds.

### 6.5 Events, vendors and costs
```mermaid
erDiagram
  EVENT ||--o{ AGENDA_ITEM : schedules
  EVENT ||--o{ TASK : tracks
  EVENT ||--o{ BUDGET_LINE : budgets
  EVENT ||--o{ VENDOR_BOOKING : books
  VENDOR ||--o{ VENDOR_BOOKING : fulfils
  VENDOR_BOOKING ||--o{ VENDOR_BILL : invoices
  BUDGET_LINE ||--o{ EXPENSE : spends
  EVENT ||--o{ DOCUMENT : stores
  EVENT {
    char id PK
    char tenant_id FK
    char client_id FK
    char quote_id FK
    varchar type
    varchar status
    varchar timezone
    date starts_on
    date ends_on
    bigint budget_total
    datetime closed_at
  }
  AGENDA_ITEM {
    char id PK
    char event_id FK
    char venue_id FK
    varchar title
    datetime starts_at
    datetime ends_at
  }
  TASK {
    char id PK
    char event_id FK
    varchar title
    char assignee_id
    int due_offset_days
    datetime due_at
    varchar status
  }
  BUDGET_LINE {
    char id PK
    char event_id FK
    varchar category
    bigint planned
  }
  VENDOR {
    char id PK
    char tenant_id FK
    varchar name
    varchar category
    blob payment_details_enc
    decimal rating
  }
  VENDOR_BOOKING {
    char id PK
    char event_id FK
    char vendor_id FK
    varchar service
    bigint amount
    varchar status
    varchar link_token_hash
  }
  VENDOR_BILL {
    char id PK
    char booking_id FK
    bigint amount
    bigint paid
    date due_date
    varchar status
  }
  EXPENSE {
    char id PK
    char tenant_id FK
    char event_id FK
    char budget_line_id FK
    bigint amount
    char currency
    decimal fx_rate
    bigint base_amount
    char paid_by_user_id
    varchar status
    varchar receipt_key
    varchar client_ref UK
  }
  DOCUMENT {
    char id PK
    char event_id FK
    varchar file_key
    boolean shared_client
    boolean shared_vendor
  }
```
`REIMBURSEMENT (id, tenant_id, user_id, amount, status)` collects approved personal-paid expenses.

### 6.6 Guests, tickets and logistics
```mermaid
erDiagram
  EVENT ||--o{ GUEST : invites
  EVENT ||--o{ TICKET_TYPE : sells
  TICKET_TYPE ||--o{ TICKET : issues
  ORDER ||--o{ TICKET : contains
  GUEST ||--o{ TICKET : holds
  TICKET ||--o{ CHECKIN : scanned
  EVENT ||--o{ ITINERARY : plans
  ITINERARY ||--o{ STOP : has
  VENUE ||--o{ STOP : at
  VEHICLE ||--o{ SHUTTLE_RUN : drives
  ITINERARY ||--o{ SHUTTLE_RUN : follows
  EVENT ||--o{ SHIFT : staffs
  SHIFT ||--o{ LOCATION_TRACK : records
  EVENT ||--o{ INCIDENT : logs
  GUEST {
    char id PK
    char event_id FK
    char contact_id FK
    varchar group_name
    varchar rsvp
    int plus_ones
  }
  TICKET_TYPE {
    char id PK
    char event_id FK
    varchar name
    bigint price
    int quantity
    int sold
    int held
  }
  ORDER {
    char id PK
    char tenant_id FK
    char event_id FK
    varchar status
    bigint total
    datetime hold_expires_at
    char promo_code_id
  }
  TICKET {
    char id PK
    char order_id FK
    char ticket_type_id FK
    char guest_id FK
    varchar status "issued checked_in void"
    varchar qr_sig
  }
  CHECKIN {
    char id PK
    char ticket_id FK
    char device_id
    char scanned_by
    datetime scanned_at
    varchar result "ok duplicate invalid"
    varchar client_ref UK
  }
  VENUE {
    char id PK
    char tenant_id FK
    varchar name
    varchar place_id
    decimal lat
    decimal lng
    datetime coords_cached_at
    text notes
  }
  ITINERARY {
    char id PK
    char event_id FK
    date day
    datetime depart_at
    json route_summary
  }
  STOP {
    char id PK
    char itinerary_id FK
    char venue_id FK
    int seq
    int dwell_min
  }
  VEHICLE {
    char id PK
    char tenant_id FK
    varchar label
    int capacity
    char driver_id
  }
  SHUTTLE_RUN {
    char id PK
    char itinerary_id FK
    char vehicle_id FK
    datetime depart_at
    varchar status
  }
  SHIFT {
    char id PK
    char event_id FK
    char user_id
    datetime starts_at
    datetime ends_at
    boolean on_duty
  }
  LOCATION_TRACK {
    char id PK
    char shift_id FK
    decimal lat
    decimal lng
    datetime at
  }
  INCIDENT {
    char id PK
    char event_id FK
    varchar severity
    varchar photo_key
    char assignee_id
  }
```

### 6.7 Marketing
`META_CONNECTION (tenant_id, page_id, ad_account_id, pixel_id, token_enc, scopes, expires_at)`, `CAMPAIGN_STAT (tenant_id, date, campaign_id, adset_id, ad_id, spend, impressions, reach, clicks, leads, utm_campaign)`, `CONVERSION_EVENT (tenant_id, event_id UNIQUE, name, source, sent_at, status, response)`.

### 6.8 Migrations
- `drizzle-kit generate` creates SQL migrations that are reviewed and committed; the API runs them at start (`drizzle-kit migrate`, guarded by a Postgres advisory lock (`pg_advisory_lock`) so only one instance migrates).
- **Expand and contract:** add columns or tables first, deploy code that writes both, backfill, switch reads, then remove the old ones in a later release.
- CI applies every migration to an empty PostgreSQL and runs `drizzle-kit check` (TEST-PLAN §11).

## 7. API design

### 7.1 Conventions
| Topic | Rule |
|---|---|
| Base | `https://api…/v1` on the gateway, JSON, UTF-8. The gateway routes by the first path part (`/v1/quotes` → `sales`); the table in §7.2 shows which service owns each group |
| Auth | `Authorization: Bearer <access JWT>` for staff and the console; customers and clients use no sign-in: public routes are `/v1/public/…`, and booking-page routes take the booking-link token (`/v1/public/bookings/{token}`) |
| IDs in URLs | ULIDs; a resource of another agency returns **404** (never 403, so its existence isn't revealed) |
| Lists | Cursor pagination `?cursor=&limit=` (max 100), returns `{ items, nextCursor }`; filters as query parameters; `?sort=-createdAt` |
| Writes | `Idempotency-Key` header required on POSTs that create money, tickets, check-ins and offline-synced records; the stored response is replayed for 24 h |
| Concurrency | `If-Match: <version>` on quotes and agendas; mismatch → 409 |
| Errors | RFC 9457 `application/problem+json` (below) |
| Rate limits | Per user, per tenant and per IP; `RateLimit-*` headers; 429 with `Retry-After` |
| Spec | Each service generates its OpenAPI from zod; the gateway serves the merged spec at `/v1/openapi.json`; Swagger UI at `/docs` in non-production |

```json
{
  "type": "https://rally.dev/problems/validation",
  "title": "Some fields need attention",
  "status": 400,
  "detail": "2 fields are invalid",
  "instance": "/v1/quotes/01J…",
  "errors": [{ "path": "lines[2].quantity", "message": "Must be more than 0" }],
  "requestId": "req_01J…"
}
```
Problem types: `validation`, `unauthenticated`, `forbidden`, `not-found`, `conflict`, `plan-limit`, `rate-limited`, `provider-error`, `demo-blocked`, `internal`.

### 7.2 Resources
| Area (service) | Main endpoints |
|---|---|
| Auth (`identity`) | `POST /auth/register`, `/auth/login`, `/auth/google`, `/auth/refresh`, `/auth/logout`, `/auth/two-step/email` (on, off, verify code), `/auth/magic/request`, `/auth/magic/verify`; `GET/DELETE /auth/sessions` |
| Tenancy (`tenancy`) | `GET/PATCH /tenant`, `/tenant/branding`, `/tenant/domains`, `/tenant/export`; `/billing/checkout`, `/billing/portal`; `/team/members`, `/team/members/:id/roles`, `/team/invites`, `/team/roles` (list, create, edit permissions, delete) |
| Platform console (`tenancy`) | `/platform/tenants`, `/platform/tenants/:id/plan`, `/suspend`, `/support-access`, `/platform/flags` |
| Forms and leads (`leads`) | `/forms`, `/forms/:id/versions`, `/forms/:id/publish`; public `GET /public/forms/:tenantSlug/:slug`, `POST /public/forms/:id/submissions`, `/public/otp/*`; `/leads`, `/leads/:id/stage`, `/leads/:id/notes`, `/leads/:id/convert`, `/leads/merge`; `/conversations`, `/conversations/:id/messages` |
| Sales (`sales`) | `/clients`, `/catalog/items`, `/catalog/packages`, `/quotes`, `/quotes/:id/versions`, `/quotes/:id/send`, `/quotes/:id/approve` |
| Storefront (`sales`) | `/offers`, `/offers/:id/media`, `/offers/:id/departures`, `/offers/:id/publish`; public `GET /public/stores/:agency`, `GET /public/offers/:slug`, `POST /public/offers/:id/bookings` |
| Booking page (`sales`) | public `GET /public/bookings/:token` (whole page from `booking_view`), `POST /public/bookings/:token/quote/accept`, `/quote/changes`, `/invoices/:id/pay`, `/invoices/:id/offline-payment`, `/approvals/:id`; staff `POST /bookings/:id/link/reset` |
| Events (`events`) | `/events`, `/events/:id/agenda`, `/events/:id/tasks`, `/events/:id/documents`, `/events/:id/guests`, `/events/:id/ticket-types`, `/events/:id/runsheet.pdf` |
| Vendors (`events`) | `/vendors`, `/events/:id/bookings`, `/bookings/:id/po`, `/bills`, `/bills/:id/payments`; vendor link `GET/POST /vendor-link/:token/*` |
| Logistics (`logistics`) | `/venues`, `/places/autocomplete`, `/places/:placeId`, `/events/:id/itineraries`, `/itineraries/:id/route`, `/itineraries/:id/optimize`, `/vehicles`, `/runs` |
| Operations (`logistics`) | `/events/:id/shifts`, `/shifts/:id/duty`, `/events/:id/pack` (offline check-in pack), `POST /checkins/batch`, `/events/:id/checkins/stats`, `/incidents`, `/events/:id/broadcast` |
| Payments (`money`) | `/providers/stripe/connect`, `/providers/sslcommerz`, `/invoices`, `/invoices/:id/send`, `/orders` (ticket checkout), `/orders/:id/checkout-session`, `/payments`, `/payments/:id/refunds`, `/promo-codes`, `/reconciliation` |
| Expenses (`money`) | `/expenses`, `/expenses/:id/approve`, `/expenses/:id/reject`, `/budgets`, `/reimbursements`, `/settle-up`, `/events/:id/pnl` |
| Marketing (`marketing`) | `/meta/connect`, `/meta/assets`, `/marketing/roi`, `/marketing/lead-ad-drafts`, `/marketing/page-posts`, `/marketing/event-kit/:eventId` |
| Comms (`comms`) | `/templates`, `/announcements`, `/notification-preferences` |
| Reports (`reports`) | `/dashboard`, `/reports/:name`, `/reports/:name/export`, `/audit-log`, `/search` |
| Files | `POST /files/upload-url` (signed PUT to R2), `GET /files/:key` (signed GET) |
| Webhooks | `POST /webhooks/stripe`, `/webhooks/stripe-connect`, `/webhooks/sslcommerz/ipn`, `GET/POST /webhooks/meta` |
| Health | Every service: `GET /health` (liveness, its schema and Redis), `GET /ready`; the gateway's `/health` also lists each service's status |

## 8. Real-time (Socket.IO)
Sockets live in the `realtime` service. It holds no data: it listens to the event bus and pushes changes to the rooms below.
- **Handshake:** the access JWT is sent in `auth.token`, verified, and the socket joins `t:{tenantId}` plus the user's own room.
- Joining event rooms is authorised per event, following the same rules as the REST API.
- **Redis adapter:** works across several API instances.

| Room | Events (server → client) | Who joins |
|---|---|---|
| `t:{tenantId}:inbox` | `lead.created`, `lead.updated`, `message.received`, `message.status` | Owner, Admin, Planners |
| `t:{tenantId}:event:{eventId}:ops` | `location.updated`, `run.updated`, `run.eta`, `incident.created` | Ops screens |
| `t:{tenantId}:event:{eventId}:checkins` | `checkin.created`, `checkin.stats` | Ops screens, scanners |
| `user:{userId}` | `notification`, `session.revoked` | Each user |

| Client → server | Payload | Rules |
|---|---|---|
| `location.update` | `{ shiftId, lat, lng, accuracy, heading, speed, at }` | Only while on duty; at most 1 every 5 s; position jumps above 200 km/h are discarded |
| `presence.ping` | `{}` | Every 30 s |

## 9. Background jobs (BullMQ)
Each service runs its own queues inside its own process (queue names are prefixed with the service, e.g. `money:reconcile`). The `outbox` relay in every service publishes to the event bus instead of a shared queue.

| Queue | Jobs | Retries and backoff | Schedule |
|---|---|---|---|
| `outbox` | Publish domain events from the outbox table | 10, exponential | Every 2 s poll plus a push trigger |
| `webhooks` | Process stored Stripe, SSLCommerz and Meta webhooks | 8, exponential up to 1 h | On receipt |
| `messages` | Send WhatsApp, email, push and SMS | 6, exponential; WhatsApp error 131047 (window closed) is not retried | On demand |
| `reminders` | Event, shuttle, invoice and task reminders | 3 | Delayed jobs; **also stored in `scheduled_job`** and re-queued on boot, because the free Redis has no persistence |
| `holds` | Release expired ticket holds | 3 | Every minute |
| `capi` | Send Conversions API events | 10, up to 7 days | On demand |
| `insights` | Sync Meta ad insights | 5 | Daily 05:00 Asia/Dhaka |
| `reconcile` | Compare provider payments with Rally | 3 | Daily 04:00 |
| `pdf` | Render quote, invoice, PO and report PDFs | 3 | On demand; concurrency 1 |
| `routes` | Precompute itinerary routes and shuttle ETAs | 3 | On change; ETA at most every 2 min per run |
| `fx` | Fetch exchange rates | 5 | Daily 06:00 |
| `retention` | Delete location history, old webhooks and closed tenants | 3 | Nightly |
| `demo` | Reset the demo agency | 1 | Nightly 03:00 |

All jobs carry `tenantId` and run with a tenant context. Job IDs are deterministic (e.g. `hold:{orderId}`) so the same job is never queued twice.

## 10. Key flows

### 10.1 WhatsApp Flow → lead → quote accepted → deposit paid → event created
```mermaid
sequenceDiagram
  autonumber
  actor C as Client
  participant WA as WhatsApp
  participant API as Rally API
  participant Q as Worker
  participant P as Planner (admin)
  participant PG as Payment provider
  C->>WA: Taps click-to-WhatsApp ad or link
  WA->>API: Webhook, inbound message with referral
  API->>API: Verify X-Hub-Signature-256, store webhook event
  API-->>WA: 200 OK
  API->>Q: Process inbound message
  Q->>WA: Send Flow message (enquiry form)
  C->>WA: Completes the Flow
  WA->>API: Webhook with nfm_reply response
  API->>Q: Process submission
  Q->>Q: Validate against form version, upsert contact by phone, create lead, assign planner
  Q-->>P: Socket lead.created and push
  P->>API: Reply in inbox (inside 24 h window)
  API->>Q: Send message
  Q->>WA: Session message
  P->>API: Build quote from packages and send
  API->>Q: Render PDF, send portal link
  Q->>WA: Template message with link
  C->>API: Opens portal, accepts quote
  API->>API: Quote accepted, create deposit invoice (outbox event)
  C->>PG: Pays deposit on hosted checkout
  PG->>API: Webhook or IPN, payment succeeded
  API->>API: Verify, record payment once, invoice partly paid
  API->>Q: payment.succeeded
  Q->>Q: Create event from template, budget from quote costs, status Confirmed
  Q-->>P: Notification event.created
  Q->>WA: Receipt and confirmation template to client
```

### 10.2 Facebook Lead Ads webhook
```mermaid
sequenceDiagram
  autonumber
  actor U as Facebook user
  participant FB as Meta
  participant API as Rally API
  participant Q as Worker
  participant D as PostgreSQL
  U->>FB: Submits Lead Ads instant form
  FB->>API: Webhook leadgen (page_id, form_id, leadgen_id)
  API->>API: Verify signature, store webhook event
  API-->>FB: 200 OK
  API->>Q: Process lead
  Q->>D: Find tenant by page_id
  Q->>FB: GET lead by leadgen_id with Page token
  FB-->>Q: field_data, ad and campaign IDs
  Q->>Q: Map fields with the agency's mapping, normalise phone
  Q->>D: Upsert contact, create submission and lead (channel fb_lead_ads)
  Q-->>API: lead.created on socket
```

### 10.3 Paid ticket checkout
```mermaid
sequenceDiagram
  autonumber
  actor G as Guest
  participant PT as Portal
  participant API as Rally API
  participant D as PostgreSQL
  participant PG as Payment provider
  participant Q as Worker
  G->>PT: Chooses 2 tickets, applies promo code
  PT->>API: POST /orders (Idempotency-Key)
  API->>D: Transaction, lock ticket type row, check sold plus held, add held, create order Pending with hold 10 min
  API->>Q: Delayed job hold expiry
  API-->>PT: Order and amount
  PT->>API: POST /orders/id/checkout-session
  API->>PG: Create hosted checkout (idempotency key = order id)
  PG-->>API: Checkout URL
  PT->>G: Redirect to checkout
  G->>PG: Pays
  PG->>API: Webhook, payment succeeded
  API->>D: Order Paid, held to sold, create payment, issue tickets with signed QR
  API->>Q: Send tickets (email, WhatsApp), CAPI Purchase
  alt Payment never completes
    Q->>D: Hold expired, release seats, order Expired
  end
```

### 10.4 Refund
```mermaid
sequenceDiagram
  autonumber
  actor F as Finance
  participant API as Rally API
  participant PG as Payment provider
  participant Q as Worker
  F->>API: POST /payments/id/refunds (amount, reason, Idempotency-Key)
  API->>API: Check role, refund terms, amount not above refundable
  API->>PG: Refund request (provider idempotency key)
  PG-->>API: Refund pending
  API->>API: Refund Pending, ledger entry
  PG->>API: Webhook refund succeeded
  API->>API: Refund Succeeded, void tickets or reduce invoice paid
  API->>Q: Notify payer, audit log
```

### 10.5 Stripe Connect and SSLCommerz onboarding
```mermaid
sequenceDiagram
  autonumber
  actor O as Agency owner
  participant AD as Admin
  participant API as Rally API
  participant S as Stripe
  participant SC as SSLCommerz
  O->>AD: Connect Stripe
  AD->>API: POST /providers/stripe/connect
  API->>S: Create Standard connected account
  API->>S: Create account link (refresh and return URLs)
  S-->>API: Onboarding URL
  AD->>O: Redirect to Stripe onboarding
  O->>S: Completes business details
  S->>API: Webhook account.updated (charges enabled)
  API->>API: Provider account Active
  O->>AD: Enter SSLCommerz store ID and password
  AD->>API: PUT /providers/sslcommerz
  API->>SC: Test session init with a small test amount
  SC-->>API: Success
  API->>API: Encrypt credentials, Provider account Active
```

### 10.6 Subscription renewal and failed payment
```mermaid
sequenceDiagram
  autonumber
  participant S as Stripe Billing
  participant API as Rally API
  participant Q as Worker
  actor O as Owner
  S->>API: invoice.paid
  API->>API: Subscription Active, period end extended
  S->>API: invoice.payment_failed
  API->>API: Subscription PastDue, grace ends in 7 days
  API->>Q: Email owner with payment link
  Q->>O: Your payment failed
  alt Owner updates card
    S->>API: invoice.paid
    API->>API: Active again
  else Grace period ends
    Q->>API: Grace expired job
    API->>API: Tenant ReadOnly, banner shown
  end
```

### 10.7 Offline check-in and sync
```mermaid
sequenceDiagram
  autonumber
  participant APP as Scanner app
  participant DB as SQLDelight
  participant API as Rally API
  participant SO as Socket rooms
  APP->>API: GET /events/id/pack (before the event)
  API-->>APP: Ticket IDs, guest names, types, event public key, pack version
  APP->>DB: Store pack
  Note over APP: Network lost
  APP->>APP: Scan QR, verify Ed25519 signature with event key
  APP->>DB: Look up ticket, check local check-ins
  APP->>DB: Insert check-in into outbox (client_ref ULID, device time)
  APP-->>APP: Show green, orange or red result
  Note over APP: Network back
  APP->>API: POST /checkins/batch (items with client_ref)
  API->>API: For each, idempotent by client_ref, first scan wins by scanned_at
  API-->>APP: Results with conflicts
  APP->>DB: Mark synced, store conflicts for review
  API->>SO: checkin.stats updated
```

### 10.8 Live location stream
```mermaid
sequenceDiagram
  autonumber
  participant DR as Driver app
  participant API as Rally API
  participant R as Redis
  participant OPS as Ops map (admin)
  participant Q as Worker
  DR->>API: PATCH /shifts/id/duty on
  DR->>API: Socket connect with token
  loop Every 10 s or 25 m moved
    DR->>API: location.update
    API->>API: Check shift on duty, rate and speed sanity
    API->>R: SET latest position with 2 min TTL
    API->>OPS: location.updated to the event ops room
  end
  API->>Q: Every 60 s store a sample in location_track
  Q->>Q: Run ETA to next stop at most every 2 min (cached route)
  Q->>OPS: run.eta, delay flag if more than 10 min late
```

### 10.9 Route calculation and caching
```mermaid
sequenceDiagram
  autonumber
  participant AD as Admin
  participant API as Rally API
  participant R as Redis
  participant G as Google Routes API
  AD->>API: PUT /itineraries/id (stops, depart time)
  API->>API: Key = hash of place IDs, order, 15 min departure bucket, mode
  API->>R: GET route key
  alt Cached
    R-->>API: Polyline, distance, duration
  else Not cached
    API->>G: computeRoutes with field mask, traffic aware, departure time
    G-->>API: Route legs
    API->>R: SET with short TTL
  end
  API->>API: Check gaps between sessions (duration plus buffer)
  API-->>AD: Route, legs and conflicts
```

### 10.10 Expense approval
```mermaid
sequenceDiagram
  autonumber
  actor S as Staff (app)
  participant API as Rally API
  participant R2 as Object storage
  participant Q as Worker
  actor F as Finance
  S->>API: POST /files/upload-url
  API-->>S: Signed PUT URL
  S->>R2: Upload compressed receipt
  S->>API: POST /expenses (client_ref, Idempotency-Key)
  API->>API: Within role limit?
  alt Within limit
    API->>API: Approved automatically
  else Above limit
    API->>Q: Notify Finance
    F->>API: Approve or reject with comment
  end
  API->>API: Update budget actuals
  API->>Q: Budget alert if 80 or 100 percent crossed
  API->>API: Personal payment adds to reimbursements
```

### 10.11 Vendor invoice
```mermaid
sequenceDiagram
  autonumber
  actor P as Planner
  participant API as Rally API
  participant Q as Worker
  actor V as Vendor
  actor F as Finance
  P->>API: Create booking, send PO
  API->>Q: Render PO PDF, send by WhatsApp or email with vendor link
  V->>API: Opens link (signed token), confirms booking
  API-->>P: booking.confirmed
  V->>API: Uploads invoice after delivery
  API->>API: Draft vendor bill linked to booking
  F->>API: Verify bill, record payment (bKash or bank)
  API->>Q: Notify vendor, update P and L
```

### 10.12 Scheduled shuttle reminder
```mermaid
sequenceDiagram
  autonumber
  participant SCH as Scheduler
  participant Q as Worker
  participant D as PostgreSQL
  participant WA as WhatsApp
  participant FCM as Push
  SCH->>Q: Delayed job at departure minus 30 min
  Q->>D: Load run, stops and assigned guests
  loop Each guest
    Q->>Q: Pick channel by consent (push, WhatsApp template, email)
    Q->>FCM: Push to app users
    Q->>WA: Template shuttle_reminder to opted-in guests
  end
  WA-->>Q: Status webhooks (delivered, read)
```

## 11. State machines

**Lead**
```mermaid
stateDiagram-v2
  [*] --> New
  New --> Contacted : first reply
  Contacted --> Qualified
  Qualified --> Quoted : quote sent
  Quoted --> Won : quote accepted
  New --> Lost
  Contacted --> Lost
  Qualified --> Lost
  Quoted --> Lost : declined or expired
  Lost --> Contacted : reopened
  Won --> [*]
```

**Quote**
```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> PendingApproval : margin below threshold
  PendingApproval --> Draft : rejected
  PendingApproval --> Sent : approved and sent
  Draft --> Sent
  Sent --> Viewed : client opens
  Viewed --> Accepted
  Viewed --> ChangesRequested
  ChangesRequested --> Superseded : new version created
  Sent --> Expired
  Viewed --> Expired
  Viewed --> Declined
  Accepted --> [*]
```

**Invoice**
```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Sent
  Sent --> PartiallyPaid
  Sent --> Paid
  Sent --> Overdue : due date passed
  Overdue --> PartiallyPaid
  Overdue --> Paid
  PartiallyPaid --> Paid
  Draft --> Void
  Sent --> Void
  Paid --> Refunded : full refund
  Paid --> PartiallyPaid : partial refund
```

**Payment**
```mermaid
stateDiagram-v2
  [*] --> Pending
  Pending --> Succeeded
  Pending --> Failed
  Pending --> Expired
  Succeeded --> PartiallyRefunded
  PartiallyRefunded --> Refunded
  Succeeded --> Refunded
  Succeeded --> Disputed
  Disputed --> Succeeded : dispute won
  Disputed --> ChargedBack : dispute lost
```

**Order and ticket**
```mermaid
stateDiagram-v2
  state Order {
    [*] --> Pending : seats held
    Pending --> Paid
    Pending --> Expired : hold timeout
    Paid --> Cancelled : refunded
  }
  state Ticket {
    [*] --> Issued
    Issued --> CheckedIn : first valid scan
    Issued --> Void : refund or cancel
    CheckedIn --> [*]
  }
```

**Expense**
```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Submitted
  Submitted --> Approved : within limit or approved
  Submitted --> Rejected
  Rejected --> Draft : edited
  Approved --> PaidByAgency
  Approved --> Reimbursable : paid personally
  Reimbursable --> Reimbursed
```

**Subscription (tenant)**
```mermaid
stateDiagram-v2
  [*] --> Trialing
  Trialing --> Active : plan paid
  Trialing --> ReadOnly : trial ended unpaid
  Active --> PastDue : payment failed
  PastDue --> Active : payment succeeded
  PastDue --> ReadOnly : grace period over
  ReadOnly --> Active : paid
  Active --> Cancelled : cancelled at period end
  Cancelled --> ReadOnly
  ReadOnly --> PendingDeletion : 30 days
  PendingDeletion --> [*] : data deleted
```

**Shuttle run**
```mermaid
stateDiagram-v2
  [*] --> Scheduled
  Scheduled --> Boarding : driver starts
  Boarding --> EnRoute : departed
  EnRoute --> AtStop : arrived
  AtStop --> EnRoute : departed
  AtStop --> Completed : last stop
  Scheduled --> Cancelled
  Completed --> [*]
```

## 12. Payments design (FR-10, FR-1.3)

### 12.1 Gateway interface
```ts
export interface PaymentGateway {
  readonly provider: "stripe" | "sslcommerz";
  createCheckout(input: {
    tenant: ProviderAccount; reference: string; amount: Money; description: string;
    customer: { name: string; email?: string; phone?: string };
    returnUrl: string; cancelUrl: string; idempotencyKey: string;
  }): Promise<{ url: string; providerRef: string }>;
  parseWebhook(req: RawRequest): Promise<VerifiedProviderEvent>; // throws if the signature or validation fails
  refund(input: { tenant: ProviderAccount; providerRef: string; amount: Money; reason: string; idempotencyKey: string }): Promise<{ providerRef: string; status: "pending" | "succeeded" }>;
  listSettled(input: { tenant: ProviderAccount; from: Date; to: Date }): Promise<ProviderTxn[]>; // for reconciliation
}
```

### 12.2 Providers
| | Stripe | SSLCommerz |
|---|---|---|
| Used for | Rally's own subscriptions (platform account); agency payments by international card (Connect) | Agency payments in Bangladesh: cards, bKash, Nagad, internet banking |
| Agency setup | Standard connected account; **direct charges** on the agency's account (`Stripe-Account` header); optional `application_fee_amount` later | Agency's own store ID and password (encrypted) |
| Checkout | Checkout Session (web), PaymentSheet (app) | Session API → `GatewayPageURL` redirect (web and app web view) |
| Confirmation | Signed webhooks (`checkout.session.completed`, `payment_intent.succeeded`, `charge.refunded`, `account.updated`, Billing events) | IPN POST, then **always** call the Order Validation API with `val_id` and check amount, currency and `tran_id` |
| Refunds | Refunds API | Refund API (`bank_tran_id`) |
| Test mode | Test keys, Stripe CLI for webhooks | Sandbox store |

### 12.3 Webhook processing
1. Receive on a raw-body route and verify: Stripe signature, Meta `X-Hub-Signature-256`, SSLCommerz IPN followed by server-side validation.
2. Insert into `webhook_event` with a unique `(provider, provider_event_id)`; a duplicate insert means the event was already received, so answer 200 and stop.
3. Answer 200 within 2 s; process in the `webhooks` queue.
4. Processors are idempotent: payment rows are unique by `provider_ref`; status changes only move forward (a `succeeded` arriving after `refunded` doesn't regress the state).

### 12.4 Ledger and reconciliation
- Every money movement is a `payment` or `refund` row with gross, fee and net amounts. Invoice and order totals are always derived from these rows.
- The nightly `reconcile` job pulls settled transactions per provider account for the previous day and compares by `provider_ref` and amount. Mismatches go to `reconciliation_issue` for Finance, with a one-click "import missing payment".

### 12.5 Security
- **PCI DSS SAQ-A:** only hosted pages and the providers' SDKs touch card data.
- Provider credentials use envelope encryption (§17.3).
- Amounts are always computed on the server; client-sent amounts are ignored.
- Return URLs carry only an opaque reference; the payment state is read from the server, never from query parameters.

## 13. Google Maps design (FR-8, FR-9)

### 13.1 APIs used
| API | Used by | For | Notes |
|---|---|---|---|
| Maps JavaScript API | Admin, portal | Event maps, route lines, live ops | Browser key restricted to Rally's domains and agency custom domains |
| Maps SDK for Android / iOS | App | Maps in the app | App keys restricted by package name and SHA-1 / bundle ID |
| Places API (New): Autocomplete, Place Details | API (proxy) | Venue search | Session tokens group autocomplete and details into one session; field masks request only what is stored |
| Geocoding API | API | Addresses typed without autocomplete | — |
| Routes API: computeRoutes, computeRouteMatrix | API | Itineraries, travel-time checks, ETAs, stop-order optimisation (`optimizeWaypointOrder`) | Traffic-aware routing and waypoint optimisation use higher-priced SKUs: used only where needed |
| Maps URLs | App, portal | "Navigate" deep links | Free, no key |

### 13.2 Keys and calls
- All Places, Geocoding and Routes calls go **through the API**, with a server key that is not exposed to clients. This allows caching, per-tenant counting and hiding the key.
- Per-tenant daily counters in Redis enforce plan quotas (e.g. Starter: venue search only).
- The Cloud Console has per-API quotas and a **budget alert**.

### 13.3 Caching (kept within Google's terms; re-checked before launch)
| Data | Stored | How long |
|---|---|---|
| Place ID | PostgreSQL | Indefinitely (allowed by the terms) |
| Coordinates from Places or Geocoding | PostgreSQL with `coords_cached_at` | Up to 30 days, then refreshed from the place ID |
| Route polylines, distances, durations | Redis | Short TTL (by departure bucket, at most a few hours); shown to users, not resold or exported |
| Map tiles | Never | — |

### 13.4 Provider abstraction
```ts
export interface MapsProvider {
  autocomplete(q: string, session: string, bias?: LatLng): Promise<PlaceSuggestion[]>;
  placeDetails(placeId: string, session: string): Promise<PlaceDetails>;
  route(input: { stops: Waypoint[]; departAt: Date; optimize?: boolean; trafficAware?: boolean }): Promise<RouteResult>;
  matrix(origins: Waypoint[], destinations: Waypoint[], departAt: Date): Promise<number[][]>; // seconds
}
```
`GoogleMapsProvider` is used in production; `FakeMapsProvider` (straight-line distance at 25 km/h, deterministic) is used in tests and the demo when no key is set.

## 14. Forms and channels design (FR-3, FR-13)

### 14.1 Form schema
Forms are stored as versioned JSON. The same schema drives the web renderer, the WhatsApp Flow generator and server-side validation (a zod schema is built from the form schema at runtime).
```json
{
  "version": 3,
  "locale": ["en", "bn"],
  "sections": [
    {
      "id": "s1",
      "title": { "en": "Your event", "bn": "আপনার অনুষ্ঠান" },
      "fields": [
        { "id": "name", "type": "short_text", "label": { "en": "Your name", "bn": "আপনার নাম" }, "required": true },
        { "id": "phone", "type": "phone", "defaultCountry": "BD", "required": true, "verify": "otp" },
        { "id": "event_type", "type": "single_choice", "options": ["wedding", "corporate", "other"] },
        { "id": "guests", "type": "guest_count", "min": 10, "max": 5000,
          "showIf": { "field": "event_type", "in": ["wedding", "corporate"] } },
        { "id": "consent_wa", "type": "consent", "purpose": "whatsapp_updates" }
      ]
    }
  ],
  "settings": { "capacity": null, "onePer": "phone", "payment": null, "closesAt": null }
}
```

### 14.2 Submission pipeline
```mermaid
flowchart LR
  web["Web form"] --> ingest
  flow["WhatsApp Flow reply"] --> ingest
  fbl["Facebook Lead Ads"] --> ingest
  csv["CSV import"] --> ingest
  ingest["Ingest<br/>validate against form version"] --> norm["Normalise<br/>phone to E.164, email lowercase"]
  norm --> dedupe["Find or create contact"]
  dedupe --> lead["Create or attach lead<br/>apply assignment rules"]
  lead --> consent["Record consent"]
  consent --> notify["Notify assignee<br/>socket and push"]
  consent --> capi["Queue CAPI Lead<br/>if Pixel connected"]
  lead --> convert["Optional auto-actions<br/>RSVP to guest, ticket to order"]
```

### 14.3 Channel interface
```ts
export interface Channel {
  readonly kind: "web" | "whatsapp" | "messenger" | "email" | "sms" | "push";
  send(msg: OutboundMessage, ctx: TenantContext): Promise<{ providerMessageId: string }>;
  canSendFreeForm(conversation: Conversation, now: Date): boolean; // the 24-hour window for WhatsApp and Messenger
  parseInbound?(req: RawRequest): Promise<InboundEvent[]>;          // verified webhooks
}
```

### 14.4 WhatsApp
| Topic | Design |
|---|---|
| Numbers | **Demo:** the platform's test number from the developer app. **Agencies:** connect their own number through **Embedded Signup**, which requires Rally to be a Meta Tech Provider (BRD R1). The tokens and phone number IDs are stored per agency in `provider_account`. |
| Inbound | `GET /webhooks/meta` answers the verify challenge; `POST` checks `X-Hub-Signature-256` (HMAC-SHA256 with the app secret). The phone number ID maps to the tenant. |
| Window | `conversation.window_expires_at` = last inbound message + 24 h. Free-form only inside it; otherwise an approved template. Utility templates sent inside the window are also free. |
| Flows | Most forms use **Flows without a data endpoint**: answers arrive in the `nfm_reply` message webhook. Forms that need live data (capacity, ticket stock) use an **endpoint Flow** with Meta's request encryption (RSA key uploaded per phone number, AES-GCM payloads). |
| Templates | `message_template` table mirrors each agency's templates and their approval status (template status webhooks). Variables are filled from typed builders. |
| Opt-out | Inbound "STOP" or "বন্ধ" sets `wa_opt_out_at`; the `messages` queue refuses template sends to opted-out contacts. |

### 14.5 Facebook
- **Lead Ads:** the app subscribes to the Page's `leadgen` field. The webhook carries `leadgen_id`, and the worker fetches the lead with the Page token (`leads_retrieval`). Field mapping is set per Lead Ads form. A backfill reads `/{form_id}/leads` for the last 90 days.
- **Messenger:** `messages` webhook, the same 24-hour rule, replies by the Send API.
- **Pages:** posts go to `/{page_id}/feed`, scheduled ones with `published=false` and `scheduled_publish_time`.

### 14.6 Spam protection and link previews
- Turnstile token checked on submit; per-IP and per-phone limits in Redis; a honeypot field; OTP for forms that need it.
- Each public form page renders Open Graph tags on the server and a generated 1200×630 image (`next/og`) with the agency logo and the form title, so WhatsApp and Facebook show a rich preview.

## 15. Meta marketing design (FR-12)
| Part | Design |
|---|---|
| Connection | Facebook Login for Business with a configuration ID; the agency picks its Page, ad account and Pixel; long-lived tokens stored encrypted; expiry is monitored and the owner warned 7 days before. |
| Pixel | Loaded on portal pages only after the visitor accepts marketing cookies; fires `PageView`, `Lead`, `CompleteRegistration`, `InitiateCheckout`, `Purchase` with an `eventID`. |
| Conversions API | The worker sends the same events with the same `event_id`, `action_source=website`, `event_source_url`, and `user_data` with SHA-256 hashed email and phone (normalised first), plus client IP, user agent, `fbc` and `fbp` when available. `test_event_code` is used in staging. Each send is stored in `conversion_event` (unique `event_id`). |
| Insights | Daily job: `/act_{id}/insights` at campaign, ad set and ad level with `time_increment=1`, fields spend, impressions, reach, clicks and actions (`lead`). Results go into `campaign_stat` and link to forms through UTM tags and Lead Ads form IDs. |
| ROI | Cost per lead = spend ÷ leads; cost per booked client = spend ÷ leads that reached Won; revenue and margin come from those clients' events. |
| Drafts | Campaigns are created with objective `OUTCOME_LEADS` and `status=PAUSED`; lead forms through `/{page_id}/leadgen_forms`. Rally never starts spending. |
| Facebook Events | Not available through the API; Rally produces a copy-and-paste kit instead (FR-12.7). |

## 16. Custom domains and branding (FR-1.6, FR-1.7)
```mermaid
sequenceDiagram
  autonumber
  actor O as Owner
  participant API as Rally API
  participant V as Vercel domains API
  participant DNS as Agency DNS
  O->>API: Add events.agency.com
  API->>V: Add domain to the portal project
  V-->>API: Required CNAME and TXT records
  API-->>O: Show DNS instructions
  O->>DNS: Create records
  loop Every 5 min for 48 h
    API->>V: Check verification
  end
  V-->>API: Verified, certificate issued
  API->>API: Domain Active, cache host to tenant
```
Branding (logo, colours, sender name) is served with each portal response and applied through CSS variables; contrast is checked when saving.

## 17. Security design

### 17.1 Authentication
| Token | Lifetime | Storage | Notes |
|---|---|---|---|
| Access JWT (EdDSA) | 15 min | Memory (web), encrypted storage (app) | Claims: user, tenant, role, plan, session |
| Refresh token | 30 days, rotated on each use | HTTP-only cookie (web), Keystore / Keychain (app) | Reuse of an old token revokes the family (as in TaskFlow) |
| Booking link token | Until 90 days after the event; reset by the agency at any time | Only its SHA-256 hash in DB | 128-bit random; opens one booking page; no sign-in or code. Pages send `noindex` and `Referrer-Policy: no-referrer`; opens are logged; 20 bad tokens a minute from one IP are blocked |
| Ticket link token | Until 30 days after the event | Hash in DB | Opens one ticket in the browser or the app |
| Context token (internal) | 60 s | Header between gateway and services | EdDSA-signed by the gateway: user, tenant, permissions, request ID; services reject anything else |
| Console session | 8 h, no "keep me signed in" | HTTP-only cookie on the console domain | Email code always required; platform roles only |
| Vendor link | Until the booking closes plus 30 days | Hash in DB | Scope: one booking |
| Two-step email code | 10 min, one use | Hash in DB | Only when the user turned two-step on; 5 wrong codes end the attempt |
| Trusted device token | 30 days | HTTP-only cookie (web), Keystore / Keychain (app); hash in DB | Skips the email code on that device; revoked with "sign out everywhere" |

### 17.2 Authorisation
`can(ctx, action, resource)` policies per module. Each route declares a permission key (such as `quotes.approve` or `refunds.create`). A member's permissions are the union of the permissions of all their roles, loaded with the membership and cached in Redis for 60 seconds; a role or membership change clears the cache, so it applies on the next request. Built-in roles are seeded per agency with the defaults of the [SRS §3.2](SRS.md#32-role-and-permission-matrix) matrix; Owners and Admins can edit them (except Owner) and add custom roles (FR-2.10). Owner-only permissions (billing, export, closure, ownership) can't be given to other roles, and an Admin can only grant permissions the Admin holds. A test checks that every route in the spec declares a permission, and that each §3.2 row holds for the default roles.

### 17.3 Secrets and encryption
- **Platform secrets** (JWT keys, provider app secrets) live in host environment variables only.
- **Per-agency secrets** (SSLCommerz passwords, Meta tokens, vendor payment details) use **envelope encryption**:
  - a data key per record, encrypted by `DATA_ENCRYPTION_KEY` (AES-256-GCM)
  - the key version is stored with the record, so keys can be rotated
- Files: private R2 bucket; signed URLs valid for 10 minutes for downloads and 5 minutes for uploads, limited by content type and size.

### 17.4 Other controls
- **Validation:** zod on every input; output schemas strip internal fields (e.g. quote cost and margin are never sent to the portal).
- **Headers:** strict CSP on the portal (Google Maps, Turnstile and Meta Pixel domains allowed explicitly), HSTS, `X-Content-Type-Options`, frame-ancestors none.
- **Rate limits:** auth, OTP, public forms, webhooks, and per-tenant API usage.
- **Audit log:** an append-only table written in the same transaction as the change.
- **Demo mode:** a guard that rejects outbound messages, payments, refunds and Meta writes with problem type `demo-blocked`.

### 17.5 Threat model (STRIDE summary)
| Threat | Example | Mitigation |
|---|---|---|
| Spoofing | Fake webhook claiming a payment | Signature checks; SSLCommerz server-side validation; amounts re-checked |
| Tampering | Changing a quote total in the portal request | Server-side totals; output schemas; `If-Match` versions |
| Repudiation | "I never accepted that quote" | Acceptance stores name, time, IP and user agent; audit log |
| Information disclosure | Agency A reads agency B's guests | Scoped data access; cross-tenant test suite; 404s |
| Denial of service | Bot floods a public form | Turnstile, rate limits, per-tenant quotas |
| Elevation of privilege | Planner approves their own expense | Policy checks; self-approval blocked; tests per matrix row |

## 18. Mobile app design (KMP)

### 18.1 Modules
```mermaid
flowchart TB
  subgraph shared["shared (Kotlin Multiplatform)"]
    ui["ui<br/>Compose Multiplatform screens"]
    domain["domain<br/>use cases, models"]
    data["data<br/>Ktor client, SQLDelight, repositories, sync"]
    platform["platform<br/>expect declarations"]
  end
  android["androidApp<br/>Activity, WorkManager, FCM,<br/>CameraX and ML Kit, maps-compose, Stripe"]
  ios["iosApp<br/>SwiftUI host, BGTaskScheduler, APNs,<br/>AVFoundation, Google Maps SDK, Stripe"]
  api["Generated OpenAPI client<br/>kotlin multiplatform"]
  ui --> domain --> data
  data --> api
  domain --> platform
  android --> shared
  ios --> shared
```

### 18.2 Platform-specific code
| Capability | Common API | Android | iOS |
|---|---|---|---|
| Map | `@Composable expect fun RallyMap(...)` | maps-compose | `GMSMapView` in `UIKitView` |
| QR scanner | `expect class QrScanner` | CameraX + ML Kit barcode | AVFoundation metadata output |
| Location | `expect class LocationTracker` | Fused Location Provider, foreground service while on duty | CLLocationManager with background location while on duty |
| Payments | `interface PaymentSheetLauncher` | Stripe PaymentSheet | Swift bridge to StripePaymentSheet, injected at start |
| Push | `expect class PushRegistrar` | FCM | APNs (through FCM for one backend path) |
| Secure storage | `expect class SecureStore` | EncryptedSharedPreferences / Keystore | Keychain |
| Signatures | libsodium KMP binding | Same | Same |
| Crashes and telemetry | `interface AppTelemetry` (§23.6) | Crashlytics (Gradle plugin uploads mapping files), Datadog KMP SDK | Crashlytics through CrashKiOS (dSYM upload), Datadog KMP SDK |

### 18.3 Offline sync
- **Local database (SQLDelight):** `event_pack`, `ticket`, `checkin_local`, `expense_local`, `outbox(id, kind, payload, client_ref, attempts, next_try_at)`.
- **Writes** go to the outbox first, and the UI updates immediately.
- **Sync** runs on connectivity change, on app start, and periodically in the background (WorkManager on Android, BGTaskScheduler on iOS). Items are sent in order with `Idempotency-Key = client_ref`.
- **Conflicts:** check-ins use first scan wins (server decides); expenses are created only by their author, so there are no conflicts; anything else uses last write wins with a server version check.
- **QR tickets** contain `R1.<ticketId>.<eventId>.<sig>` (base64url). `sig` is an Ed25519 signature over `ticketId|eventId|ticketTypeId` made with the event's private key, which stays on the server. The app verifies offline with the event's public key from the pack.

### 18.4 Testing hooks
Compose test tags with `testTagsAsResourceId` (Android) and accessibility identifiers (iOS), so Maestro flows can find elements. A debug build flag points the app at the CI stack and the fake maps provider.

## 19. Web frontends

### 19.1 Admin (Vite SPA)
- **Libraries:**
  - TanStack Router (file routes, type-safe search parameters) and TanStack Query
  - react-hook-form with the shared zod schemas
  - TanStack Table for large lists
  - `@vis.gl/react-google-maps` for maps
  - visx for custom charts
  - socket.io-client to update query caches live
- **Design:** a "field operations" look, separate from TaskFlow's ledger style. Tokens live in `packages/ui`: colours, type scale, and route-line motifs for timelines and maps.
- **Performance:** route-based code splitting; maps and charts load only on screens that use them.

### 19.2 Storefront, booking page and forms (Next.js App Router)
- **Routes:**
  - `/{agency}` storefront home and `/{agency}/o/{offer}` offer pages
  - `/{agency}/b/{token}` the booking page
  - `/{agency}/f/{form}` for forms
  - `/{agency}/v/{token}` for vendors, `/{agency}/t/{token}` for tickets
  - on a custom domain, the `{agency}` segment is implied by the host (middleware rewrites)
- **Event-type layouts:** each offer type (tour, wedding, corporate and conference, concert and show, custom) is a layout component with its own sections; the same data model drives them all. Galleries use responsive images from R2 through Cloudflare image resizing, with lazy loading and swipe on phones.
- **Booking page:** one server-rendered page from `sales`' `booking_view`; the only client JavaScript is for accept, pay and approve buttons.
- **Form pages:** server components with minimal client JavaScript (validation, Turnstile). The budget is 70 KB of compressed JavaScript and LCP ≤ 2.5 s on slow 4G (checked by Lighthouse CI).
- **Languages:** next-intl for Bangla and English; Noto Sans Bengali is self-hosted with `font-display: swap`.

### 19.3 Platform console (Vite SPA)
- Same stack as the admin, deployed to its own domain (`console.rally.app`), never linked from the admin or the storefront.
- Its own sign-in against `identity` with platform roles; the email code is always required; sessions last 8 hours.
- A dark red top bar on every screen, so the Rally team always knows they are acting on the platform.

## 20. CI/CD

### 20.1 Pipeline
```mermaid
flowchart LR
  pr["Pull request"] --> ci
  subgraph ci["ci.yml (parallel jobs)"]
    j1["Lint, format, typecheck"]
    j2["Unit tests and coverage"]
    j3["Integration tests<br/>Testcontainers PostgreSQL, Redis"]
    j4["Migrations on empty DB<br/>OpenAPI drift check"]
    j5["Build changed services and apps<br/>turbo --filter=...[origin/main]"]
    j8["Contract tests<br/>events and APIs between services"]
    j6["Feature tests<br/>Playwright on Compose stack"]
    j7["Security<br/>gitleaks, audit, CodeQL"]
  end
  pr --> mob["mobile.yml<br/>shared tests, detekt,<br/>Android build, Maestro"]
  pr --> prev["Vercel preview<br/>admin and portal"]
  ci --> gate{"Required checks green?"}
  mob --> gate
  gate -->|Yes| merge["Merge to main"]
  merge --> cd
  subgraph cd["cd.yml"]
    d1["Re-run CI on main"] --> d2["Deploy each changed service<br/>Render deploy hooks"]
    d2 --> d3["Wait for each service's /health<br/>with new version"]
    d3 --> d4["Deploy admin and portal<br/>Vercel CLI --prod"]
    d4 --> d5["Smoke tests on live"]
  end
  d5 -->|Fail| rb["Roll back<br/>previous Render deploy and Vercel alias"]
  d5 -->|Pass| done["Release notes updated"]
```

### 20.2 Workflows
| Workflow | Trigger | Jobs |
|---|---|---|
| `ci.yml` | Pull request, push to main | Lint (ESLint, Prettier), typecheck, Vitest unit with coverage gate, Testcontainers integration, migration and OpenAPI drift checks, build, Playwright feature tests (`@web @api`, not `@slow`), gitleaks, `pnpm audit --prod`, CodeQL |
| `mobile.yml` | Changes in `mobile/` or `packages/shared` | `./gradlew allTests detekt ktlintCheck`, Android `assembleDebug`, Maestro on an Android emulator (`reactivecircus/android-emulator-runner`) |
| `cd.yml` | Push to main after `ci.yml` passes | Deploy the API (Render deploy hook; auto-deploy turned off), wait for `/health` to report the new commit, Vercel CLI production deploys with the commit SHA as the release and RUM version, Sentry release with source maps, smoke suite `@smoke` against live URLs, rollback on failure |
| `release.yml` | release-please PR merged | Tag, changelog, signed Android APK (keystore from secrets) attached to the GitHub Release; Crashlytics mapping file upload (Android) and dSYM upload including the Kotlin framework (iOS) |
| `nightly.yml` | Daily 02:00 UTC | Full feature suite including `@slow`, iOS build and Maestro on macOS, k6 load (`checkin-peak`, `webhook-burst`), Lighthouse CI, ZAP baseline against a Compose stack, live uptime smoke |
| Renovate | Weekly | Dependency updates grouped by area; must pass CI |

### 20.3 ci.yml (outline)
```yaml
name: ci
on: [pull_request, push]
concurrency: { group: ci-${{ github.ref }}, cancel-in-progress: true }
jobs:
  checks:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm turbo lint typecheck test:unit --cache-dir=.turbo
      - run: pnpm --filter api test:integration      # Testcontainers PostgreSQL + Redis
      - run: pnpm --filter api db:check               # migrations on an empty DB
      - run: pnpm openapi:generate && git diff --exit-code   # spec and clients up to date
      - run: pnpm turbo build
  features:
    needs: checks
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: docker compose -f docker-compose.yml -f docker-compose.ci.yml up -d --wait
      - run: pnpm test:features --grep-invert @slow
      - uses: actions/upload-artifact@v4
        if: failure()
        with: { name: playwright-report, path: tests/e2e/report }
  security:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: gitleaks/gitleaks-action@v2
      - run: pnpm audit --prod --audit-level=high
```

### 20.4 Rules
- **Branches:** `main` is protected and needs the `checks`, `features`, `security` and `mobile` checks (when relevant). Squash merges with conventional commit titles.
- **Secrets:** GitHub Environments `production` and `ci` hold the secrets (Render deploy hook, Vercel token, Android keystore). Third-party secrets in CI are **test-mode only**; feature tests use fakes and need none.
- **Deploys:** Render and Vercel auto-deploys are off. Only `cd.yml` deploys, after CI passes, so nothing reaches production untested. This also avoids the "pushed but not deployed" problem seen with TaskFlow.
- **Rollback:** Render "rollback to previous deploy" through its API; Vercel promotes the previous deployment. Database migrations are expand-only within a release (§6.8), so a rollback never needs a down migration.
- **CI minutes:** private repos get 2,000 free minutes a month, and macOS minutes count ×10, so iOS runs only nightly and on release.

## 21. Testing strategy (summary)
The full plan is in the [test plan](TEST-PLAN.md).

| Level | Tooling | Where |
|---|---|---|
| Unit | Vitest; Kotlin `commonTest` | Every PR |
| Integration | Vitest + Testcontainers (PostgreSQL 17, Redis) | Every PR |
| Contract | OpenAPI drift and generated clients compile | Every PR |
| Feature (BDD) | Gherkin + playwright-bdd (web and API); Maestro (app) | PR (web and Android), nightly (iOS, slow) |
| Non-functional | k6, Lighthouse CI, axe, ZAP | Nightly and before release |
| Monitoring | Redaction and trace-propagation tests; alert drill (§23.10) | Every PR; drill before release |

## 22. Deployment

### 22.1 Deployment diagram
```mermaid
flowchart TB
  subgraph gh["GitHub"]
    repo["Private repo"]
    actions["GitHub Actions"]
    rel["Releases<br/>Android APK"]
  end
  subgraph vercel["Vercel (Hobby)"]
    vadmin["rally-admin<br/>static SPA on CDN"]
    vportal["rally-portal<br/>Next.js, custom domains"]
  end
  subgraph render["Render (free web service)"]
    rapi["rally-api container<br/>API + in-process worker"]
    rkv[("Render Key Value<br/>Redis, noeviction")]
  end
  aiven[("Aiven PostgreSQL 17<br/>free plan")]
  r2[("Cloudflare R2<br/>private bucket")]
  ext["Meta, Google, Stripe,<br/>SSLCommerz, Brevo, FCM"]
  subgraph mon["Monitoring"]
    dd["Datadog<br/>APM, logs, metrics, RUM"]
    sentry["Sentry<br/>errors"]
    fbc["Firebase Crashlytics<br/>app crashes"]
    bs["Better Stack<br/>uptime, status page"]
  end
  app["KMP app<br/>Android and iOS"]
  actions -->|deploy hook| rapi
  actions -->|vercel deploy| vadmin
  actions -->|vercel deploy| vportal
  actions --> rel
  repo --> actions
  vadmin --> rapi
  vportal --> rapi
  rapi --> aiven
  rapi --> rkv
  rapi --> r2
  rapi <--> ext
  rapi -->|OTLP| dd
  rapi --> sentry
  vadmin -.->|RUM, errors| dd
  vportal -.->|RUM after consent| dd
  vadmin -.-> sentry
  vportal -.-> sentry
  app --> rapi
  app -.->|crashes| fbc
  app -.->|RUM| dd
  bs -->|checks| rapi
  bs -->|checks| vportal
```

### 22.2 Environments
| Environment | What | Data |
|---|---|---|
| Local | `docker compose up` (PostgreSQL, Redis, MinIO, Mailpit, stripe-mock, WireMock) + `pnpm dev` | Seed agencies, fake maps unless a key is set |
| CI | The same Compose stack, built from the PR | Fresh per run |
| Production (demo) | Render free web service running `services/bundle`, Vercel, Aiven, R2 | Demo agency reset nightly; test-mode payments; WhatsApp test number |
| Production (paid, later) | One Render service per microservice (paid, no cold start), managed PostgreSQL with backups | Real agencies |

### 22.3 Service environment variables
Every service reads the common variables below; each service reads only the provider keys it needs (for example only `money` has Stripe and SSLCommerz keys, only `leads`, `comms` and `marketing` have Meta keys). Each service has its own `DATABASE_URL` user and schema.

| Variable | Purpose |
|---|---|
| `SERVICE_NAME` | `gateway`, `identity`, `sales`, … (also the OTel service name) |
| `SERVICE_URL_<NAME>` | Gateway only: where each service lives; empty in bundle mode |
| `CONTEXT_SIGNING_KEY`, `CONTEXT_PUBLIC_KEY` | Gateway signs, services verify context tokens |
| `BUS_STREAM_PREFIX` | `rally:` stream names on Redis |
| `DATABASE_URL` | PostgreSQL connection (TLS) |
| `REDIS_URL` | Queues, cache, sockets |
| `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY` | EdDSA access tokens |
| `DATA_ENCRYPTION_KEY`, `DATA_ENCRYPTION_KEY_VERSION` | Envelope encryption |
| `WEB_ADMIN_URL`, `PORTAL_URL`, `CORS_ORIGINS` | Links and CORS |
| `BUNDLE_SERVICES` | Bundle mode only: which services to start in one process, e.g. `all` |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | File storage (Neon on dev) |
| `GOOGLE_MAPS_SERVER_KEY` | Places, Geocoding, Routes |
| `GOOGLE_CLIENT_ID` | Google sign-in |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET`, `STRIPE_PRICE_STARTER`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_BUSINESS` | Billing and Connect |
| `SSLCOMMERZ_SANDBOX` | `true` for sandbox URLs |
| `META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `META_LOGIN_CONFIG_ID`, `META_GRAPH_VERSION` | Meta app |
| `WHATSAPP_FLOWS_PRIVATE_KEY`, `WHATSAPP_FLOWS_KEY_PASSPHRASE` | Endpoint Flows |
| `DEMO_WHATSAPP_PHONE_NUMBER_ID`, `DEMO_WHATSAPP_TOKEN`, `DEMO_WABA_ID` | Demo agency's test number |
| `DEMO_META_PIXEL_ID`, `DEMO_META_CAPI_TOKEN`, `DEMO_META_TEST_EVENT_CODE` | Demo agency's Pixel and Conversions API (test events) |
| `BREVO_API_KEY`, `MAIL_FROM` | Email |
| `FCM_SERVICE_ACCOUNT_JSON` | Push |
| `TURNSTILE_SECRET` | Bot checks |
| `TELEMETRY_BACKEND` | `datadog`, `otlp` or `none` (§23.9) |
| `DD_API_KEY`, `DD_SITE` | Datadog intake (when `TELEMETRY_BACKEND=datadog`) |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS` | Any other OTLP backend, such as Grafana Cloud or a Collector (when `otlp`) |
| `RALLY_ENV` | `local`, `dev` or `live` (docs/ENVIRONMENTS.md); start-up refuses unsafe combinations |
| `OTEL_SERVICE_NAME`, `DD_ENV` | `rally-<service>`; `DD_ENV` defaults to `RALLY_ENV`. The version comes from `RENDER_GIT_COMMIT` |
| `LOG_LEVEL`, `TRACE_SAMPLE_RATE` | `info`; `0.2` in production, `1` in the demo |
| `SENTRY_DSN`, `SENTRY_ENVIRONMENT` | Error tracking |
| `HEARTBEAT_URL_DEMO_RESET`, `HEARTBEAT_URL_RECONCILE`, `HEARTBEAT_URL_FX` | Better Stack heartbeats for nightly and daily jobs |
| `DEMO_MODE_TENANT`, `DEMO_NIGHTLY_RESET` | Demo agency |

Per-agency credentials (SSLCommerz stores, WhatsApp numbers, Meta tokens, Stripe connected account IDs) live encrypted in the database, not in environment variables. The step-by-step setup is in [setup/meta-whatsapp-facebook.md](setup/meta-whatsapp-facebook.md).

### 22.4 Monitoring settings outside the API
| Where | Settings | Notes |
|---|---|---|
| Admin (Vercel) | `VITE_DD_RUM_APPLICATION_ID`, `VITE_DD_RUM_CLIENT_TOKEN`, `VITE_DD_SITE`, `VITE_SENTRY_DSN` | RUM client tokens and DSNs are public by design; they only allow sending data |
| Portal (Vercel) | `NEXT_PUBLIC_DD_RUM_APPLICATION_ID`, `NEXT_PUBLIC_DD_RUM_CLIENT_TOKEN`, `NEXT_PUBLIC_DD_SITE`, `NEXT_PUBLIC_SENTRY_DSN` | RUM starts only after consent |
| Mobile build | `google-services.json` (Android), `GoogleService-Info.plist` (iOS), `DD_MOBILE_APPLICATION_ID`, `DD_MOBILE_CLIENT_TOKEN` | Written at build time from CI secrets; not committed |
| GitHub Actions secrets | `SENTRY_AUTH_TOKEN` | Uploads source maps and creates releases |
| Owner's machine only | `DD_APP_KEY` | Applies `ops/datadog/` dashboards and monitors; never stored in CI or Render |

The step-by-step setup is in [setup/monitoring.md](setup/monitoring.md).

## 23. Observability (NFR-14, NFR-16)

### 23.1 Tools and what each one covers
Every part of Rally is instrumented once, with **OpenTelemetry** (OTel) on the server and vendor SDKs on the clients. Datadog is the main place to look. Each tool has one job, so nothing is counted twice.

| Signal | Tool | Covers | Free tier (checked December 2026) |
|---|---|---|---|
| Traces, metrics, server logs | **Datadog** APM, Metrics and Log Management, fed by OTel over OTLP | API and in-process worker | Not free: Datadog's free plan covers infrastructure metrics only (5 hosts, 1-day retention). Use the 14-day trial or the GitHub Student Developer Pack, or switch to the fallback below |
| Web performance and user sessions | **Datadog Browser RUM and Browser Logs** | Admin; portal only after cookie consent | Paid (per 1,000 sessions); same trial or student offer |
| App performance and sessions | **Datadog Kotlin Multiplatform SDK** (RUM and logs) | Android and iOS app | Paid; same trial or student offer |
| Dashboards, monitors, SLOs | **Datadog** | Everything above | Included with the data |
| Errors (web and API) | **Sentry** Developer plan | API, admin, portal | Free: 1 user, 5,000 errors a month |
| App crashes and non-fatal errors | **Firebase Crashlytics**, with Touchlab **CrashKiOS** for Kotlin stack traces on iOS | Android and iOS app | Free |
| Uptime, heartbeats, status page | **Better Stack Uptime** (UptimeRobot as an alternative) | Public URLs and nightly jobs | Free: 10 monitors at 3-minute checks, 10 heartbeats, 1 status page |
| No-cost fallback for traces, metrics and logs | **Grafana Cloud** Free (Tempo, Mimir, Loki) over the same OTLP export | API and worker | Free: about 10,000 metric series and 50 GB each of logs and traces a month, with short retention (check current limits) |

**Why Sentry stays next to Datadog.** Sentry's free plan keeps error alerts working when Datadog is switched off (after a trial, or to save money), and its issue grouping with source maps is the quickest way to fix a front-end bug. Sentry is the record for **errors and new-issue alerts**. Datadog shows the same errors only to connect them to traces and sessions. Sentry's own tracing is turned off (`tracesSampleRate: 0`) so traces live only in Datadog.

**Why Crashlytics for the app.** Crash reporting is free and unlimited, it works on both platforms, and CrashKiOS turns Kotlin/Native crashes into readable Kotlin stack traces on iOS. Datadog's KMP SDK can also report crashes, but its crash module stays off so each crash is reported once.

### 23.2 Telemetry flow
```mermaid
flowchart LR
  subgraph clients["Clients"]
    admin["Admin SPA<br/>Datadog RUM + Sentry"]
    portal["Portal and forms<br/>RUM after consent + Sentry"]
    app["KMP app<br/>Datadog KMP SDK + Crashlytics"]
  end
  subgraph server["Render"]
    api["API + worker<br/>OTel SDK, pino"]
    stdout["stdout logs<br/>(Render log view)"]
  end
  subgraph dd["Datadog"]
    apm["APM traces"]
    logs["Log Management"]
    met["Metrics"]
    rum["RUM"]
    mon["Dashboards, monitors, SLOs"]
  end
  sentry["Sentry<br/>errors and issue alerts"]
  crash["Firebase Crashlytics<br/>app crashes"]
  uptime["Better Stack<br/>uptime, heartbeats, status page"]
  grafana["Grafana Cloud<br/>(fallback)"]
  admin -->|"traceparent header"| api
  portal -->|"traceparent header"| api
  app -->|"traceparent header"| api
  api -->|"OTLP traces, metrics, logs"| apm
  api --> logs
  api --> met
  api -.->|"TELEMETRY_BACKEND=otlp"| grafana
  api --> stdout
  admin --> rum
  portal --> rum
  app --> rum
  admin --> sentry
  portal --> sentry
  api --> sentry
  app --> crash
  uptime -->|"checks /health and pages"| api
  api -->|"heartbeat after nightly jobs"| uptime
  apm --> mon
  logs --> mon
  met --> mon
  rum --> mon
```

- **One trace from click to database.** Datadog RUM (web and app) adds W3C `traceparent` headers to API calls (`allowedTracingUrls` lists only the Rally API). The API continues the trace through Fastify, PostgreSQL, Redis and BullMQ, so a slow screen leads straight to the slow query or job.
- **Jobs keep the trace.** BullMQ's telemetry option (`bullmq-otel`) carries the trace context inside each job, so a webhook, its job and the email it sends share one trace.
- **Getting data out of Render's free plan.** The free plan can't run the Datadog Agent next to the API, so the OTel SDK sends **straight to Datadog's OTLP intake** over HTTPS (agentless). Datadog marks this intake as **Preview** and recommends an Agent or Collector for production. On paid hosting, a private OpenTelemetry Collector service sits in between, and only `OTEL_EXPORTER_OTLP_*` settings change, not code. Logs can also reach Datadog through a **Render log stream** (HTTPS endpoint and token) if the intake ever stops fitting; check that log streams are available on your Render plan first.

### 23.3 Logging standard
- **Library:** pino, JSON to stdout (Render keeps it) and to the OTel log exporter (`pino-opentelemetry-transport`). In development, `pino-pretty`.
- **Fields on every line:** `service`, `env`, `version` (commit SHA), `requestId`, `trace_id`, `span_id`, `tenantId`, `userId`, `route`, `jobId` and `queue` where they apply. `trace_id` and `span_id` let Datadog jump between a log line and its trace.
- **Levels:**

  | Level | Use for |
  |---|---|
  | `fatal` | The process can't continue (it exits and Render restarts it) |
  | `error` | A request or job failed and a person may need to act |
  | `warn` | Something was retried, rejected or degraded (bad webhook signature, rate limit hit, quota near) |
  | `info` | Business events: lead created, quote accepted, payment recorded, job finished. One line per request (method, route, status, duration) |
  | `debug` | Off in production; turned on per tenant for an hour through a super-admin switch |

- **Redaction:** a serializer **allow-list** for objects (only named fields pass), plus pino `redact` paths for headers and bodies: `authorization`, `cookie`, `password`, `token`, `*.secret`, `*.apiKey`, card and bank fields, phone numbers, emails, OTP codes, Meta and Stripe payloads. Phone numbers and emails, when needed to debug, are logged only as a salted hash (`contactHash`).
- **Never logged:** passwords, tokens, full webhook bodies, form answers, location coordinates, file contents.
- **Volume:** health checks and static files are not logged; repeated identical warnings are sampled (first 10 a minute, then a count). This keeps log volume, and the Datadog bill, small.
- **Retention:** the shortest Datadog log index retention the plan offers; Render keeps its own short history; audit events live in the database (§17.4), not in logs.

### 23.4 Traces and metrics (API and worker)
- **Automatic instrumentation:** `@opentelemetry/sdk-node` with the HTTP, Fastify, `pg`, `ioredis` and `undici` instrumentations. Socket.IO connects and room joins get manual spans.
- **Manual spans** around the slow or risky parts: webhook verify-and-store, each job, payment provider calls, Google Maps calls, PDF rendering, WhatsApp and Meta calls, check-in batch sync.
- **Span attributes:** `tenant.id`, `tenant.plan`, `user.role`, `job.queue`, `provider` (stripe, sslcommerz, meta, google). No personal data.
- **Sampling:** 100% of errors and slow requests (over 1 s); 20% of the rest in production; 100% in the demo (traffic is tiny).
- **Custom metrics.** Rally emits its own metrics through the OTel metrics API, so the dashboards don't depend on any vendor's automatic metric names and work the same in Grafana. They are exported with **delta temporality**, and histograms as **exponential histograms**, which Datadog stores as distributions (so p50, p95 and p99 work). Tags stay low-cardinality: never a tenant ID, user ID or raw URL.

  | Metric | Type | Tags | Shows |
  |---|---|---|---|
  | `rally.http.requests` | counter | `route` (template, e.g. `/v1/leads/:id`), `method`, `status_class` (`2xx`…`5xx`), `fast` (`true` when within the NFR-02 target: 300 ms reads, 600 ms writes) | Traffic, errors, latency SLO |
  | `rally.http.duration` | histogram, ms | `route`, `method` | Latency percentiles |
  | `rally.queue.depth`, `rally.queue.oldest_age_s` | gauge | `queue` | Jobs waiting and how long the oldest has waited |
  | `rally.job.completed`, `rally.job.failed`, `rally.job.dead_lettered` | counter | `queue` | Job throughput, failures, retries used up |
  | `rally.job.duration_ms` | histogram, ms | `queue` | Job speed |
  | `rally.webhook.received`, `rally.webhook.failed` | counter | `provider` | Webhook volume and processing failures |
  | `rally.webhook.processed` | counter | `provider`, `on_time` (`true` when finished within 60 s) | Webhook SLO |
  | `rally.webhook.rejected` | counter | `provider`, `reason` (`signature`, `validation`, `duplicate`) | Bad or repeated webhooks |
  | `rally.webhook.lag_s` | histogram, s | `provider` | Time from the provider's event to Rally finishing it |
  | `rally.payments.recorded` | counter | `provider` | Payments written to the ledger |
  | `rally.payments.reconcile_mismatch` | gauge | `provider` | Mismatches found by the last reconciliation run |
  | `rally.maps.calls` | counter | `api`, `plan` | Google Maps calls |
  | `rally.maps.quota_used_pct` | gauge | `api` | Use of Rally's own Maps quota (§13.2) |
  | `rally.meta.calls`, `rally.meta.errors` | counter | `api`; `code` for errors | Meta API traffic and error codes |
  | `rally.meta.app_usage_pct` | gauge | — | Highest value from Meta's `X-App-Usage` and `X-Business-Use-Case-Usage` headers |
  | `rally.meta.token_days_left` | gauge | — | Days until the soonest Meta token expiry |
  | `rally.whatsapp.messages` | counter | `kind` (`template`, `session`, `flow`), `direction` | WhatsApp traffic |
  | `rally.checkin.scans` | counter | `mode` (`online`, `offline`) | Check-ins |
  | `rally.checkin.synced` | counter | `result` (`ok`, `conflict`, `error`) | Offline scans synced (check-in SLO) |
  | `rally.checkin.sync_conflicts` | counter | — | Duplicate scans found during sync |
  | `rally.duty.active` | gauge | — | Staff on duty right now |
  | `rally.location.updates` | counter | — | Location points received |
  | `rally.socket.connections` | gauge | — | Live Socket.IO connections |
  | `rally.shuttle.delayed` | counter | — | Shuttle runs more than 10 minutes late |

### 23.5 Web monitoring (admin and portal)
- **Datadog Browser RUM and Logs** (`@datadog/browser-rum`, `@datadog/browser-logs`): page views, Core Web Vitals, long tasks, resource timing, API errors, and a link from each API call to its trace. Users are identified only by their ULID and role.
- **Admin:** RUM on for signed-in agency users. Session Replay records at a low rate with `defaultPrivacyLevel: "mask-user-input"`, so typed values never leave the browser.
- **Portal and forms:** RUM starts **only after the visitor accepts analytics cookies** (the same consent as the Pixel, §15). Session Replay is off. Form pages load the RUM script after the page is interactive, so it doesn't count against the 70 KB budget (§19.2).
- **Sentry** (`@sentry/react` for the admin, `@sentry/nextjs` for the portal): uncaught errors and rejected promises, with source maps uploaded by CI and the release set to the commit SHA. Personal data scrubbing is on.
- **Ad blockers** often block RUM. If that hides too much data, RUM is sent through a small proxy route on the portal (`/api/rum`), which Datadog supports.

### 23.6 Mobile monitoring (KMP app)
- **Common interface:** `interface AppTelemetry { log(); breadcrumb(); setUser(id, role); recordNonFatal(e) }` in `shared/platform`, backed by Crashlytics and Datadog on each platform.
- **Crashlytics on Android:** the Firebase Android SDK and the Crashlytics Gradle plugin. Release builds upload R8 mapping files automatically, so stack traces are readable.
- **Crashlytics on iOS:**
  - the Firebase iOS SDK through Swift Package Manager in `iosApp`
  - **CrashKiOS** (`co.touchlab.crashkios:crashlytics`) in the shared module
  - at start-up, Crashlytics is initialised first, then `setCrashlyticsUnhandledExceptionHook()` is called, so Kotlin exceptions are caught with their Kotlin stack
  - the **dSYM of the Kotlin framework** is uploaded together with the app's dSYMs (CI step `upload-symbols`), or Kotlin frames show as raw addresses
  - a crash inside Kotlin appears twice in Crashlytics: a non-fatal with the Kotlin stack, then the fatal crash. This is expected; the Kotlin one is the useful report
- **Logging in the app:** Kermit, with a Crashlytics log writer (breadcrumbs attached to the next crash) and a Datadog log writer for `warn` and above.
- **Datadog KMP SDK:** RUM views for each screen, resource tracking for Ktor calls (with trace headers to the Rally API only), app start time, ANRs on Android, and app hangs on iOS over 2 seconds. Its crash reporting is turned off (Crashlytics owns crashes). It needs Kotlin 2.0.20 or later for iOS.
- **Offline:** both SDKs store events on the device and send them when the network returns, which suits event-day use.
- **Privacy:** user ID is the ULID only; no names, phones or locations in breadcrumbs or attributes. The privacy policy names Crashlytics and Datadog as processors.

### 23.7 Health, uptime and heartbeats
- **Health:** `/health` (process, DB and Redis status, version) and `/ready` (migrations done, queues connected).
- **Uptime (Better Stack free):**
  - API `/health` every 3 minutes, which also keeps the free Render instance awake in the daytime
  - admin login page and one public form page (keyword check for the form title)
  - a public **status page** (`status.<domain>`), linked from the admin footer and the README
- **Heartbeats:** the nightly demo reset, the daily reconciliation and the daily FX job call a Better Stack heartbeat URL when they finish. A missing heartbeat raises an alert, which catches jobs that silently stopped.
- **README badge** from the uptime monitor.

### 23.8 Dashboards, SLOs and alerts
Dashboards, monitors and SLOs are kept as JSON in [`ops/datadog/`](../ops/datadog/README.md), so they are reviewed like code. `node ops/datadog/apply.mjs` validates them and creates or updates them through the Datadog API (with `DD_API_KEY`, `DD_APP_KEY` and `DD_SITE`; `--check` validates without keys, `--dry-run` shows the changes). Edits in the Datadog UI are overwritten by the next apply.

**Dashboards** (all have an `env` switch for `demo` and `production`):

| File | Dashboard | What it shows |
|---|---|---|
| `dashboards/api-overview.json` | Rally · API overview | Requests per second, 5xx and 4xx rate, share of requests within the latency target, p50/p95/p99 latency, slowest routes, routes with most errors, recent error logs |
| `dashboards/queues-jobs.json` | Rally · Queues and jobs | Dead-lettered jobs, oldest waiting job, jobs waiting by queue, completed and failed jobs, failure rate and p95 duration by queue |
| `dashboards/webhooks-payments.json` | Rally · Webhooks and payments | Webhooks on time and failure rate, received by provider, processing lag p95, rejected by reason, payments recorded, reconciliation mismatches, payment alerts |
| `dashboards/integrations-quotas.json` | Rally · Meta and Google Maps quotas | Maps quota used and calls by API and plan; Meta token expiry, rate-limit usage, calls, errors by code, WhatsApp messages by kind |
| `dashboards/event-day.json` | Rally · Event day | Check-ins per minute (online and offline), sync results and conflicts, staff on duty, location updates, socket connections, delayed shuttles |
| `dashboards/web-rum.json` | Rally · Web experience | LCP, INP and CLS at p75, LCP on form pages, slowest pages, sessions, browser errors; switch between `rally-portal` and `rally-admin` |
| `dashboards/mobile.json` | Rally · Mobile app | Sessions by platform, most viewed and slowest screens, non-fatal errors, ANRs and app hangs, API call duration; crash-free users are in Crashlytics |
| `dashboards/slo-summary.json` | Rally · SLO summary | The five SLOs with their error budgets, and the state of every Rally monitor |

**SLOs** (paid production; the demo is tracked but best effort):

| SLO | Target (30 and 7 days) | File | Measured by |
|---|---|---|---|
| API availability | 99.5% of requests are not 5xx | `slos/api-availability.json` | `rally.http.requests` |
| API latency | 99% of requests within the NFR-02 target | `slos/api-latency.json` | `rally.http.requests{fast:true}` |
| Webhooks on time | 99% finished within 60 s of receipt | `slos/webhook-on-time.json` | `rally.webhook.processed{on_time:true}` |
| Queue health | Oldest waiting job under 5 minutes in 99% of 5-minute slices | `slos/queue-health.json` (time-slice SLO) | `rally.queue.oldest_age_s` |
| Offline check-in sync | 99.9% of offline scans synced without error | `slos/checkin-sync.json` | `rally.checkin.synced` |
| App stability | Crash-free users ≥ 99.5% (NFR-16) | — | Crashlytics (not a Datadog SLO) |
| Web experience | LCP ≤ 2.5 s at p75 on form pages | — | Web experience dashboard and Lighthouse CI |

**Alerts** (email to the owner through `--notify`; a Slack or Discord handle can be added). Datadog monitors are in `ops/datadog/monitors/`:

| Monitor file | Fires when |
|---|---|
| `api-error-rate.json` | More than 5% of API requests are 5xx over 10 minutes (warning at 2%) |
| `api-latency-p95.json` | API p95 latency above 600 ms over 15 minutes (warning at 400 ms) |
| `queue-oldest-age.json` | A queue's oldest job has waited more than 5 minutes (per queue) |
| `dead-letter-jobs.json` | Any job is dead-lettered |
| `webhook-failure-rate.json` | More than 5% of webhooks fail to process over 15 minutes |
| `webhook-lag.json` | Webhook processing p95 above 60 s |
| `webhook-rejected.json` | More than 10 webhooks from one provider rejected in 15 minutes (bad signature or validation; duplicates don't count), which usually means a rotated secret |
| `reconcile-mismatch.json` | The daily reconciliation finds a mismatch (per provider) |
| `meta-token-expiry.json` | A Meta token expires within 7 days (warning at 14) |
| `meta-rate-limit.json` | Meta API usage above 80% of the rate limit |
| `maps-quota.json` | Google Maps usage above 80% of the quota (per API) |
| `slo-api-availability-fast-burn.json`, `slo-api-availability-slow-burn.json`, `slo-webhook-on-time-fast-burn.json` | An SLO burns its 30-day error budget 14.4× too fast over 1 hour (fast burn, 2% of the budget in an hour) or 6× too fast over 6 hours (slow burn) |

Outside Datadog:
- a new Sentry issue, or a resolved one coming back
- a Crashlytics regression, a new fatal crash type, or a velocity alert
- a missing Better Stack heartbeat, or an uptime check failing twice in a row

### 23.9 Switching backends and cost
- `TELEMETRY_BACKEND` picks where the API sends OTLP data:
  - `datadog` builds the intake URLs from `DD_SITE` and sends `DD_API_KEY`
  - `otlp` uses the standard `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS` (Grafana Cloud, or a Collector on paid hosting)
  - `none` turns export off (local and CI default; logs still go to stdout)
- The web and app RUM SDKs start only when their client token is set, so leaving a variable empty switches that part off.
- **Cost honesty:** Datadog is the one paid piece. For the portfolio demo, run Datadog during a trial or on the GitHub Student Developer Pack (free while a student, about 10 hosts, US5 site), record screenshots and the dashboards, then switch to `otlp` with Grafana Cloud Free or to `none`. Sentry, Crashlytics, Better Stack and Grafana Cloud stay free at demo traffic.
- **Keeping a Datadog bill small:** low-cardinality metric tags, sampled traces, excluded health-check logs, short log retention, low Session Replay rate.

### 23.10 Testing the monitoring
- A unit test sends every log helper a payload full of secrets and personal data and checks none survive redaction (TEST-PLAN §9.6).
- An integration test checks that one API request, its BullMQ job and the job's outgoing HTTP call share a `trace_id`, using an in-memory span exporter.
- A test checks that portal RUM doesn't start before consent.
- Before each release, an **alert drill** on the demo: send 20 webhooks with a bad signature (fires `webhook-rejected`), skip a heartbeat, and throw a test crash from the app's debug menu; each alert must arrive within 10 minutes.

## 24. Cost estimate (monthly)
| Item | Demo (portfolio) | Small production (about 20 agencies) |
|---|---|---|
| Render | $0 (one free web service in bundle mode, cold starts) | About $85–100: 12 small instances at about $7 each |
| Redis | $0 (Render Key Value free) | About $10 (persistent) |
| PostgreSQL | $0 (Aiven free plan) | About $20–50 (managed, backups) |
| Vercel | $0 (Hobby, non-commercial) | $20 (Pro, needed for commercial use) |
| Cloudflare R2 | $0 (10 GB free) | About $1–5 |
| Google Maps | $0 within free monthly caps | Grows with routing usage; capped by quotas |
| WhatsApp | $0 (test number; replies within 24 h are free) | Template messages are billed per message by Meta, passed through to agencies |
| Stripe / SSLCommerz | Test mode | Transaction fees paid by the agency (direct charges) |
| Email (Brevo) | $0 (300 a day) | About $10–25 |
| Datadog (APM, logs, RUM) | $0 on a trial or the student offer; otherwise switched to Grafana Cloud Free or off | About $50–150, driven by hosts, log GB and RUM sessions |
| Sentry, Crashlytics, Better Stack | $0 (free plans) | $0–50 |
| **Total** | **$0** | **About $220–430** (microservices add about $80 of hosting over a single service) |

Prices are approximate (December 2026) and must be checked before launch.

## 25. Technical risks
| Risk | Impact | Mitigation |
|---|---|---|
| Free Redis loses data on restart | Delayed jobs lost | Scheduled work also stored in PostgreSQL and re-queued at boot; idempotent jobs |
| One free Render instance runs every service (bundle mode) | Slow pages during heavy jobs | Low job concurrency; PDFs one at a time; separate services on paid hosting |
| Microservices drift apart (event or API changes break another service) | Broken flows in production | Versioned contracts in `packages/contracts`, contract tests in CI, additive-only event changes, consumers ignore unknown fields |
| Events lost or handled twice | Wrong money or seat counts | Outbox in the same transaction; idempotent consumers with `processed_event`; daily reconciliation in `money` |
| A slow service slows others | Timeouts across the app | 2 s timeouts, circuit breakers, read models instead of chains of calls |
| Chromium memory for PDFs | Out-of-memory crashes | Concurrency 1, page reuse, timeouts; fallback to a later retry |
| KMP iOS interop with Swift-only SDKs | Delays | Thin Swift bridges behind Kotlin interfaces; build iOS early in the mobile phase |
| Webhooks arriving out of order | Wrong states | Forward-only state machines; provider timestamps; reconciliation |
| Meta API changes | Broken integrations | Graph version pinned by an environment variable; nightly contract tests against WireMock fixtures recorded from real responses |
| Google Maps cost spikes | Bills | Server-side caching, quotas, per-tenant limits, budget alerts |
| Cross-tenant bugs | Serious data leak | Scoped repositories, lint rules, spec-driven isolation tests |
| Datadog costs grow (log volume, custom metric tags, RUM sessions) | Surprise bill | Low-cardinality tags, sampling, excluded health-check logs, usage monitors in Datadog, `TELEMETRY_BACKEND` switch (§23.9) |
| Datadog's agentless OTLP intake is in Preview | Telemetry stops or changes | OTel export is vendor-neutral: switch to a Collector, a Render log stream or Grafana Cloud by configuration |
| Personal data leaks into logs or telemetry | Privacy breach | Allow-list serializers, redaction tests, masked Session Replay, RUM only after consent on the portal |
