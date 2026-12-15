# Rally: what we build next

Where Rally is today and what comes after the MVP. The full task list lives on the
[TaskFlow board](https://taskflow-ramzan.vercel.app/p/cmxk3j6xe0007gz01fbq1bqx4); the source is
[`tools/taskflow-import/rally-tasks.mjs`](../tools/taskflow-import/rally-tasks.mjs). Effort is in half-days
(one 5-hour working block).

## Today (MVP, due 2026-12-20)

Built and running locally: agency sign-up and trial, team and roles, branding, enquiry forms, live inbox,
pipeline, assignment rules, duplicates, CSV, clients, catalogue, quotes with versions, booking page,
SSLCommerz sandbox payments, refunds, events (agenda, tasks, guests, RSVP, vendors, purchase orders, documents),
expenses with approvals, splits and rebilling, budgets, reimbursements, invoices, ledger, profit per event,
dashboard, audit log, English and Bangla, demo agency, AI help (quote from a message, reply writer, receipt
reader, ask your business). See [FEATURE-STORY.md](FEATURE-STORY.md).

## Next: in order

| # | What | Why | Effort |
|---|---|---|---|
| 1 | **Dev environment online** (Render + Vercel + Aiven/Neon + Brevo + R2) | Show Rally to agencies and testers on a real address | 1 |
| 2 | **CI deploy pipeline** with smoke test and rollback | Every merge to `main` reaches dev safely | 1 |
| 3 | **Finish the MVP stories**: shared documents on the booking page and vendor link, form builder fields, refunds through SSLCommerz's own API and daily reconciliation | Close the half-built stories | 3 |
| 4 | **WhatsApp and Facebook** (Cloud API, WhatsApp Flows, Lead Ads, Messenger) | Most enquiries start there | 6 |
| 5 | **Subscription billing** for agencies, plan upgrades, trial reminders | Rally earns money | 3 |
| 6 | **Platform console** for us: agencies, plans, usage, support | Run the business | 2 |
| 7 | **Storefront and ticket sales** with holds and promo codes | Conferences and tours sell seats | 4 |
| 8 | **Maps and routing** (Google Places, Routes, shuttles) | Event-day logistics | 4 |
| 9 | **Check-in and live operations** (offline QR, live staff map, incidents) | The event day itself | 4 |
| 10 | **Meta marketing** (Pixel + Conversions API, ad insights, Lead Ads drafts, Page posts) | Cost per booked client | 3 |
| 11 | **Kotlin Multiplatform app** for staff and attendees | Field work and tickets on phones | 10 |
| 12 | **Live launch** (own domain, live SSLCommerz store, backups, monitoring) | Paying agencies | 2 |

## Later

- Two-step sign-in for owners (paused by decision on 2026-12-13)
- Agency custom domains for forms and the booking page
- Data export and account deletion for agencies
- Stripe for agencies outside Bangladesh
- More AI help: summarise a lead's history, suggest vendors for an event, warn about a budget likely to run over

## How we decide

Visible, clickable product first; infrastructure when something visible needs it. Each item ships as small
pull requests with tests, merged to `main` and deployed to dev, then released to live.
