# Rally: brief plan

> The one-page view. The details are in [BRD](BRD.md), [SRS](SRS.md), [TDD](TDD.md) and the [test plan](TEST-PLAN.md).

## What Rally is
**Rally is a B2B SaaS for event management companies (agencies).** An agency subscribes and uses Rally to:
- win clients from WhatsApp and Facebook enquiries
- quote and book events such as weddings, corporate events, conferences and tours
- manage vendors, expenses and client invoices
- run the event day with routes on Google Maps, live staff tracking and check-in

## Who uses what
| User | Where |
|---|---|
| Platform owner (us) | Platform console (its own web app): agencies, plans, billing, flags, support access, service health |
| Agency owner, planner, finance | Web admin (each agency is one tenant) |
| Field staff, drivers, scanners | Mobile app (staff mode) |
| Customers browsing (a traveller, a couple, an HR team) | The agency's storefront: events by type (tours, weddings, corporate, concerts), gallery, full details, book in a few taps |
| Agency's client (wedding couple, corporate HR, tour group) | One booking page from a shared link, no sign-in or code: progress, quote, pay, approve; or the app in client mode |
| Guests and attendees | Public forms and RSVP pages, no code; mobile app (tickets, agenda, directions) |
| Vendors (caterer, decorator, transport) | Vendor link: confirm bookings, upload invoices |

## How money flows
1. **Agency → Rally:** subscription plans (Starter, Pro, Business) with a 14-day trial, billed with Stripe Billing or an annual SSLCommerz invoice.
2. **Client → agency:** quote deposits and milestone invoices.
3. **Guests → agency:** ticket sales.

Flows 2 and 3 go **straight to the agency**, through Stripe Connect or the agency's own SSLCommerz store (cards, bKash, Nagad). Rally never holds agency money.

**Agency → vendors** is recorded as payables and expenses, which gives a **profit and loss statement for every event**.

## Stack
| Part | Choice |
|---|---|
| Backend | **Microservices**: Node.js 22, TypeScript, Fastify, zod; an API gateway; 11 services each with its own PostgreSQL schema (Drizzle ORM); Redis Streams event bus with outbox; BullMQ; Socket.IO in a realtime service |
| Web admin | React, Vite, TanStack Router and Query, Google Maps JS |
| Storefront, booking page and forms | Next.js (fast first load inside the WhatsApp and Facebook browsers) |
| Platform console | React, Vite (its own domain) |
| Mobile | Kotlin Multiplatform and Compose Multiplatform (Android and iOS) |
| Maps | Google Maps Platform: Maps JS, Android and iOS SDKs, Places, Geocoding, Routes |
| Payments | Stripe (Billing and Connect) and SSLCommerz, behind one interface |
| Messaging and marketing | WhatsApp Cloud API (Flows and templates), Lead Ads, Messenger, Pages, Marketing API, Conversions API, email, push |
| CI/CD and tests | GitHub Actions, Vitest, Testcontainers, Playwright with playwright-bdd, Maestro, k6, Lighthouse CI, axe, ZAP |
| Monitoring | OpenTelemetry and pino logs; Datadog (APM, logs, metrics, RUM, dashboards, SLOs); Sentry for errors; Firebase Crashlytics with CrashKiOS for app crashes; Better Stack uptime and status page. See [setup/monitoring.md](setup/monitoring.md) |
| Hosting | Render (services; all in one process on the free tier), Aiven PostgreSQL, Vercel (admin, console, storefront), Cloudflare R2 (files), GitHub Releases (APK) |

## Build order
Each step ships with its feature tests passing.

1. Scaffold, CI/CD pipelines, and the feature-test harness with fakes for outside services.
2. Tenancy, auth, subscriptions and the platform console.
3. Forms, leads inbox and share links; then WhatsApp and Facebook.
4. Clients, quotes, the storefront, the booking page, and invoices with payments.
5. Events, vendors, expenses, and profit and loss.
6. Venues, maps and routing.
7. Event day: tickets, check-in and live operations.
8. Meta marketing: Pixel and Conversions API, ad insights, Lead Ads drafts, Page posts.
9. Web admin polish.
10. KMP mobile app.
11. Demo agency ("Shaadi & Co. Events") with a nightly reset, then deploy.
12. README and docs.

## Accounts only the owner can create
- **Google Cloud** project with billing, for the Maps keys. There are free monthly caps; set a budget alert.
- **Meta Business** portfolio and developer app, a Facebook Page, an ad account and a Pixel. See [setup/meta-whatsapp-facebook.md](setup/meta-whatsapp-facebook.md).
- **Stripe** test account with Connect, and an **SSLCommerz** sandbox store.
- **Monitoring:** Datadog (trial or GitHub Student Developer Pack), Sentry, a Firebase project for Crashlytics, and Better Stack. See [setup/monitoring.md](setup/monitoring.md).
