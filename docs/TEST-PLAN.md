# Rally: Test Plan and Feature Testing

| | |
|---|---|
| Product | Rally, SaaS for event management companies |
| Document | Test plan |
| Version | 0.1 (draft for review) |
| Date | 12 December 2026 |
| Related | [Brief plan](PLAN.md) · [BRD](BRD.md) · [SRS](SRS.md) · [TDD](TDD.md) |

---

## 1. Purpose and scope
This plan explains how Rally is tested, from single functions up to full journeys across the web, the API, WhatsApp and the mobile app. Its core idea:

> **Every acceptance criterion in the SRS is a runnable feature test**, tagged with its requirement ID, so the coverage matrix shows which tests prove which requirement.

**In scope:** the gateway and every service, the web admin, the platform console, the storefront, booking page and forms, the mobile app (Android and iOS), and the integrations with fakes (and real sandboxes for manual checks).

**Out of scope:** testing Meta, Google, Stripe or SSLCommerz themselves.

## 2. Strategy

### 2.1 Testing pyramid
```mermaid
flowchart TB
  e2e["Feature tests (BDD)<br/>Playwright and Maestro<br/>about 150 scenarios"]
  contract["Contract tests<br/>OpenAPI drift, fake fixtures vs real responses"]
  integ["Integration tests<br/>API with real PostgreSQL and Redis (Testcontainers)<br/>about 400 tests"]
  unit["Unit tests<br/>domain logic, money maths, state machines<br/>about 1,200 tests"]
  e2e --- contract --- integ --- unit
```

The base is fast and broad. Each layer up covers fewer, more valuable paths. Money maths, state machines and permission rules are proven at the unit level. The feature tests prove that the pieces work together the way users experience them.

### 2.2 Test levels
| Level | What it proves | Tools | Owner | Runs |
|---|---|---|---|---|
| Unit | Pure logic: totals, VAT, splits, settle-up, state transitions, form-schema validation, phone normalisation, policies | Vitest; Kotlin `commonTest`; fast-check for property tests | Developer | Every PR (under 2 min) |
| Integration | Routes, database, queues and adapters work together; tenant scoping; webhooks idempotent | Vitest, Fastify `inject`, Testcontainers (PostgreSQL 17, Redis 7), fakes | Developer | Every PR (under 6 min) |
| Contract | API spec and generated clients up to date; fakes still match real provider responses | openapi diff; recorded fixtures checked nightly | Developer | PR and nightly |
| Feature (web and API) | User journeys from the SRS acceptance criteria | Gherkin + playwright-bdd; API steps through HTTP | Developer / QA | PR (fast set), nightly (all) |
| Feature (mobile) | App journeys, including offline | Maestro flows on an Android emulator and the iOS Simulator | Developer / QA | PR (Android), nightly (iOS) |
| Non-functional | Performance, accessibility, security, page weight | k6, Lighthouse CI, axe-core, OWASP ZAP | Developer | Nightly and before release |
| Exploratory and sandbox | Real WhatsApp, Meta test tools, Stripe CLI, SSLCommerz sandbox, real phones | Manual checklist (§15) | QA | Before each release |

### 2.3 Testing microservices
- **Each service alone:** unit and integration tests run per service with Testcontainers (its own schema, Redis); turbo runs only the services a pull request changes.
- **Contracts between services:** every event and internal API has a zod schema in `packages/contracts`. Consumer tests record what each consumer reads; provider tests check the producer still matches. A breaking change fails CI.
- **Together:** feature tests run against the Compose stack with each service in its own container (profile `services`), and once a night in bundle mode too.
- **Failure:** a nightly chaos smoke stops one service at a time and checks the others' smoke tests still pass (NFR-17).

## 3. Test environments
```mermaid
flowchart LR
  subgraph stack["docker compose (local and CI)"]
    api["API and worker"]
    admin["Admin (built)"]
    portal["Portal (built)"]
    pg[("PostgreSQL 17")]
    redis[("Redis 7")]
    minio[("MinIO<br/>S3 compatible")]
    mail["Mailpit"]
    smock["stripe-mock"]
    wm["WireMock<br/>Meta, SSLCommerz, FCM"]
  end
  pw["Playwright runner"] --> admin
  pw --> portal
  pw --> api
  pw --> hooks["Webhook signer<br/>Stripe, Meta, SSLCommerz"]
  hooks --> api
  maestro["Maestro on emulator"] --> api
  api --> pg
  api --> redis
  api --> minio
  api --> mail
  api --> smock
  api --> wm
```

| Environment | Purpose | Notes |
|---|---|---|
| Local | Developer runs any suite | `pnpm test:features --grep @FR-3.4` runs one requirement |
| CI (ephemeral) | Every PR | Fresh stack per run; fixed clock (`TEST_NOW`); `FakeMapsProvider` |
| Nightly | Full and slow suites, iOS, load, ZAP | Same stack, larger seed data |
| Production smoke | After every deploy | `@smoke` scenarios against live URLs using the demo agency; read-only plus a reversible write |

## 4. Test data
- **Factories** (`tests/factories`) build valid records with sensible defaults: `aTenant()`, `aQuote({ lines: 3 })`, `aPaidOrder()`.
- **Two seeded agencies** in every integration and feature run:
  - **Alpha Events** (BDT, Pro): the main actor
  - **Beta Weddings** (USD, Starter): used to prove isolation and plan limits
- **Fixed clock:** tests set `TEST_NOW=2027-03-10T09:00:00+06:00`, so expiry, reminders and holds are deterministic.
- **Deterministic IDs:** ULIDs are generated from a seeded factory in tests.
- **Personal data:** fake names and Bangladeshi numbers in the reserved test range; never real data.

## 5. Fakes for outside services
| Service | Fake | How it works |
|---|---|---|
| Stripe | `stripe/stripe-mock` container + **webhook signer** | API calls hit stripe-mock; tests then post signed webhook events built from fixtures (`checkout.session.completed`, `charge.refunded`, `invoice.payment_failed`, `account.updated`) using the test webhook secret |
| SSLCommerz | WireMock mappings | Session init returns a fake `GatewayPageURL` served by WireMock; tests post an IPN and WireMock answers the validation call (valid, amount mismatch, invalid) |
| WhatsApp Cloud API | WireMock + **Meta webhook signer** | `POST /{phone}/messages` returns message IDs; tests post signed inbound messages, `nfm_reply` Flow answers and status updates with `X-Hub-Signature-256` |
| Facebook Lead Ads, Pages, Marketing API, Conversions API | WireMock | `GET /{leadgen_id}`, `/act_x/insights`, `POST /{pixel}/events` and `/{page}/feed` return recorded fixtures; requests are asserted (hashed fields, `event_id`, `status=PAUSED`) |
| Google Maps | `FakeMapsProvider` (server) and a fake map component (web, app) | Deterministic routes (straight-line distance at 25 km/h); autocomplete from a fixture list of Dhaka venues |
| Email | Mailpit | Tests read emails through Mailpit's API (links, codes) |
| Push | WireMock (FCM HTTP v1) | Messages asserted by device token |
| Exchange rates | WireMock | Fixed rates |
| Turnstile | Test site key that always passes, and one that always fails | Cloudflare provides these test keys |

**Keeping fakes honest:** the nightly job replays a small set of read-only calls against the real sandboxes (Stripe test mode, SSLCommerz sandbox, the Meta test number) and compares response *shapes* with the fixtures. A drift opens an issue.

## 6. Feature tests

### 6.1 Conventions
- One `.feature` file per capability, under `tests/features/<module>/`.
- **Tags:**
  - `@FR-x.y` (one or more): links to the SRS; required on every scenario
  - `@web`, `@api`, `@mobile`: the surface
  - `@smoke`: runs after deploy
  - `@slow`: nightly only
  - `@quarantine`: flaky, skipped and tracked (§11.2)
- Scenarios use **business language** from the SRS, not CSS selectors. Steps live in `tests/e2e/steps/` and use page objects.
- **Viewports:** desktop Chromium for the admin; **"WhatsApp in-app"** (390×844, mobile Chrome user agent with `WhatsApp/2` and `FBAN` variants, slow 4G throttling) for forms and the portal; WebKit for iOS Safari behaviour.
- A step `Given I am signed in as a Planner of "Alpha Events"` creates a session through the API, which is fast. Only the auth features sign in through the UI.

### 6.2 Folder layout
```text
tests/
├── features/
│   ├── tenancy/      signup-trial.feature, plans-limits.feature, billing.feature, branding.feature,
│   │                 custom-domain.feature, super-admin.feature, export-closure.feature, isolation.feature
│   ├── auth/         sign-in.feature, google.feature, invites.feature, roles.feature, assignment.feature,
│   │                 two-step-email.feature, role-editor.feature, multiple-roles.feature,
│   │                 sessions.feature, booking-link.feature, lockout.feature
│   ├── leads/        form-builder.feature, form-settings.feature, form-versions.feature, share-link.feature,
│   │                 spam.feature, whatsapp-flow.feature, whatsapp-inbox.feature,
│   │                 lead-ads.feature, messenger.feature, inbox.feature, pipeline.feature,
│   │                 lead-detail.feature, duplicates.feature, assignment-rules.feature,
│   │                 convert.feature, bulk-import-export.feature, response-time.feature
│   ├── sales/        clients.feature, catalogue.feature, quote-builder.feature, quote-approval.feature,
│   │                 quote-send.feature, quote-accept.feature, quote-expiry.feature
│   ├── booking/      booking-page.feature, accept-quote.feature, pay-invoice.feature, approvals.feature,
│   │                 link-reset.feature, whatsapp-buttons.feature
│   ├── storefront/   storefront-home.feature, tour-offer.feature, wedding-offer.feature, conference-offer.feature,
│   │                 gallery.feature, book-offer.feature, seat-holds.feature, share-preview.feature
│   ├── console/      console-sign-in.feature, overview.feature, agency-detail.feature, plans.feature,
│   │                 billing-ops.feature, flags-announcements.feature, service-status.feature
│   ├── events/       events.feature, templates.feature, agenda.feature, tasks.feature, documents.feature,
│   │                 guests-rsvp.feature, ticket-types.feature, runsheet.feature
│   ├── vendors/      directory.feature, bookings.feature, purchase-orders.feature, vendor-link.feature,
│   │                 payables.feature, ratings.feature
│   ├── logistics/    venues.feature, event-map.feature, itineraries.feature, travel-conflicts.feature,
│   │                 optimise-stops.feature, shuttles.feature, navigate.feature, directions.feature
│   ├── operations/   duty-location.feature, live-ops.feature, shuttle-runs.feature, checkin.feature,
│   │                 checkin-offline.feature, checkin-dashboard.feature, incidents.feature, broadcast.feature
│   ├── payments/     providers.feature, invoices.feature, pay-online.feature, offline-payments.feature,
│   │                 ticket-checkout.feature, promo-codes.feature, refunds.feature, ledger.feature,
│   │                 reconciliation.feature, overdue-reminders.feature
│   ├── expenses/     expenses.feature, approvals.feature, budgets.feature, settle-up.feature,
│   │                 split-rebill.feature, pnl.feature, multi-currency.feature
│   ├── marketing/    meta-connect.feature, pixel-capi.feature, insights.feature, roi.feature,
│   │                 lead-ad-drafts.feature, page-posts.feature, event-kit.feature
│   ├── comms/        channels.feature, templates.feature, announcements.feature, reminders.feature,
│   │                 consent.feature, preferences.feature
│   ├── reports/      dashboard.feature, reports.feature, exports.feature, audit-log.feature,
│   │                 demo-mode.feature, search.feature
│   └── journeys/     lead-to-booked-event.feature, event-day.feature, close-event.feature
├── e2e/              steps/, pages/, fixtures/, playwright.config.ts
├── fakes/            wiremock/, signers/, maps/
└── load/             checkin-peak.js, webhook-burst.js, form-submit.js
mobile/maestro/       checkin-online.yaml, checkin-offline.yaml, expense-offline.yaml,
                      driver-run.yaml, attendee-ticket.yaml, duty-consent.yaml
```

## 7. Feature catalogue
| Module | Feature files | Requirements covered | Surfaces |
|---|---|---|---|
| 1 Tenancy | `tenancy/*.feature` | FR-1.1 – FR-1.9, NFR-01 | web, api |
| 2 Auth and team | `auth/*.feature` | FR-2.1 – FR-2.9 | web, api, mobile |
| 3 Forms, leads, inbox | `leads/*.feature` | FR-3.1 – FR-3.18 | web, api |
| 4 Clients and quotes | `sales/*.feature` | FR-4.1 – FR-4.8 | web, api |
| 5 Booking page | `booking/*.feature` | FR-5.1 – FR-5.8 | web (WhatsApp in-app viewport) |
| 15 Storefront | `storefront/*.feature` | FR-15.1 – FR-15.9 | web (WhatsApp in-app viewport and desktop) |
| 1 Platform console | `console/*.feature` | FR-1.8, FR-1.10 – FR-1.14 | web (desktop) |
| 6 Events and planning | `events/*.feature`, `attendee-ticket.yaml` | FR-6.1 – FR-6.9 | web, api, mobile |
| 7 Vendors | `vendors/*.feature` | FR-7.1 – FR-7.6 | web, api |
| 8 Venues, maps, routing | `logistics/*.feature`, `driver-run.yaml` | FR-8.1 – FR-8.8 | web, api, mobile |
| 9 Event-day operations | `operations/*.feature`, `checkin-*.yaml`, `duty-consent.yaml` | FR-9.1 – FR-9.8 | web, api, mobile |
| 10 Payments | `payments/*.feature` | FR-10.1 – FR-10.10 | web, api |
| 11 Expenses and profit | `expenses/*.feature`, `expense-offline.yaml` | FR-11.1 – FR-11.8 | web, api, mobile |
| 12 Marketing on Meta | `marketing/*.feature` | FR-12.1 – FR-12.7 | web, api |
| 13 Communications | `comms/*.feature` | FR-13.1 – FR-13.6 | api |
| 14 Reports, audit, demo | `reports/*.feature` | FR-14.1 – FR-14.6 | web, api |
| Journeys | `journeys/*.feature` | AT-01 – AT-14 (SRS §10) | web, api |

A script (`pnpm test:coverage-matrix`) reads every `@FR-x.y` tag and fails CI if a **Must** requirement in the SRS has no scenario. It writes `docs/generated/coverage-matrix.md` as a build artifact.

## 8. Example feature files

### 8.1 Share link inside WhatsApp (FR-3.4, FR-3.5, FR-3.6, FR-3.11)
```gherkin
@web @FR-3.4 @FR-3.11
Feature: Enquiry form opened from a WhatsApp link
  Guests open an agency's form inside WhatsApp's in-app browser on a phone,
  fill it without signing in, and the agency sees the lead immediately.

  Background:
    Given "Alpha Events" has published the "Wedding enquiry" form
    And a Planner of "Alpha Events" has the inbox open

  @smoke
  Scenario: Guest submits the form from the WhatsApp browser
    Given I use the "WhatsApp in-app" browser on slow 4G
    When I open the form link with "?name=Ayesha&utm_source=whatsapp"
    Then the page should be usable within 2.5 seconds
    And the "Your name" field should contain "Ayesha"
    When I fill "Phone" with "01712-345678"
    And I choose "Wedding" for "Event type"
    And I enter 300 for "Guests"
    And I submit the form
    Then I should see "Thank you! We'll reply on WhatsApp shortly."
    And within 3 seconds the Planner's inbox should show a new lead "Ayesha"
    And the lead should have phone "+8801712345678" and source "whatsapp"

  Scenario: Link preview shows the agency brand
    When WhatsApp fetches the form link preview
    Then the preview title should be "Wedding enquiry · Alpha Events"
    And the preview image should be 1200 by 630 pixels

  @FR-3.5
  Scenario: Phone verification blocks a wrong code
    Given the form requires phone verification
    When I request a code for "01712-345678"
    And I enter a wrong code 5 times
    Then I should see "Too many tries. Please wait 15 minutes."
```

### 8.2 From lead to booked event (AT-05, AT-06)
```gherkin
@web @api @FR-3.16 @FR-4.3 @FR-4.4 @FR-4.6 @FR-4.7 @FR-10.3
Feature: Lead becomes a booked event

  Scenario: Low-margin quote needs approval, then the client accepts version 2 and pays the deposit
    Given a lead "Rafi Ahmed" with event date "2027-04-18" and 250 guests
    And I am signed in as a Planner of "Alpha Events"
    When I convert the lead to a client with a draft quote
    And I add the package "Gold wedding décor" and "Catering per head" to the quote
    And I give a 25% discount on the total
    Then the quote margin should show "9.8%"
    And sending the quote should require approval
    When the Owner approves the quote
    And I send the quote by WhatsApp
    Then the client should receive a WhatsApp template "quote_ready" with the portal link
    When the client requests changes "Please remove the stage lighting"
    Then quote version 2 should be created from version 1
    When I remove "Stage lighting" and send version 2
    And the client accepts version 2 as "Rafi Ahmed"
    Then an event "Rafi Ahmed wedding" should exist with status "Planning"
    And its budget should match the cost lines of version 2
    And a deposit invoice for 30% of the total should be sent to the client
    When the client pays the deposit through "SSLCommerz" with "bKash"
    And SSLCommerz sends the payment notification twice
    Then the invoice should be "Partially paid" with exactly one payment
    And the event status should be "Confirmed"
```

### 8.3 Last ticket race and hold expiry (AT-07)
```gherkin
@api @FR-10.5 @FR-6.7
Feature: Tickets never oversell

  Scenario: Two guests try to buy the last seat at the same time
    Given ticket type "Early bird" has 1 seat left at ৳1,500
    When guest "A" and guest "B" start checkout at the same moment
    Then exactly one order should hold the seat
    And the other guest should see "Sold out"

  Scenario: An unpaid hold is released
    Given guest "A" holds the last "Early bird" seat
    When 10 minutes pass without payment
    Then the order should be "Expired"
    And "Early bird" should have 1 seat available again
```

### 8.4 Offline check-in (AT-11)
```gherkin
@api @FR-9.5 @FR-9.6
Feature: Offline check-in syncs without double counting

  Scenario: Two scanners check in offline, with one duplicate
    Given event "TechConf Dhaka" has 200 issued tickets
    And scanner devices "Gate 1" and "Gate 2" have downloaded the event pack
    And both devices are offline
    When "Gate 1" scans 120 different tickets
    And "Gate 2" scans 79 different tickets and ticket "T-0007" which "Gate 1" scanned 2 minutes earlier
    And both devices come back online and sync
    Then 199 guests should be checked in
    And ticket "T-0007" should show one check-in by "Gate 1"
    And a duplicate conflict should be listed for "Gate 2"
    And the dashboard should show 199 arrivals
```

### 8.5 Tenant isolation (AT-12, NFR-01)
```gherkin
@api @NFR-01 @FR-2.4
Feature: Agencies can never see each other's data

  Scenario Outline: A user of one agency can't reach another agency's records
    Given I am signed in as an Owner of "Alpha Events"
    When I request the <resource> that belongs to "Beta Weddings"
    Then the response should be "404 Not Found"
    And nothing should be written to "Beta Weddings"

    Examples:
      | resource         |
      | lead             |
      | quote            |
      | invoice          |
      | event agenda     |
      | guest list       |
      | vendor bill      |
      | receipt file URL |
      | ops socket room  |
```
The full isolation suite in §9.1 goes further than this readable sample: it calls **every** route in the OpenAPI spec.

### 8.6 Expense approval and settle-up (AT-09)
```gherkin
@web @api @FR-11.2 @FR-11.3 @FR-11.4
Feature: Expenses follow approval limits

  Scenario: Above-limit expense needs Finance approval and triggers a budget alert
    Given event "Rafi Ahmed wedding" has a "Transport" budget of ৳50,000 with ৳38,000 spent
    And field staff "Kabir" has an auto-approve limit of ৳5,000
    When "Kabir" submits a ৳6,500 "Transport" expense paid personally with a receipt photo
    Then the expense should be "Submitted" and Finance should be notified
    When Finance approves the expense
    Then "Transport" spending should be ৳44,500
    And the Planner and Finance should get one "80% of budget" alert
    And "Kabir" should be owed ৳6,500 in reimbursements
```

### 8.7 Mobile: offline check-in (Maestro)
```yaml
# mobile/maestro/checkin-offline.yaml
appId: dev.rally.app
tags: [FR-9.4, FR-9.5, mobile]
---
- launchApp: { clearState: true }
- runFlow: flows/sign-in-staff.yaml
- tapOn: { id: "event_TechConfDhaka" }
- tapOn: { id: "download_pack" }
- assertVisible: "Ready offline"
- setAirplaneMode: enabled
- tapOn: { id: "open_scanner" }
# Debug builds accept a deep link that feeds a QR value to the scanner, as if the camera had read it
- openLink: "rally-debug://scan?code=${TICKET_T0001}"
- assertVisible: { id: "result_ok" }
- openLink: "rally-debug://scan?code=${TICKET_T0001}"
- assertVisible: { id: "result_duplicate" }
- assertVisible: "1 waiting to sync"
- setAirplaneMode: disabled
- extendedWaitUntil:
    visible: "All synced"
    timeout: 30000
```

## 9. Key suites in detail

### 9.1 Tenant isolation
An integration test, not a Gherkin file:
1. Seed Alpha and Beta with one record of every type.
2. Load `/v1/openapi.json`. For every operation with path parameters, substitute Beta's IDs.
3. Call it as Alpha's Owner, and also with each Alpha role.
4. Expect 404 (or 403 for platform routes). Then check that Beta's row counts and `updated_at` are unchanged.
5. Also check:
   - socket room joins for Beta rooms are refused
   - signed file URLs for Beta's files fail with Alpha's session
   - exports contain only Alpha rows
   - jobs created by Alpha never read Beta rows (the job context is asserted)

New routes are covered automatically. A route that can't be tested this way must be listed in an allow-list with a reason, which is reviewed in the PR.

### 9.2 Payments
- **Idempotency:** every webhook fixture is posted twice, and out of order (`refunded` before `succeeded`). Exactly one payment row results, and states only move forward.
- **Signature failures:** a wrong or missing signature returns 400 and nothing is stored.
- **SSLCommerz validation:** an IPN with a valid signature but a wrong amount at the validation API is rejected and flagged.
- **Refund limits:** the refund amount can't exceed the refundable balance; concurrent refunds are serialised.
- **Reconciliation:** a provider transaction missing in Rally is detected and can be imported once.

### 9.3 Money maths (property-based)
fast-check generates thousands of cases for:
- quote totals with discounts, VAT and per-head lines
- the sum of rounded lines equalling the rounded total (largest-remainder rounding)
- expense splits that always add up exactly
- settle-up: every balance ends at zero, there are at most n − 1 transfers, and no one pays themselves
- currency conversion at stored rates, so base-currency reports are stable

### 9.4 Offline sync
- Kotlin `commonTest` for the outbox (ordering, retries, backoff).
- API tests for `/checkins/batch`: the same `client_ref` sent twice; first scan wins by `scanned_at`; device clock skew of up to 10 minutes tolerated and flagged.
- Maestro flows with airplane mode (§8.7).

### 9.5 Messaging rules
- Free-form WhatsApp messages are refused outside the 24-hour window; templates are allowed.
- An opted-out contact never receives a template.
- Quiet hours delay non-urgent reminders.

### 9.6 Monitoring (NFR-14, NFR-16)
- **Log redaction:** a Vitest suite logs requests, webhook payloads, errors and job data full of fake secrets and personal data (tokens, passwords, card numbers, phones, emails, OTPs, coordinates). The captured pino output must contain none of them, and phones and emails may appear only as `contactHash`.
- **Trace propagation:** with an in-memory OTel span exporter, one API request that queues a job and makes an outgoing call (to a WireMock fake) produces spans with the same `trace_id`, and each log line written on the way carries that `trace_id`.
- **No personal data in telemetry:** span attributes and metric tags are checked against an allow-list; no tenant ID or user ID appears as a metric tag.
- **Consent gating:** a Playwright test on a form page checks that no request goes to Datadog before the visitor accepts analytics cookies, and that RUM starts after they do.
- **Switching backends:** with `TELEMETRY_BACKEND=none`, the API starts and serves requests with no outgoing telemetry calls; with `otlp`, a local OTLP receiver in Compose gets traces, metrics and logs.
- **Mobile:** a Kotlin test checks the `AppTelemetry` fake receives breadcrumbs and non-fatals with no personal data; the debug menu's "Test crash" button exists only in debug builds.
- **Alert drill (before each release, on the demo):** post a webhook with a bad signature 20 times, skip a heartbeat, and press "Test crash" on Android and iOS. The webhook alert, the heartbeat alert and the Crashlytics crash (with a readable Kotlin stack on iOS) must each arrive within 10 minutes.

## 10. Non-functional tests
| Test | Tool | Scenario | Pass threshold |
|---|---|---|---|
| Check-in peak | k6 | 6 scanners × 6 scans a minute for 60 min, plus dashboard viewers | p95 < 300 ms; 0 errors; counts exact |
| Webhook burst | k6 | 500 payment webhooks in 60 s, 20% duplicates | All acknowledged < 2 s; exactly-once payments |
| Form submit | k6 | 50 submissions a second for 5 min | p95 < 600 ms; rate limits only for abusers |
| API reads | k6 | Mixed admin reads at 50 rps | p95 < 300 ms (NFR-02) |
| Form page weight and speed | Lighthouse CI (mobile, slow 4G) | Every public form template and the portal home | LCP ≤ 2.5 s, JS ≤ 70 KB compressed, performance score ≥ 90 |
| Accessibility | axe-core in Playwright | Every feature scenario's final page | No serious or critical violations |
| Security baseline | OWASP ZAP baseline | Portal, forms, API on the Compose stack | No high alerts; medium alerts reviewed |
| Secrets and dependencies | gitleaks, `pnpm audit`, CodeQL | Every PR | No secrets; no high vulnerabilities in production dependencies |
| Localisation | Script | Every message key exists in `en` and `bn` | No missing keys |
| Monitoring | Vitest, Playwright, alert drill (§9.6) | Redaction, trace propagation, consent gating; alerts on the demo | No leaked secrets or personal data; every drill alert within 10 min |

## 11. CI integration

### 11.1 What runs where
| Suite | PR | main (before deploy) | After deploy | Nightly | Release |
|---|---|---|---|---|---|
| Lint, typecheck, unit | ✓ | ✓ | | ✓ | ✓ |
| Integration (Testcontainers) | ✓ | ✓ | | ✓ | ✓ |
| Migrations and OpenAPI drift | ✓ | ✓ | | | ✓ |
| Feature: web and API (not `@slow`) | ✓ | ✓ | | ✓ | ✓ |
| Feature: `@slow` and journeys | | | | ✓ | ✓ |
| Maestro Android | ✓ (when the app changes) | | | ✓ | ✓ |
| Maestro iOS | | | | ✓ | ✓ |
| `@smoke` on live | | | ✓ | ✓ | |
| k6, Lighthouse, ZAP | | | | ✓ | ✓ |
| Fake fixture drift vs sandboxes | | | | ✓ | |
| Coverage matrix gate (Musts) | ✓ | ✓ | | | ✓ |

### 11.2 Flaky tests
- In CI, Playwright retries a failed test once and keeps the trace. A test that passes only on retry is reported as **flaky**.
- A flaky test gets the `@quarantine` tag and a GitHub issue within one day. Quarantined tests run nightly but don't block PRs. A test can stay quarantined for at most 14 days: then it is fixed or deleted.
- Tests never use `sleep`. They wait for observable states (socket events, DOM text, queue drained).

### 11.3 Reports
Kept as CI artifacts for 14 days:
- the Playwright HTML report and traces
- Maestro recordings
- coverage summary (shown in the job summary)
- k6 summaries
- Lighthouse reports
- the coverage matrix

## 12. Entry and exit criteria

**Entry (a feature is ready to test):** its SRS acceptance criteria are agreed; scenarios are written; fakes support the needed provider calls.

**Exit (ready to release):**
- All Must scenarios pass; no open Critical or High defects.
- The tenant isolation suite and the payment suites pass.
- Non-functional thresholds in §10 are met.
- The manual sandbox checklist (§15) is done for the changed areas.
- The coverage matrix shows every Must requirement covered.

## 13. Defect management
| Severity | Meaning | Example | Target fix |
|---|---|---|---|
| Critical | Data leak, money wrong or lost, nobody can work | Agency sees another agency's leads; payment recorded twice | Immediately; release blocked |
| High | A main journey is broken for many users | Quote can't be sent | Before release |
| Medium | A feature is wrong but has a workaround | Filter ignores tags | Next sprint |
| Low | Cosmetic | Misaligned icon | Backlog |

**Workflow**
1. Each defect becomes a GitHub issue with labels `bug`, `sev:*` and `module:*`, plus the failing scenario or trace.
2. **Every fix includes a test that fails without it**, either a unit test or a new scenario tagged with the FR ID.
3. The PR links the issue, and CI proves the fix.

## 14. Coverage matrix (summary)
The full matrix is generated from tags (§7). This summary shows which Must requirements are planned in which files.

| Requirement | Feature file(s) |
|---|---|
| FR-1.1, FR-1.4 | `tenancy/signup-trial.feature` |
| FR-1.2 | `tenancy/plans-limits.feature` |
| FR-1.3 | `tenancy/billing.feature` |
| FR-1.8 | `tenancy/super-admin.feature` |
| FR-1.9 | `tenancy/export-closure.feature` |
| FR-2.1, FR-2.9 | `auth/sign-in.feature`, `auth/lockout.feature` |
| FR-2.3, FR-2.4 | `auth/invites.feature`, `auth/roles.feature` |
| FR-2.7, FR-2.8 | `auth/sessions.feature`, `auth/booking-link.feature` |
| FR-3.1 – FR-3.4, FR-3.6 | `leads/form-builder.feature`, `leads/form-settings.feature`, `leads/form-versions.feature`, `leads/share-link.feature`, `leads/spam.feature` |
| FR-3.11 – FR-3.13, FR-3.16 | `leads/inbox.feature`, `leads/pipeline.feature`, `leads/lead-detail.feature`, `leads/convert.feature` |
| FR-4.1 – FR-4.3, FR-4.5 – FR-4.7 | `sales/*.feature`, `journeys/lead-to-booked-event.feature` |
| FR-5.1 – FR-5.3 | `booking/booking-page.feature`, `booking/pay-invoice.feature` |
| FR-15.1 – FR-15.6 | `storefront/*.feature` |
| NFR-17 | `tests/contracts/*`, chaos smoke (stop one service at a time) |
| FR-6.1, FR-6.3, FR-6.4, FR-6.6, FR-6.7, FR-6.9 | `events/*.feature`, `attendee-ticket.yaml` |
| FR-7.1, FR-7.2, FR-7.5 | `vendors/directory.feature`, `vendors/bookings.feature`, `vendors/payables.feature` |
| FR-8.1 – FR-8.4, FR-8.6, FR-8.7 | `logistics/*.feature`, `driver-run.yaml` |
| FR-9.1, FR-9.2, FR-9.4 – FR-9.6 | `operations/*.feature`, `checkin-*.yaml`, `duty-consent.yaml` |
| FR-10.1 – FR-10.5, FR-10.7, FR-10.8 | `payments/*.feature` |
| FR-11.1 – FR-11.3, FR-11.6 | `expenses/*.feature`, `expense-offline.yaml` |
| FR-13.1, FR-13.3, FR-13.5 | `comms/channels.feature`, `comms/announcements.feature`, `comms/consent.feature` |
| FR-14.1, FR-14.4, FR-14.5 | `reports/dashboard.feature`, `reports/audit-log.feature`, `reports/demo-mode.feature` |
| NFR-01 | `tenancy/isolation.feature` and the isolation suite (§9.1) |
| NFR-14, NFR-16 | The monitoring suite (§9.6) and the alert drill |

## 15. Manual and sandbox checklist (before each release)
Run with real phones and real test accounts. Nothing here spends money.

- [ ] Open a form link from a real WhatsApp chat (Android and iPhone) and from a Facebook post; check the preview, load time and Bangla text, and that no code is asked.
- [ ] Complete a WhatsApp Flow on the **Meta test number**; the submission appears in the inbox.
- [ ] Reply inside the 24-hour window; after the window, only templates are offered.
- [ ] Send a test lead with Meta's **Lead Ads Testing Tool**; it arrives within 30 seconds.
- [ ] Check Pixel and Conversions API events in **Events Manager → Test events**; they are deduplicated.
- [ ] Pay an invoice with a **Stripe test card** in Checkout and in the app's PaymentSheet; forward webhooks with the Stripe CLI; refund it.
- [ ] Pay an invoice in the **SSLCommerz sandbox** (card and the bKash test flow); refund it.
- [ ] Create an itinerary with real Google Maps keys; check the traffic-aware times look reasonable for Dhaka.
- [ ] On event day, test with two real phones: go on duty, drive a short route, watch the live map, scan tickets in airplane mode, then sync.
- [ ] Check the Android APK installs cleanly and the iOS build on a Simulator; confirm push notifications arrive.
- [ ] Switch the admin, portal and app to Bangla; scan every main screen for untranslated text.
- [ ] Generate a quote PDF with Bangla text; check the conjunct letters render correctly.
- [ ] Run the alert drill (§9.6). Open one slow admin screen in Datadog RUM and follow it to its API trace and log lines. Check the status page shows all systems up.
