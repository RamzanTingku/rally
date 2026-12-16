# Rally: Software Requirements Specification (SRS)

| | |
|---|---|
| Product | Rally, SaaS for event management companies |
| Document | Software Requirements Specification (layout based on ISO/IEC/IEEE 29148) |
| Version | 0.1 (draft for review) |
| Date | 12 December 2026 |
| Related | [Brief plan](PLAN.md) · [BRD](BRD.md) · [TDD](TDD.md) · [Test plan](TEST-PLAN.md) |

---

## 1. Introduction

### 1.1 Purpose
This document states **what Rally must do**: its functions, quality requirements and interfaces. It is written for the developers, the testers who turn the acceptance criteria into feature tests, and the reviewers who check it against the [BRD](BRD.md).

### 1.2 Scope
Rally consists of:
- a set of **microservices** (Node.js) behind one API gateway (see [TDD §2](TDD.md#2-architecture))
- a **web admin** for agency staff
- a **platform console** for the Rally team (super-admin), as its own web app
- a **client booking page**: one simple web page per booking, opened from a shared link, plus the public forms and vendor links
- a **mobile app** for Android and iOS, with staff, client and attendee modes

### 1.3 Conventions
- **IDs:**
  - `FR-x.y`: functional requirement y in module x
  - `NFR-xx`: non-functional requirement
  - `BR-xx`: business requirement in the BRD
  - `AT-xx`: acceptance test scenario
- **Priority:** M (must), S (should), C (could), following MoSCoW. Version 1.0 includes all M and most S.
- **"Shall"** marks a mandatory behaviour.
- **Acceptance criteria** are written so they can become Gherkin scenarios directly (see the [test plan](TEST-PLAN.md)).
- **Roles:** Owner, Admin, Planner, Finance, Field staff (scanner, driver, helper), Client, Vendor, Guest, Super-admin.

### 1.4 Definitions
See the [BRD glossary](BRD.md#15-glossary).

## 2. Overall description

### 2.1 Product perspective
Rally is a new, standalone, multi-tenant product. It works with Meta, Google Maps, Stripe, SSLCommerz, email and push providers (see §6). The system context is in [BRD §6.3](BRD.md#63-context-diagram) and the containers in [TDD §2](TDD.md#2-architecture).

| Surface | Users | Technology | Notes |
|---|---|---|---|
| Web admin | Owner, Admin, Planner, Finance | Single-page app | Desktop first, usable on tablets |
| Platform console | Super-admin (Rally team) | Single-page app on its own domain | Separate sign-in; email code always required |
| Client booking page | Client | Server-rendered web | One page per booking, opened from a private link: no login, no code; works in the WhatsApp and Facebook in-app browsers |
| Public forms, vendor links | Anyone with the link, Vendor | Server-rendered web | No login, no code, very light pages |
| Mobile app | Field staff (staff mode), Clients (client mode), Guests (attendee mode) | Kotlin Multiplatform, Android and iOS | Works offline for check-in and expenses |
| WhatsApp, Messenger | Client, Guest | Meta channels | Forms (Flows), messages, notifications |

### 2.2 Product functions (modules)
1. Tenancy and subscriptions
2. Auth and team
3. Forms, leads and inbox (WhatsApp and Facebook)
4. Clients and quotes
5. Client booking page
6. Events and planning
7. Vendors
8. Venues, maps and routing
9. Event-day operations
10. Payments
11. Expenses and profit
12. Marketing on Meta
13. Communications
14. Reports, audit and demo
15. Agency storefront (browse and book)

### 2.3 User classes
| Class | Description | Frequency | Technical skill | Main surfaces |
|---|---|---|---|---|
| Super-admin | Rally platform staff: owner, support, finance ops | Daily | High | Platform console |
| Owner | Agency owner; pays for Rally; full access | Daily | Medium | Web admin, app |
| Admin | Trusted manager with full access except billing and closure | Daily | Medium | Web admin |
| Planner | Handles leads, quotes, events and vendors for assigned events | Many times a day | Medium | Web admin, app |
| Finance | Invoices, payments, expenses, profit and loss | Daily | Medium | Web admin |
| Field staff | Scanner, driver, helper on event days | Event days | Low | App (staff mode) |
| Client | Person or company that hired the agency | Weekly | Low | Booking page link, app (client mode), WhatsApp |
| Vendor | Supplier booked by the agency | Per booking | Low | Vendor link |
| Guest | Attendee of an event | Per event | Low to medium | Forms, WhatsApp, app (attendee mode) |

### 2.4 Operating environment
- **Browsers:** the last two versions of Chrome, Edge, Firefox and Safari. The WhatsApp and Facebook in-app browsers on Android 9+ and iOS 16+.
- **Mobile app:** Android 8.0+ (API 26) and iOS 16+.
- **Server:** Node.js 22 on Linux containers, PostgreSQL 17, Redis 7.

### 2.5 Constraints
- Card data shall never be stored or processed by Rally servers (hosted checkout and provider SDKs only).
- WhatsApp messages shall follow Meta's rules: free-form replies only within 24 hours of the customer's last message; approved templates otherwise.
- Google Maps content shall be cached only as Google's terms allow.
- The demo deployment runs on free tiers (see [TDD §22](TDD.md#22-deployment)).

### 2.6 Assumptions and dependencies
See [BRD §11](BRD.md#11-assumptions-dependencies-and-constraints).

## 3. Actors, use cases and permissions

### 3.1 Use-case diagrams

**Agency team (web admin)**
```mermaid
flowchart LR
  planner(("Planner"))
  finance(("Finance"))
  owner(("Owner or Admin"))
  subgraph admin["Rally web admin"]
    uc1(["Work the leads inbox<br/>and pipeline"])
    uc2(["Build forms and<br/>share links"])
    uc3(["Create and send quotes"])
    uc4(["Plan events<br/>agenda, tasks, guests"])
    uc5(["Book vendors"])
    uc6(["Plan routes and shuttles"])
    uc7(["Watch live operations"])
    uc8(["Issue invoices and<br/>record payments"])
    uc9(["Approve expenses"])
    uc10(["Refund payments"])
    uc11(["See profit and reports"])
    uc12(["Manage team, branding,<br/>billing, integrations"])
  end
  planner --> uc1
  planner --> uc2
  planner --> uc3
  planner --> uc4
  planner --> uc5
  planner --> uc6
  planner --> uc7
  finance --> uc8
  finance --> uc9
  finance --> uc10
  finance --> uc11
  owner --> uc11
  owner --> uc12
  owner --> uc9
```

**Clients, guests and vendors (booking page, forms, WhatsApp)**
```mermaid
flowchart LR
  client(("Client"))
  guest(("Guest"))
  vendor(("Vendor"))
  subgraph portal["Rally booking page, forms and channels"]
    p1(["Fill an enquiry form<br/>web or WhatsApp Flow"])
    p2(["Accept or change a quote"])
    p3(["Pay an invoice"])
    p4(["Approve changes"])
    p5(["Message the agency"])
    p6(["Register and buy tickets"])
    p7(["Get ticket and directions"])
    p8(["Confirm a booking"])
    p9(["Upload an invoice"])
  end
  client --> p1
  client --> p2
  client --> p3
  client --> p4
  client --> p5
  guest --> p1
  guest --> p6
  guest --> p7
  vendor --> p8
  vendor --> p9
```

**Field staff and attendees (mobile app)**
```mermaid
flowchart LR
  staff(("Field staff"))
  driver(("Driver"))
  att(("Attendee"))
  subgraph app["Rally mobile app"]
    m1(["Scan tickets<br/>online or offline"])
    m2(["Add expense with<br/>receipt photo"])
    m3(["Go on duty and<br/>share location"])
    m4(["Follow the run sheet<br/>and navigate"])
    m5(["Log an incident"])
    m6(["See my tickets<br/>and agenda"])
    m7(["Get directions"])
    m8(["Receive announcements"])
  end
  staff --> m1
  staff --> m2
  staff --> m3
  staff --> m5
  driver --> m3
  driver --> m4
  att --> m6
  att --> m7
  att --> m8
```

**Platform owner (super-admin)**
```mermaid
flowchart LR
  sa(("Super-admin"))
  subgraph console["Platform console"]
    s1(["See platform health<br/>and revenue"])
    s2(["Manage agencies:<br/>plan, trial, suspend"])
    s3(["Edit plans and prices"])
    s4(["Support access<br/>with reason, logged"])
    s5(["Feature flags and<br/>announcements"])
    s6(["Billing operations"])
    s7(["Service status"])
  end
  sa --> s1
  sa --> s2
  sa --> s3
  sa --> s4
  sa --> s5
  sa --> s6
  sa --> s7
```

### 3.2 Role and permission matrix
The table below gives the **default** permissions of the built-in agency roles. Owners and Admins can change them for their agency, create their own roles (for example "Event coordinator"), and give one person **more than one role**: a person can do anything any of their roles allows (FR-2.10). Client, Vendor, Guest and Super-admin are not agency roles and can't be edited.

✓ full · ◐ limited (see note) · — none

| Capability | Owner | Admin | Planner | Finance | Field staff | Client | Vendor | Guest | Super-admin |
|---|---|---|---|---|---|---|---|---|---|
| Billing, plan, account closure | ✓ | — | — | — | — | — | — | — | ◐ ¹ |
| Team and roles | ✓ | ✓ | — | — | — | — | — | — | — |
| Branding, domain, integrations | ✓ | ✓ | — | — | — | — | — | — | — |
| Forms (build, publish) | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| Leads inbox and messaging | ✓ | ✓ | ◐ ² | — | — | — | — | — | — |
| Clients and quotes | ✓ | ✓ | ◐ ² | ◐ read | — | ◐ own | — | — | — |
| Quote approval (low margin) | ✓ | ✓ | — | — | — | — | — | — | — |
| Events, agenda, tasks | ✓ | ✓ | ◐ ² | ◐ read | ◐ assigned, read | ◐ own, read | — | ◐ agenda | — |
| Guests and tickets | ✓ | ✓ | ◐ ² | ◐ read | ◐ check-in | ◐ own guest list | — | ◐ own | — |
| Vendors and bookings | ✓ | ✓ | ◐ ² | ✓ | — | — | ◐ own | — | — |
| Vendor payment details | ✓ | — | — | ✓ | — | — | ◐ own | — | — |
| Invoices and payments | ✓ | ◐ read | ◐ read | ✓ | — | ◐ own, pay | — | ◐ own orders | — |
| Refunds | ✓ | — | — | ✓ | — | — | — | — | — |
| Expenses (submit) | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — | — |
| Expenses (approve above limits) | ✓ | — | — | ✓ | — | — | — | — | — |
| Profit and loss, finance reports | ✓ | ✓ | — | ✓ | — | — | — | — | — |
| Routes, shuttles | ✓ | ✓ | ◐ ² | — | ◐ own runs | — | — | ◐ own shuttle | — |
| Live operations map | ✓ | ✓ | ◐ ² | — | — | — | — | — | — |
| Share own location | — | — | ◐ on duty | — | ◐ on duty | — | — | — | — |
| Meta marketing | ✓ | ✓ | ◐ read | ◐ read | — | — | — | — | — |
| Audit log | ✓ | ✓ | — | ◐ finance | — | — | — | — | ◐ ¹ |
| Data export | ✓ | — | — | — | — | — | — | — | — |

1. Super-admin acts only through the console: plan changes and suspension. Support access needs a written reason, is read-only by default, and is logged and visible to the agency Owner.
2. Planners see their assigned events and leads unless an Owner or Admin grants "all events".
3. Only the Owner can change billing, export data, close the account, transfer ownership or edit the Owner role. An Admin can't give anyone, or any role, a permission the Admin doesn't have.

## 4. Functional requirements
Each table lists the requirement, its priority, its acceptance criteria (AC) and the business requirement it serves.

### 4.1 Module 1: Tenancy and subscriptions
| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-1.1 | The system shall let an agency sign up with agency name, owner name, email (or Google), country, base currency and a unique slug, creating a tenant on a 14-day Pro trial. | M | Slug is unique, lowercase and 3–40 characters; trial end date shown in the admin; welcome email sent; optional sample data can be added. | BR-01 |
| FR-1.2 | The system shall enforce plan limits (users, active events, leads a month, WhatsApp numbers) and feature flags per plan. | M | At a limit, the UI shows an upgrade prompt; the API answers 402 with problem type `plan-limit`; existing data is untouched. | BR-02 |
| FR-1.3 | The system shall sell and manage subscriptions through Stripe Billing: checkout, upgrade, downgrade, cancel, invoices, through the Stripe customer portal. | M | After a successful checkout, the plan updates within 1 minute of the webhook; proration is handled by Stripe; invoices are listed in the admin. | BR-02 |
| FR-1.4 | The system shall remind owners before the trial ends and handle failed payments: reminders at 7, 3 and 1 days; a 7-day grace period after a failed payment; then read-only mode. | M | In read-only mode every write is blocked except billing and export; a banner explains why; paying restores full access immediately. | BR-01, BR-02 |
| FR-1.5 | The system shall offer annual plans paid by SSLCommerz invoice for agencies without an international card. | S | Super-admin or the self-service flow issues an invoice; a successful payment confirmation activates the plan for 12 months. | BR-02 |
| FR-1.6 | The system shall let Owners and Admins set branding: logo, primary colour, sender name, and the footer for emails, the booking page, forms, tickets and PDFs. | S | Branding appears on all client-facing surfaces; colours that fail WCAG AA contrast show a warning. | BR-03 |
| FR-1.7 | The system shall let agencies on Pro and above connect a custom domain for the booking page and forms (e.g. `events.agency.com`), with DNS instructions, verification and automatic TLS. | S | The domain shows Pending → Verified → Active; HTTPS works; old links on the default domain redirect. | BR-03 |
| FR-1.8 | The system shall give the Rally team a separate platform console (its own web app and domain): agency list with plan, status, usage and last activity; agency detail; change plan or trial; suspend or restore; feature flags; support access with a written reason. | M | Every super-admin action is in the audit log and visible to the agency Owner; support access is read-only unless "write" is chosen with a second confirmation. | BR-04 |
| FR-1.9 | The system shall let the Owner export all agency data (CSV files and attachments in a ZIP) and close the account, deleting data 30 days later. | M | The export is ready within 15 minutes for 10,000 records and the download link expires after 24 hours; closure can be cancelled within 30 days. | BR-05 |
| FR-1.10 | The platform console shall have its own sign-in for Rally staff only, with the email code step always on, and platform roles: Platform owner (everything), Support (agencies read, support access, announcements) and Finance ops (billing, invoices, plans read). | M | An agency user can't sign in to the console; a console user without the needed role gets 403; each sign-in is audited. | BR-04 |
| FR-1.11 | The console overview shall show agencies by status, trials ending this week, MRR and its change, failed payments, signups, and the health of every service. | S | Figures match the billing provider within one day; a service that fails its health check shows red within 1 minute. | BR-04 |
| FR-1.12 | Platform owners shall edit plans: name, monthly and annual price per currency, limits and included features, without a deploy; agencies keep their current price until renewal. | S | A new limit applies to new and renewing subscriptions; the change is audited. | BR-02, BR-04 |
| FR-1.13 | Finance ops shall see every subscription invoice and payment, retry a failed charge, issue an SSLCommerz annual invoice, and give a credit or extend a trial with a reason. | S | Every action is audited and visible to the agency Owner where it changes their bill. | BR-02, BR-04 |
| FR-1.14 | The Rally team shall post announcements (for example planned maintenance) shown as a banner to all agencies or to chosen plans, with a start and end time. | C | The banner appears and disappears on time; agencies can dismiss it. | BR-04 |
| FR-1.15 | Anyone shall look around a made-up agency without signing up. | S | One click opens it; nothing can be changed (the AI helpers may be tried, as they save nothing) and no email is sent; visitors don't see each other; the data is remade each week; the live environment has no demo. | BR-01 |

### 4.2 Module 2: Auth and team
| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-2.1 | The system shall support email and password sign-in with email verification and password reset for agency users. | M | Passwords are at least 8 characters and checked against known-breached lists; reset links are single-use and expire after 1 hour. | BR-06 |
| FR-2.2 | The system shall support Google sign-in for agency users. | S | A Google account with a verified email that matches an invited user signs in without a password. | BR-06 |
| FR-2.3 | Owners and Admins shall invite teammates by email or WhatsApp with one or more roles; invites expire after 7 days. | M | Accepting an invite joins the agency with the chosen roles; expired or revoked invites show a clear message. | BR-06 |
| FR-2.4 | The system shall enforce each member's permissions, the union of their roles' permissions (defaults in §3.2), on every API call. | M | Forbidden actions return 403; the UI hides actions the user can't perform; tests cover every row of §3.2 and a member with two roles. | BR-06 |
| FR-2.5 | Planners and field staff shall see only the events and leads assigned to them, unless granted "all events". | S | An unassigned event returns 404 for that user; assignment changes apply immediately. | BR-06 |
| FR-2.6 | The system shall offer optional two-step sign-in by email code: each user turns it on or off for themselves in My account › Security. When it is on, after the password (or Google) step the system emails a 6-digit code that must be entered. | S | Off by default; the code expires after 10 minutes and works once; 5 wrong codes end the attempt; "Trust this device for 30 days" skips the code on that device; an Owner or Admin can turn it off for a member who lost access to their email, which is written to the audit log and emailed to the member. | BR-06 |
| FR-2.7 | The system shall list active sessions and allow revoking them; refresh tokens rotate, and reuse of an old token revokes the whole session family. | M | Signing out everywhere else ends the other sessions within 15 minutes (access token lifetime); reuse detection is tested. | BR-06 |
| FR-2.8 | Clients, vendors and guests shall open their page from a private link, with no password, no sign-in and no code. Each booking, vendor booking and ticket has its own link; the link shows only that record. | M | The link holds a random 128-bit token; the agency can reset it at any time, which stops the old link; pages send `noindex` and `no-referrer`; opens are logged on the booking timeline; links stop working 90 days after the event ends; 20 bad tokens from one IP in a minute are blocked | BR-07 |
| FR-2.9 | The system shall limit sign-in and code attempts and lock out after repeated failures. | M | After 10 failed attempts in 15 minutes for one account or IP, further attempts get 429 for 15 minutes; the owner is emailed. | BR-06 |
| FR-2.10 | Owners and Admins shall manage roles and access: edit the permissions of built-in roles (except Owner), create, rename and delete custom roles, give a member several roles, set each member's event access (assigned events or all events), and suspend or remove members. | M | Changes apply on the member's next request; a role still held by members can't be deleted until they are moved; every change is in the audit log; an Admin can't grant a permission they don't have; the last Owner can't be removed or demoted. | BR-06 |

### 4.3 Module 3: Forms, leads and inbox (WhatsApp and Facebook)
| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-3.1 | The system shall provide a form builder with these field types: short text, long text, phone (with country), email, number, date, time, single choice, multiple choice, file, guest count, budget range, consent checkbox, hidden (UTM and source). It shall support sections, conditional logic, validation, and templates (Wedding enquiry, Corporate enquiry, RSVP, Registration, Feedback). | M | A planner builds a 10-field form with one condition in under 5 minutes; the preview matches the live form; invalid answers are rejected on the server. | BR-09 |
| FR-3.2 | Form settings shall include open and close dates, a capacity limit, one response per phone or email, a success message or redirect, linked event or ticket types, a payment step, and the language (Bangla or English). | M | A closed or full form shows a friendly message; a duplicate phone gets "already registered" with an option to update. | BR-09 |
| FR-3.3 | Published forms shall be versioned; editing creates a new version, and each submission keeps the version it was made with. | M | Old submissions show their original questions; analytics can be filtered by version. | BR-09 |
| FR-3.4 | Each form shall have a share link built for in-app browsers: no login, no cookies required, a link preview with title, description and image, a QR code, a "Share on WhatsApp" button, fields prefilled from link parameters, and UTM capture. | M | On a mid-range Android phone over slow 4G inside WhatsApp: page loads with LCP ≤ 2.5 s and total JavaScript ≤ 70 KB compressed; the WhatsApp and Facebook previews show the image and title; `?name=&phone=` prefill works. | BR-09 |
| FR-3.5 | *Removed 2026-12-12:* forms don't ask for a one-time code. People submit without any check, and spam is handled by FR-3.6 and duplicate detection (FR-3.14). | — | — | BR-09 |
| FR-3.6 | Public forms shall be protected against spam by rate limits per IP and phone, an invisible bot check (Cloudflare Turnstile) and a honeypot field. | M | Automated floods are blocked without challenging normal users; blocked attempts are counted in form analytics. | BR-09 |
| FR-3.7 | A form shall be publishable as a WhatsApp Flow, sent by a template message or in reply to a keyword or a click-to-WhatsApp ad; completed Flows become submissions. | S | A test user completes the Flow inside WhatsApp and the submission appears in the inbox within 10 seconds, with channel = WhatsApp. | BR-08, BR-09 |
| FR-3.8 | Inbound WhatsApp messages shall create or update a lead and conversation; agents reply from the inbox: free text within the 24-hour window, approved templates outside it. | S | The composer shows the time left in the window; outside it, only templates can be chosen; delivery and read receipts are shown. | BR-08 |
| FR-3.9 | Agencies shall connect a Facebook Page and import Lead Ads leads in real time by webhook, with field mapping and a 90-day backfill. | S | A lead from Meta's Lead Ads Testing Tool appears in the inbox within 30 seconds with mapped fields and channel = Facebook Lead Ads. | BR-08 |
| FR-3.10 | Inbound Messenger messages from the connected Page shall appear in the inbox, with replies sent under Messenger's 24-hour rules. | C | Messages thread correctly per person; replies arrive in Messenger. | BR-08 |
| FR-3.11 | The inbox shall list all submissions, leads and conversations from every channel, with source, form, status, assignee, tags, created time and last activity; filters, saved views, and real-time updates. | M | A new submission appears for online users within 3 seconds without a refresh; filters combine (e.g. channel = WhatsApp and status = New). | BR-08 |
| FR-3.12 | Leads shall move through a pipeline board with stages New, Contacted, Qualified, Quoted, Won and Lost (Lost needs a reason); stages can be renamed. | M | Dragging a card changes its stage and is recorded in the timeline; Won and Lost totals update. | BR-10 |
| FR-3.13 | Lead details shall show a timeline (submissions, messages, notes, stage changes, quotes), notes with @mentions, and follow-up reminders. | M | A reminder fires a push or email at its time; a mention notifies the person mentioned. | BR-10 |
| FR-3.14 | The system shall detect duplicate leads by normalised phone (E.164) and email and allow merging. | S | Submissions with the same phone in different formats (`017…`, `+88017…`) attach to one contact; a merge keeps every timeline entry. | BR-11 |
| FR-3.15 | Assignment rules shall assign new leads round-robin or by form or event type, and notify the assignee. | S | With 3 planners in round-robin, 9 leads are assigned 3 each; an assignee without the app gets an email. | BR-10 |
| FR-3.16 | One action shall convert a lead to a client with a draft quote, or to an event guest or ticket holder, carrying the form answers over. | M | After conversion the client, quote or guest has the lead's name, phone, email, date and guest count; the lead links to the new record. | BR-11 |
| FR-3.17 | The inbox shall support bulk actions (assign, tag, change stage) and CSV export and import. | S | Bulk actions on 200 leads finish within 5 seconds; imports report rows that failed. | BR-11 |
| FR-3.18 | The inbox shall show a response-time indicator and highlight leads without a first reply after a configurable threshold (default 15 minutes). | S | Highlighted leads show at the top of "Needs reply"; the dashboard shows median first-reply time. | BR-10 |

### 4.4 Module 4: Clients and quotes
| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-4.1 | The system shall keep client records (person or company, contacts, phones, emails, address, notes) linked to their leads, quotes, events and invoices. | M | A client page shows lifetime revenue and every related record; duplicates are detected as in FR-3.14. | BR-15 |
| FR-4.2 | The system shall keep a catalogue of items and packages (e.g. décor, catering per head, photography, vehicle per day) with unit, cost price, sell price or markup %, and default vendor. | M | Changing a catalogue price doesn't change quotes already sent; packages expand into their items on a quote. | BR-12 |
| FR-4.3 | The quote builder shall support sections, catalogue or custom line items, quantities, per-head pricing tied to guest count, line and total discounts, VAT, currency, notes, terms and a validity date. It shall show totals and an internal cost and margin that clients never see. | M | Changing the guest count updates per-head lines instantly; the margin shows in the admin only; totals are correct to the smallest currency unit. | BR-12 |
| FR-4.4 | Quotes below a configurable margin (default 15%) shall need Owner or Admin approval before sending. | S | A planner can't send a low-margin quote; the approver gets a notification; the decision is recorded. | BR-12 |
| FR-4.5 | Quotes shall be sent as a branded PDF and a booking page link, by email or WhatsApp; the system tracks when they are opened. | M | The PDF renders Bangla correctly; the first open is recorded in the lead timeline. | BR-12 |
| FR-4.6 | Clients shall accept a quote online (typed name, checkbox, recorded time and IP) or request changes with a comment, which creates a new version. | M | An accepted quote can't be edited; a change request notifies the planner and links to the new version. | BR-13 |
| FR-4.7 | On acceptance, the system shall create the event (from the template for the event type), the invoices from the payment schedule, and the budget lines from the quote costs. | M | The event, budget and deposit invoice exist within 5 seconds; the client receives the deposit invoice link. | BR-13 |
| FR-4.8 | Quotes shall expire after their validity date, with a reminder to the client 2 days before. | S | An expired quote shows "Expired" on the booking page and can't be accepted; the lead's stage doesn't change automatically. | BR-13 |

### 4.5 Module 5: Client booking page
Booking should feel easy. The agency sends the client **one link**; it opens **one page** with everything about their event. No account, no password, no code, and only a few plain actions: accept, pay, approve, message on WhatsApp.

| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-5.1 | Each booking shall have one page, opened from its private link (FR-2.8), showing in order: the event (name, date, venue, countdown and progress line), what needs the client now, the quote, payments, approvals, the plan (agenda and shared documents), and contact buttons, branded for the agency. | M | It loads in under 2.5 s (LCP) on a mid-range phone inside WhatsApp; it shows only this booking; it needs no sign-in. | BR-14 |
| FR-5.2 | Clients shall read the latest quote on the page and accept it (typed name and a tick) or ask for changes with a short note (see FR-4.6). | M | Only the latest version is shown, with "changed since last time" marks; accepting records name, time and IP. | BR-13 |
| FR-5.3 | Clients shall pay invoices online (SSLCommerz: cards, bKash, Nagad; Stripe: cards), or report an offline payment with proof for Finance to verify. | M | A successful payment marks the invoice paid (or partly paid) within 1 minute and emails a receipt; offline reports show "Awaiting verification". | BR-13, BR-21 |
| FR-5.4 | The agency shall send approval requests (menu, décor, budget change) with attachments; the client approves or rejects with a comment. | S | Decisions are recorded with time and name; an approved budget change updates the event budget and, where needed, the invoices. | BR-14 |
| FR-5.5 | Clients shall see the agenda, the RSVP and guest-count summary, and shared documents. | S | Only documents marked "shared with client" are visible. | BR-14 |
| FR-5.6 | The page shall offer "Message on WhatsApp" and "Call" buttons to the planner instead of a chat inside the page. | S | The buttons open WhatsApp or the dialer with the planner's number and the booking name filled in. | BR-14 |
| FR-5.7 | *Removed 2026-12-12 to keep the page simple:* clients send their guest list to the planner (for example on WhatsApp), and the agency imports it (FR-6.6). | — | — | BR-14 |
| FR-5.8 | Clients shall be able to follow the same booking in the app (client mode) by opening the link on a phone with the app installed, or by scanning the booking QR; the app adds push reminders for payments and approvals. | S | The link opens the app on Android (App Links) and iOS (Universal Links) when installed, and the web page otherwise; no sign-in is asked. | BR-14 |

### 4.6 Module 6: Events and planning
| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-6.1 | The system shall manage events with type, dates, time zone, venues, client, status (Planning, Confirmed, Live, Completed, Closed, Cancelled), budget and team. | M | The status changes to Confirmed when the deposit is paid (BRL-04); to Live on the start date; to Closed only from Completed. | BR-16 |
| FR-6.2 | Event templates (wedding with holud, biye and bou-bhat days; corporate; conference; tour) shall prefill days, sessions, tasks and budget categories. | S | Creating from the wedding template adds 3 days with their sessions and tasks relative to each date. | BR-16 |
| FR-6.3 | The agenda builder shall place sessions by day and venue on a timeline, with drag to move or resize, and flag conflicts: overlaps at the same venue, staff double-booked, and travel gaps shorter than the route time (FR-8.4). | M | A conflict shows in red with the reason; saving with conflicts is allowed but logged. | BR-16 |
| FR-6.4 | Tasks shall have an assignee, a due date (absolute or relative, e.g. 30 days before), a status and comments, with overdue reminders. | M | Moving the event date moves relative due dates; overdue tasks appear on the dashboard. | BR-16 |
| FR-6.5 | Events shall store documents (contracts, designs, menus), each shared with the client or a vendor selectively. | S | Files up to 20 MB; virus-type checks by MIME type; sharing flags control visibility. | BR-16 |
| FR-6.6 | The system shall manage guests and RSVPs: guest groups (e.g. bride's side), plus-ones, RSVP status by form, dietary and access notes. | M | RSVP form answers update the guest record; counts by status are shown live. | BR-17 |
| FR-6.7 | The system shall manage ticket types (free or paid), price, quantity, sales window and limit per order. | M | Ticket sales stop at the quantity or the window end; sold-out types show "Sold out". | BR-18 |
| FR-6.8 | The system shall export a minute-by-minute run sheet PDF for an event day. | C | The PDF lists sessions, venues, vendors, staff and contacts in time order. | BR-16 |
| FR-6.9 | Attendees shall see in the app: their tickets with QR, the agenda, venue directions and announcements, opened from their ticket link or by entering the ticket code; no sign-in. | M | Tickets are available offline once downloaded; the agenda shows times in the event's time zone. | BR-38 |

### 4.7 Module 7: Vendors
| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-7.1 | The vendor directory shall store category, contacts, rates, documents, rating, notes and payment details (bank or bKash), with payment details encrypted and masked. | M | Payment details are visible only to Finance and Owner (BRL-15). | BR-19 |
| FR-7.2 | Planners shall book vendors per event: service, date and time, venue, amount, status (Requested, Confirmed, Delivered, Cancelled). | M | Confirmed bookings count as event costs in the profit and loss statement. | BR-19 |
| FR-7.3 | The system shall generate a purchase order PDF and send it by email or WhatsApp. | S | The PO number is unique per agency; the vendor link is included. | BR-19 |
| FR-7.4 | Vendors shall open a vendor link (no account) to confirm or decline a booking, see the schedule and venue map, and upload their invoice. | S | Link actions are recorded in the booking's timeline; uploading an invoice creates a draft bill. | BR-07, BR-19 |
| FR-7.5 | The system shall track vendor bills (payables): amount, due date, partial payments (cash, bank, bKash), and an aging view. | M | Overdue bills are highlighted; payments reduce the balance; totals match the profit and loss statement. | BR-20 |
| FR-7.6 | Agencies shall rate vendors after each event (quality, on time). | C | The average rating shows in the directory. | BR-19 |

### 4.8 Module 8: Venues, maps and routing (Google Maps)
| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-8.1 | Venues shall be found with Google Places Autocomplete and saved with name, address, coordinates, place ID, notes (gate, parking) and photos. | M | Selecting a suggestion fills the address and pin; the pin can be moved manually; the place ID is stored. | BR-26 |
| FR-8.2 | Events shall have a map showing venues, hotels and pickup points (Google Maps JavaScript in the admin and booking page, native Maps SDKs in the app). | M | All event places show with category icons; tapping one shows its notes. | BR-26 |
| FR-8.3 | Planners shall build day itineraries with several stops; the system shows the route, distance and duration for the planned departure time (traffic-aware). | M | Reordering stops recalculates within 2 seconds; the route line shows on the map. | BR-27 |
| FR-8.4 | The system shall flag consecutive sessions at different venues when the gap is shorter than the route duration plus a buffer (default 15 minutes). | M | The agenda conflict shows "Needs 48 min, has 30 min". | BR-27 |
| FR-8.5 | The system shall suggest the best stop order for pickup routes. | S | The suggested order is shown with the time saved; the planner accepts or ignores it. | BR-27 |
| FR-8.6 | The system shall manage vehicles (capacity, driver) and shuttle runs (route, departure time, stops, assigned guests), with a run sheet for each driver. | M | Assigned guests can't exceed vehicle capacity; the driver sees their runs in the app. | BR-27 |
| FR-8.7 | The app and booking page shall open turn-by-turn navigation in Google Maps for any stop or venue. | M | Tapping "Navigate" opens Google Maps (app or web) with the destination set. | BR-27 |
| FR-8.8 | Ticket and RSVP confirmations shall include the venue map and a "Get directions" link. | S | Present in emails, WhatsApp messages and the app. | BR-26 |

### 4.9 Module 9: Event-day operations
| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-9.1 | Staff shall have shifts and an on-duty switch; location is shared only while on duty, after a consent screen, with a visible indicator. | M | Going off duty stops sharing within 10 seconds; the shift end turns sharing off automatically. | BR-28, BR-38 |
| FR-9.2 | The live operations map shall show on-duty staff and drivers (updated at least every 10 seconds), shuttle progress, estimated arrival at the next stop, and last seen. | M | Position updates appear within 3 seconds of being sent; staff not seen for 2 minutes are marked "stale". | BR-28 |
| FR-9.3 | Drivers shall start runs and mark stops (arrived, departed, number boarded); runs more than 10 minutes behind schedule are flagged. | S | The ops lead is notified of a delayed run; guests on that run can be messaged in one step. | BR-28 |
| FR-9.4 | Staff shall check in guests by scanning QR tickets in the app, seeing the result within 1 second: name, ticket type, notes, or a duplicate warning. Manual search check-in is also available. | M | A valid ticket gives a green result and sound; a ticket already scanned gives orange with time and scanner; an invalid one gives red. | BR-29, BR-38 |
| FR-9.5 | Check-in shall work offline using a downloaded guest list and the event's public signing key, and sync later; the first scan wins and duplicates are flagged. | M | With the network off, 200 scans work; on reconnect all sync within 30 seconds; conflicts appear in a list. | BR-29, BR-38 |
| FR-9.6 | A check-in dashboard shall show counts by ticket type and entrance, and arrivals per 15 minutes, live. | M | Counts update within 3 seconds of a scan when online. | BR-29 |
| FR-9.7 | Staff shall log incidents with a photo, location, severity and assignee; Admins are notified. | S | High-severity incidents send a push notification to Admins immediately. | BR-30 |
| FR-9.8 | Admins shall broadcast push messages to all or selected on-duty staff. | S | Delivered to online devices within 5 seconds. | BR-30 |

### 4.10 Module 10: Payments
| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-10.1 | Agencies shall connect payment providers: Stripe Connect (Standard account onboarding) and/or SSLCommerz (store ID and password, checked by a test call). | M | Status shows Not connected → Pending → Active; credentials are stored encrypted; only Owners can change them. | BR-21 |
| FR-10.2 | The system shall issue invoices from the quote's payment schedule or manually: sequential numbers (BRL-09), due date, lines, VAT, partial payments, and statuses Draft, Sent, Partially paid, Paid, Overdue, Void. | M | Paying the full amount moves to Paid; a voided invoice keeps its number and can't be paid. | BR-21 |
| FR-10.3 | Invoices shall be payable online through the provider's hosted checkout; a webhook or IPN confirms the payment and a receipt is emailed. | M | The same webhook delivered twice records one payment; a payment that fails leaves the invoice unpaid. | BR-21 |
| FR-10.4 | Finance shall record offline payments (cash, bank transfer, personal bKash) with proof, and verify payments reported by clients. | M | An offline payment needs a method and date; unverified reports don't count toward paid totals. | BR-22 |
| FR-10.5 | Ticket checkout shall hold seats for 10 minutes, take payment, and issue tickets with signed QR codes by email, WhatsApp and the app. | M | Two buyers can't get the last seat; an expired hold releases seats within 1 minute; tickets are issued within 30 seconds of payment. | BR-18 |
| FR-10.6 | The system shall support promo codes (percent or fixed amount, usage limits, dates, specific ticket types). | S | An invalid or used-up code shows a clear message; the discount is shown on the order. | BR-18 |
| FR-10.7 | Finance or Owner shall refund fully or partly through the provider's API, within the refund terms; refunded tickets are voided and the payer notified. | M | Refunding more than was paid is impossible; refund status follows the provider's webhook; the ledger shows the refund. | BR-22 |
| FR-10.8 | The payments ledger shall list all money in and out (payments, refunds, provider fees, net) by event, client and provider. | M | Ledger totals equal the sum of invoice payments minus refunds. | BR-22 |
| FR-10.9 | A daily reconciliation job shall compare provider records with Rally and list mismatches for Finance. | S | A payment present at the provider but missing in Rally is listed the next morning, with a one-click fix. | BR-22 |
| FR-10.10 | The system shall send overdue invoice reminders on a configurable schedule (default 1, 3 and 7 days after due) by email and WhatsApp. | S | Reminders stop as soon as the invoice is paid or voided. | BR-21 |

### 4.11 Module 11: Expenses and profit
| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-11.1 | Users shall record expenses: amount, currency, category (budget line), vendor (optional), who paid (agency or a staff member), date, receipt photo (camera in the app, even offline) and notes. | M | An expense created offline syncs once and only once; receipts are compressed to ≤ 1 MB. | BR-23, BR-38 |
| FR-11.2 | Expenses shall follow approval rules by role limits (BRL-07): Submitted → Approved or Rejected (with comment) → Paid or Reimbursed. | M | Nobody approves their own expense above their limit; rejected expenses can be edited and resubmitted. | BR-23 |
| FR-11.3 | Events shall have budgets per category, with alerts at 80% and 100% and a budget-vs-actual chart. | M | Crossing 80% sends one alert to the planner and Finance; the chart matches the ledger. | BR-24 |
| FR-11.4 | The system shall track reimbursements owed to staff who paid personally, and suggest the fewest transfers to settle up. | S | For any set of balances, the suggested transfers settle every balance to zero, with at most n − 1 transfers. | BR-23 |
| FR-11.5 | Expenses can be split across events, or marked as rebillable to the client, which adds them to the next invoice. | S | Split parts add up exactly to the total (remainders go to the first part); rebillable items appear on the draft invoice. | BR-23 |
| FR-11.6 | Each event shall have a profit and loss statement: revenue (invoiced and collected), costs (vendor bookings, bills and expenses), gross margin and margin %, compared with the quote estimate. | M | Figures match the ledger; closing the event locks them (BRL-14). | BR-24 |
| FR-11.7 | Amounts shall keep the original currency, the exchange rate on the document date, and the base-currency amount. | S | Reports in the base currency use the stored rates; changing today's rate doesn't change past documents. | BR-25 |
| FR-11.8 | The system could read amount and date from receipt photos automatically. | C | Suggested values can be accepted or corrected. | BR-23 |

### 4.12 Module 12: Marketing on Meta
| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-12.1 | Agencies shall connect their Meta assets (Pages, ad accounts, Pixel) with Facebook Login for Business. | S | Connected assets are listed with permission status; disconnecting removes the tokens. | BR-32 |
| FR-12.2 | Public forms and the booking page shall fire the Meta Pixel (only after consent), and the server shall send matching Conversions API events (Lead, CompleteRegistration, InitiateCheckout, Purchase) with the same event ID for deduplication and hashed customer data. | S | Meta's Test Events tool shows the browser and server events deduplicated; no Pixel fires before consent. | BR-32 |
| FR-12.3 | The system shall sync ad insights daily (campaign, ad set and ad: spend, impressions, reach, clicks, leads, cost per lead) and link them to Rally forms and events by UTM tags and Lead Ads form IDs. | S | Yesterday's spend appears by 07:00 in the agency's time zone; unlinked campaigns are listed for mapping. | BR-33 |
| FR-12.4 | An ROI report shall show cost per lead, cost per booked client, and the revenue and margin from bookings sourced from campaigns. | S | Numbers match the inbox and profit and loss data for the chosen dates. | BR-33 |
| FR-12.5 | The system could create a Lead Ads instant form from a Rally form and a paused campaign draft, with a link to finish it in Ads Manager. | C | The campaign is always created with status PAUSED; nothing is spent until the agency starts it. | BR-34 |
| FR-12.6 | The system could post an event announcement to the connected Facebook Page, now or scheduled. | C | The post appears on the Page with the registration link and image. | BR-34 |
| FR-12.7 | The system could prepare a Facebook Event kit: a ready-to-paste description, a 1920×1005 cover image and the registration link. Meta's API no longer allows creating Facebook Events. | C | The kit can be copied and the image downloaded in one click. | BR-34 |

### 4.13 Module 13: Communications
| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-13.1 | The system shall send messages by email and push (Must), WhatsApp (Should) and SMS through a pluggable provider (Could). | M | Each message records channel, status (queued, sent, delivered, read, failed) and the error if any. | BR-31 |
| FR-13.2 | Agencies shall manage message templates with variables; WhatsApp templates are submitted to Meta and their approval status tracked. | S | A rejected template shows Meta's reason; only approved templates can be used outside the 24-hour window. | BR-31 |
| FR-13.3 | Admins and planners shall send announcements to audiences (all guests, a ticket type, a shuttle group, staff), now or scheduled, with delivery stats. | M | Scheduled announcements go within 1 minute of their time; stats show delivered and failed counts. | BR-31 |
| FR-13.4 | The system shall send automatic reminders: event (1 day before), shuttle departure (30 minutes before), invoice due, task due. | S | Reminders respect the recipient's channel consent and quiet hours (22:00–08:00, except shuttle reminders). | BR-31 |
| FR-13.5 | The system shall record WhatsApp opt-in and honour opt-out (STOP keyword, unsubscribe link) immediately. | M | After STOP, no template messages go to that number; an attempt is blocked and logged. | BR-31 |
| FR-13.6 | Users shall set notification preferences per channel and type. | S | Turning off email for "new lead" stops those emails but keeps push. | BR-31 |

### 4.14 Module 14: Reports, audit and demo
| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-14.1 | The dashboard shall show pipeline value, upcoming events, overdue invoices, today's tasks, cash collected this month and median reply time. | M | It loads in under 1.5 s with 2 years of data for an agency of Business size. | BR-35 |
| FR-14.2 | Reports shall cover: lead sources and conversion funnel, revenue and margin by event type and month, vendor spend, attendance and no-shows, staff workload. | S | Every report can be filtered by date range and event type. | BR-35 |
| FR-14.3 | Reports shall export as PDF and CSV, and a monthly summary can be emailed automatically. | S | The PDF matches the on-screen numbers. | BR-35 |
| FR-14.4 | The audit log shall record who did what and when (entity, action, a before-and-after summary, IP), with filters and export, kept for 1 year. | M | Changes to money, permissions, integrations and closed events are always logged; log entries can't be edited. | BR-36 |
| FR-14.5 | A public demo agency shall allow one-click sign-in as different roles; outbound messages, real payments and ad actions are blocked; data resets nightly. | M | Blocked actions explain why; the reset finishes within 5 minutes and nobody is left signed in to deleted data. | BR-37 |
| FR-14.6 | Global search (Ctrl/⌘-K) shall find leads, clients, events, vendors and invoices. | S | Results appear within 300 ms for 50,000 records. | BR-35 |

### 4.15 Module 15: Agency storefront (browse and book)
Each agency gets a public site where customers browse what it offers and book in a few taps. The site looks and works like the agency's kind of business: a tour company shows departures, day-by-day itineraries and routes; a wedding planner shows packages and décor; a conference organiser shows agendas and tickets.

| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-15.1 | Each agency shall have a public storefront at `{agency}.rally.app` (or its custom domain, FR-1.7) listing its published offers, grouped by event type, with search and simple filters (type, date, price, place). | M | It works without sign-in; it loads with LCP ≤ 2.5 s on slow 4G; only published offers show. | BR-40 |
| FR-15.2 | An offer shall be one of these event types, each with its own layout: **Tour** (departure dates, seats left, day-by-day itinerary, route map, hotels, inclusions and exclusions, pickup points), **Wedding and family events** (packages, décor and venue gallery, menu, what's included), **Corporate and conference** (agenda, speakers, venue, ticket types), **Concert and show** (date, line-up, seat or ticket types), and **Custom** (free sections). | M | Choosing the type sets the sections and layout; the agency can hide sections it doesn't use. | BR-40, BR-41 |
| FR-15.3 | Every offer shall have a photo and video gallery: cover image, up to 40 photos and YouTube or Facebook video links, shown full screen with swipe on phones. | M | Images are resized to several sizes and served lazily; the first image shows in under 1 s on 4G. | BR-40 |
| FR-15.4 | The offer page shall show every detail the customer needs to decide: price per person or per package, what's included, dates and seats or availability, place on a map, policies (cancellation, payment schedule), and reviews if the agency adds them. | M | Sold-out dates show "Sold out"; prices show in the agency's currency. | BR-40 |
| FR-15.5 | Customers shall book from the offer page in one short form: date or departure, number of people, name, phone and optional note; then pay the deposit online or choose "Pay later". No account, sign-in or code. | M | Booking takes under 60 seconds on a phone; the agency sees it in the inbox at once; the customer gets their booking page link (FR-5.1) by WhatsApp or email. | BR-40, BR-07 |
| FR-15.6 | Seats for tour departures and ticketed events shall be held for 15 minutes while the customer pays, and released if they don't. | M | Two customers can't take the last seat; an unpaid hold frees the seat after 15 minutes. | BR-40 |
| FR-15.7 | The agency shall choose its business type at sign-up (tours, weddings, corporate, concerts or mixed), which sets the storefront's default layout, sample offers and words (for example "departure" for tours, "package" for weddings). | S | Changing the business type later keeps existing offers. | BR-41 |
| FR-15.8 | The storefront and every offer shall share well on WhatsApp and Facebook: title, image and price in the link preview, and a "Share on WhatsApp" button. | S | Previews show image, title and price in WhatsApp and Facebook. | BR-40 |
| FR-15.9 | Each offer shall also be shown in the app's client mode, so customers with the app can browse and book there too. | C | Booking in the app creates the same booking and booking page. | BR-40 |

### 4.16 Module 16: AI help
A model prepares drafts; a person checks each one. AI is off unless the environment has a provider's key. Setup, privacy and limits are in [AI.md](AI.md).

| ID | Requirement | Pri | Acceptance criteria | BR |
|---|---|---|---|---|
| FR-16.1 | The team shall turn a client's pasted message (Bangla, English or a mix) into an enquiry and a quote to check. | S | Only the agency's own catalogue items are suggested, at catalogue prices; wishes that aren't in the catalogue are listed; nothing is saved before the person confirms. | BR-42 |
| FR-16.2 | The team shall get a drafted reply to an enquiry, in Bangla or English. | S | The draft can be edited and opened in WhatsApp; Rally never sends it; phone, email and staff notes don't reach the provider. | BR-42 |
| FR-16.3 | The team shall fill in an expense from a photo of the receipt. | S | Payee, amount, date and method are filled in to check; a receipt in another currency leaves the amount empty. | BR-42 |
| FR-16.4 | The team shall ask about events, quotes, enquiries and payments in plain words. | S | The AI only picks the report; figures come from records the person may already see; the page shows how the question was understood. | BR-42 |
| FR-16.5 | AI help shall keep to a daily limit per agency and never log prompts or answers. | S | Past the limit the person gets a clear message; no client detail appears in logs or errors. | BR-42 |
| FR-16.6 | The team shall speak a request, in Bangla or English, instead of typing it. | S | The words appear in the message box to correct; the recording isn't kept; closing the window releases the microphone and sends nothing. | BR-42 |

## 5. Screen inventory and main flows

### 5.1 Web admin
| Screen | Purpose | Key elements | FR |
|---|---|---|---|
| Sign in / sign up / email code | Access | Email, Google, optional email code step, trial sign-up | 1.1, 2.1, 2.2, 2.6 |
| Dashboard | Daily overview | KPI tiles, needs-reply list, today's tasks, upcoming events, overdue invoices | 14.1 |
| Inbox | All enquiries and conversations | Channel filters, list, conversation pane, composer with 24-hour window timer, template picker | 3.8, 3.11, 3.18 |
| Pipeline | Sales stages | Kanban board, value per stage, lost reasons | 3.12 |
| Lead detail | One lead | Timeline, notes, reminders, convert buttons | 3.13, 3.16 |
| Forms | Build and share | Builder, logic, settings, share panel (link, QR, WhatsApp), analytics, versions | 3.1–3.7 |
| Clients | Client records | List, detail with history and revenue | 4.1 |
| Catalogue | Items and packages | Price, cost, markup, vendor | 4.2 |
| Quote builder | Price an event | Sections, lines, guest count, margin panel, send dialog, versions | 4.3–4.8 |
| Events list and calendar | All events | Calendar and list, status filters | 6.1 |
| Event workspace: Overview | Event summary | Status, client, budget, team, key dates | 6.1 |
| Event workspace: Agenda | Timeline | Days × venues grid, conflicts | 6.3, 8.4 |
| Event workspace: Tasks | Checklist | Relative dates, assignees | 6.4 |
| Event workspace: Guests and tickets | People | Guest groups, RSVPs, ticket types, orders, promo codes | 6.6, 6.7, 10.5, 10.6 |
| Event workspace: Vendors | Bookings | Bookings, POs, bills | 7.2–7.5 |
| Event workspace: Logistics | Map | Venues, itineraries, shuttles, route optimisation | 8.1–8.6 |
| Event workspace: Live ops | Event day | Live map, runs and estimated arrivals, check-in counters, incidents, broadcast | 9.2, 9.3, 9.6–9.8 |
| Event workspace: Money | Finance for the event | Invoices, payments, expenses, budget vs actual, P&L | 10.2, 11.1–11.6 |
| Event workspace: Documents and messages | Files and the client thread | Sharing flags | 5.6, 6.5 |
| Vendors | Directory | Categories, ratings, payment details (masked) | 7.1, 7.6 |
| Finance | Money across all events | Invoices, ledger, reconciliation, reimbursements and settle-up | 10.8, 10.9, 11.4 |
| Marketing | Meta | Connections, ROI report, ad drafts, Page posts, Facebook Event kit | 12.1–12.7 |
| Messages | Outbound | Templates, announcements, delivery stats | 13.2, 13.3 |
| Reports | Analysis | Report list, filters, exports | 14.2, 14.3 |
| Settings | Agency settings | Profile, branding, domain, team (members, invites, several roles each, event access), roles and permissions editor, payment providers, integrations, billing, notifications, audit log, export | 1.3–1.9, 2.3–2.7, 2.10, 10.1, 14.4 |
| My account | The signed-in user | Profile, language, two-step sign-in by email (on or off), trusted devices, active sessions | 2.6, 2.7 |

**Navigation map**
```mermaid
flowchart LR
  login["Sign in"] --> dash["Dashboard"]
  dash --> inbox["Inbox"]
  dash --> pipe["Pipeline"]
  dash --> forms["Forms"]
  dash --> clients["Clients"]
  dash --> quotes["Quotes"]
  dash --> events["Events"]
  dash --> vendors["Vendors"]
  dash --> finance["Finance"]
  dash --> mkt["Marketing"]
  dash --> reports["Reports"]
  dash --> settings["Settings"]
  inbox --> lead["Lead detail"]
  pipe --> lead
  lead --> quotes
  quotes --> qb["Quote builder"]
  events --> ws["Event workspace"]
  ws --> t1["Overview"]
  ws --> t2["Agenda"]
  ws --> t3["Tasks"]
  ws --> t4["Guests and tickets"]
  ws --> t5["Vendors"]
  ws --> t6["Logistics map"]
  ws --> t7["Live ops"]
  ws --> t8["Money and P and L"]
  ws --> t9["Documents and messages"]
```

### 5.2 Booking page, public forms and links
| Screen | Users | Purpose | FR |
|---|---|---|---|
| Storefront home | Anyone | The agency's offers by event type, search and filters | 15.1, 15.7 |
| Offer page: tour | Anyone | Gallery, departures and seats, day-by-day itinerary, route map, hotels, inclusions, price, Book | 15.2–15.4 |
| Offer page: wedding package | Anyone | Gallery, packages, what's included, menu, Book or Ask | 15.2–15.4 |
| Offer page: conference or show | Anyone | Gallery, agenda or line-up, venue, ticket types, Book | 15.2–15.4 |
| Book | Anyone | Date, people, name, phone, note; pay deposit or pay later | 15.5, 15.6 |
| Public form | Anyone | Enquiry, registration, RSVP; optional payment step; no code | 3.1–3.4, 3.6 |
| Form success / ticket confirmation | Guest | Next steps, add to calendar, directions, share | 8.8, 10.5 |
| Ticket checkout | Guest | Ticket types, promo code, hold timer, pay | 10.5, 10.6 |
| Booking page | Client | One page: event and progress, what needs you, quote (accept or ask for changes), payments (pay), approvals, plan and documents, WhatsApp and call buttons | 2.8, 5.1–5.6 |
| Pay | Client | Chosen invoice: bKash, Nagad, card or "I paid in cash or by bank" | 5.3 |
| Vendor booking | Vendor | Confirm or decline, schedule, map, upload invoice | 7.4 |

```mermaid
flowchart TD
  link["Link opened in WhatsApp<br/>or Facebook"] --> kind{"Which link?"}
  kind -->|Storefront| sf["Storefront"] --> offer["Offer page<br/>gallery and details"] --> book["Book: date, people,<br/>name, phone"] --> page
  kind -->|Form| form["Public form"]
  form --> pay{"Payment step?"}
  pay -->|Yes| checkout["Ticket checkout"]
  pay -->|No| done["Success page"]
  checkout --> done
  kind -->|Booking| page["Booking page<br/>no sign-in"]
  page --> acc["Accept quote"]
  page --> paynow["Pay"]
  page --> appr["Approve"]
  page --> wa["WhatsApp the planner"]
  kind -->|Vendor| vb["Vendor booking"]
```

### 5.4 Platform console (Rally team)
| Screen | Users | Purpose | FR |
|---|---|---|---|
| Console sign-in | Super-admin | Email and password, then an email code (always) | 1.10 |
| Overview | Super-admin | Agencies by status, trials ending, MRR, failed payments, signups, service health | 1.11 |
| Agencies | Super-admin | Search and filter agencies by plan, status and usage | 1.8 |
| Agency detail | Super-admin | Plan, usage against limits, team, billing history, notes, support access, suspend or restore | 1.8, 1.13 |
| Plans and prices | Platform owner | Edit plans, prices, limits and features | 1.12 |
| Billing | Finance ops | Subscription invoices and payments, retries, credits, annual SSLCommerz invoices | 1.13 |
| Feature flags and announcements | Platform owner, Support | Flags per plan or agency; maintenance banners | 1.8, 1.14 |
| Services | Super-admin | Each service's health, version, error rate and queue depth | 1.11 |
| Audit log | Super-admin | Every console action, filterable | 1.8 |
| Platform team | Platform owner | Rally staff and their platform roles | 1.10 |

### 5.3 Mobile app
| Screen | Mode | Purpose | FR |
|---|---|---|---|
| Choose mode | All | Event staff, client or attendee | 2.1, 2.8, 6.9 |
| Sign in | Staff | Email, Google or invite code; email code only if the user turned it on | 2.1, 2.6 |
| Open my booking | Client | Opened from the booking link or by scanning the booking QR; no sign-in | 2.8, 5.8 |
| My booking | Client | The booking page in the app: progress, what needs you, quote, payments, approvals, plan | 5.1–5.6, 5.8 |
| Pay | Client | Pay an invoice with bKash, Nagad or card | 5.3 |
| My events | Staff, Attendee | Assigned events (staff) or tickets (attendee) | 6.9 |
| Run sheet | Staff | Today's sessions, tasks, contacts | 6.8 |
| Scanner | Staff | QR scan, result, manual search, offline badge, sync status | 9.4, 9.5 |
| Duty and location | Staff | On-duty switch, consent, indicator | 9.1 |
| Driver runs | Staff (driver) | Runs, stops, navigate, arrived and departed, boarded count | 8.6, 8.7, 9.3 |
| Add expense | Staff | Camera receipt, amount, category, offline queue | 11.1 |
| Incident | Staff | Photo, severity, location | 9.7 |
| Ticket | Attendee | QR, ticket details, works offline | 6.9 |
| Agenda | Attendee | Sessions by day | 6.9 |
| Directions | Attendee | Venue map, navigate, my shuttle | 8.7, 8.8 |
| Announcements | All | Push inbox | 9.8, 13.3 |

```mermaid
flowchart TD
  start["Open app or a link"] --> mode{"Mode"}
  mode -->|Staff| auth["Sign in"]
  auth --> sevents["My events"]
  mode -->|Client| cb["My booking<br/>from the link, no sign-in"]
  cb --> cpay["Pay"]
  cb --> cappr["Approve"]
  mode -->|Attendee| aevents["My tickets<br/>from the ticket link"]
  sevents --> run["Run sheet"]
  sevents --> scan["Scanner"]
  sevents --> duty["Duty and location"]
  sevents --> drv["Driver runs"]
  sevents --> exp["Add expense"]
  sevents --> inc["Incident"]
  aevents --> tk["Ticket QR"]
  aevents --> ag["Agenda"]
  aevents --> dir["Directions"]
  aevents --> ann["Announcements"]
```

## 6. External interface requirements

### 6.1 User interfaces
- **Look (decided 2026-12-12, see [design/README.md](design/README.md)):** a blend of two themes. *Operations* for staff tools (admin and the staff app) and *Celebration* for client and guest screens (booking page, forms, checkout, client and attendee app).
- **Admin:** the *Operations* theme, a distinctive "field operations" look (paper-white surfaces, transit-map route lines, signal colours for status, softened with 12 px corners), not a generic dashboard template. Keyboard shortcuts for the inbox and global search. Responsive down to tablet width.
- **Booking page and forms:** the *Celebration* theme; plain and short, with few options; mobile first; large touch targets (at least 44 px); the agency's brand colours; Bangla and English switch.
- **Platform console:** the *Operations* theme with a dark red top bar, so Rally staff always know they are in the platform console.
- **App:** *Operations* in staff mode and *Celebration* in client and attendee modes; Material 3 on Android and the same Compose design on iOS; high-contrast scanner screens readable in sunlight; works one-handed.

### 6.2 Software interfaces
| System | Used for | Protocol and auth | Failure handling |
|---|---|---|---|
| Google Maps Platform (Maps JS, Maps SDK for Android and iOS, Places API (New), Geocoding API, Routes API) | Maps, venue search, routes, travel times | HTTPS REST and SDKs; API keys restricted per platform | Cached results; "route unavailable" state; never blocks saving |
| Stripe (Billing, Connect, Checkout, PaymentSheet) | Subscriptions; agency card payments | HTTPS REST, secret key; Connect account header; signed webhooks | Retries with idempotency keys; reconciliation |
| SSLCommerz (Session, IPN, Validation, Refund APIs) | Local cards, bKash, Nagad | HTTPS; store ID and password per agency; IPN plus server-side validation | Validate every IPN; reconciliation |
| WhatsApp Business Cloud API | Messages, templates, Flows | HTTPS Graph API, bearer token; webhooks signed with `X-Hub-Signature-256` | Queue and retry; window rules enforced before sending |
| Meta Graph API (Pages, Lead Ads, Messenger) | Leads, messages, posts | Page tokens through Facebook Login for Business; signed webhooks | Backfill on reconnect; retry |
| Meta Marketing API and Conversions API | Insights, ad drafts, conversion events | User or system-user tokens; HTTPS | Queue, retry, drop after 7 days (CAPI time limit) |
| Brevo (email) | Transactional email | HTTPS API key | Retry; log failures |
| Firebase Cloud Messaging and APNs | Push | Service account / APNs key | Remove invalid device tokens |
| Exchange rates (open.er-api.com) | Daily BDT and USD rates | HTTPS, no key | Keep last good rate; manual override |
| Cloudflare Turnstile | Bot checks on forms | Site key and secret | Allow a soft fallback with stricter rate limits |
| Cloudflare R2 (S3-compatible) | Files | Signed URLs | Retry uploads from the client |
| Datadog (OTLP intake, Browser RUM and Logs, Kotlin Multiplatform SDK) | Traces, logs, metrics, real-user monitoring, dashboards, SLOs | HTTPS; API key on the server, public client tokens in web and app | Telemetry is sent in the background and dropped when it can't be delivered; never blocks a request; switchable to another OTLP backend or off |
| Sentry | Errors for the API, admin and booking page | HTTPS; DSN; auth token in CI for source maps | Buffered and dropped on failure; never blocks a request |
| Firebase Crashlytics | App crashes and non-fatal errors | Firebase SDKs with the project config files | Stored on the device and sent on the next launch |
| Better Stack Uptime | Uptime checks, heartbeats, status page | HTTPS checks from outside; heartbeat URLs called by jobs | A failed heartbeat call is logged and does not fail the job |

### 6.3 Communication interfaces
- HTTPS (TLS 1.2+) for all traffic; HSTS on web surfaces.
- WebSocket (Socket.IO) for real-time updates, falling back to long-polling.
- Webhooks: inbound from Stripe, SSLCommerz and Meta; always verified, acknowledged fast and processed from a queue.

### 6.4 Hardware interfaces
The phone camera (QR scanning, receipts), GPS (location while on duty) and notifications. Badge printers are a later phase.

## 7. Non-functional requirements
| ID | Category | Requirement | How it's measured |
|---|---|---|---|
| NFR-01 | Tenant isolation | No user can read or change another agency's data through any API, socket, file URL, export or job. | Automated cross-tenant suite for every endpoint and socket event (TEST-PLAN §9.1); zero failures to release. |
| NFR-02 | Performance | API p95 ≤ 300 ms for reads and ≤ 600 ms for writes at 50 requests per second; form pages LCP ≤ 2.5 s on slow 4G; check-in result ≤ 1 s online and ≤ 300 ms offline; live location delay ≤ 3 s. | k6 load tests in CI (nightly); Lighthouse CI; app timing logs. |
| NFR-03 | Capacity | 100 agencies, 20,000 leads a month in total, 2,000 guests checked in within 1 hour at one event with 6 scanners. | k6 scenario `checkin-peak`. |
| NFR-04 | Availability | Paid production target 99.5% a month. The free-tier demo is best effort, with a cold-start screen. | Uptime monitor. |
| NFR-05 | Reliability and data integrity | No lost or double-counted payment: every webhook is processed idempotently; money is stored as integers in minor units; database backups daily (RPO 24 h, RTO 4 h). | Webhook replay tests; restore drill each quarter. |
| NFR-06 | Security | OWASP ASVS level 2: argon2id password hashing; secrets and payment details encrypted at the application level; signed, expiring file URLs; rate limits; security headers and CSP; dependency and secret scanning. | ZAP baseline, CodeQL, gitleaks in CI; checklist review. |
| NFR-07 | Privacy | Collect only what is needed; agencies can export and delete; location history kept 30 days; consent recorded for messaging and the Pixel; follow GDPR-style principles and Bangladesh's data protection rules as they come into force. | Data retention jobs tested; privacy policy reviewed. |
| NFR-08 | Accessibility | WCAG 2.2 AA for the booking page, forms and admin; app screen-reader labels. | axe checks in feature tests; manual screen-reader pass each release. |
| NFR-09 | Usability | A new planner can build and send a quote within 10 minutes after a 30-minute onboarding; a guest finishes a 6-field form in under 60 seconds. | Usability sessions with 5 users per role. |
| NFR-10 | Localisation | Every user-facing string in Bangla and English; BDT (৳) and USD formatting; dates and times in the event's time zone; Bangla digits optional. | Missing-translation check in CI. |
| NFR-11 | Offline | The app works offline for check-in, expense capture, run sheets and tickets; queued actions sync without duplicates. | Maestro flows with the network off. |
| NFR-12 | Compatibility | Browsers and devices as in §2.4. | Playwright projects for Chromium, WebKit and a mobile viewport; app tests on the oldest supported OS versions. |
| NFR-13 | Maintainability | TypeScript strict mode; shared zod contracts; ≥ 80% line coverage on domain and service code; architecture decisions recorded as ADRs. | CI coverage gate. |
| NFR-14 | Observability | Structured JSON logs with request, trace, tenant and user IDs and no personal data; distributed traces from the web and app through the gateway and every service to jobs; error tracking for the API, admin and booking page; real-user monitoring of page and screen speed; health and readiness endpoints; uptime checks and heartbeats for scheduled jobs; dashboards, SLOs and alerts for failed webhooks, jobs, payments and quotas. The monitoring backend can be switched or turned off by configuration. | Redaction and trace-propagation tests in CI; an alert drill before each release (TDD §23.10). |
| NFR-15 | Compliance | PCI DSS SAQ-A scope (no card data); Meta Platform and WhatsApp Business policies; Google Maps Platform terms. | Review before each major release. |
| NFR-16 | Mobile stability | Crash-free users ≥ 99.5% and Android ANR rate below 0.47% per release; every crash report has a readable Kotlin or Swift stack trace on both platforms. | Crashlytics for crash-free users; Datadog RUM for ANRs; a forced test crash from the debug menu before each release. |
| NFR-17 | Service independence | Each service builds, tests and deploys on its own, owns its data, and talks to others only through its API or events. When one service is down, only its features stop: for example, if marketing is down, bookings and payments still work. | Contract tests in CI; a chaos test stops each service in the Compose stack and checks the others still pass their smoke tests. |

## 8. Data requirements

### 8.1 Main data
The full entity model is in [TDD §6](TDD.md#6-data-design). The main groups:
- **Tenancy:** agency, subscription, user, membership, invite, session, connected provider account, domain, audit log.
- **Leads:** form, form version, submission, contact, lead, conversation, message, lead activity.
- **Sales and money:** client, catalogue item, quote, quote line, invoice, invoice line, payment, refund, webhook event.
- **Events:** event, agenda item, task, guest, ticket type, order, ticket, check-in, document.
- **Vendors and costs:** vendor, vendor booking, vendor bill, budget line, expense, reimbursement.
- **Logistics:** venue, itinerary, stop, vehicle, shuttle run, shift, location track, incident.
- **Marketing:** Meta connection, campaign statistics, conversion event log.

### 8.2 Data classification
| Class | Examples | Rules |
|---|---|---|
| Public | Published form questions, agency branding | Can be cached by CDNs |
| Internal | Events, agendas, vendors | Tenant-scoped; HTTPS |
| Personal | Names, phones, emails, guest lists, location | Tenant-scoped; minimal sharing; export and delete supported |
| Restricted | Provider credentials, tokens, vendor payment details, sign-in codes | Encrypted at application level; never logged; Owner or Finance only |

### 8.3 Retention
| Data | Kept for |
|---|---|
| Leads with no activity | 2 years, then anonymised |
| Location history | 30 days |
| Webhook payloads | 90 days |
| Audit log | 1 year |
| Financial records (invoices, payments, expenses) | 6 years or until the agency deletes its account (agencies are told to keep their own exports for tax) |
| Deleted agency | 30 days after closure, then permanently deleted |
| Backups | 7 days rolling |

## 9. Traceability matrix (BR → FR)
| BR | Functional requirements |
|---|---|
| BR-01 | FR-1.1, FR-1.4, FR-1.15 |
| BR-02 | FR-1.2, FR-1.3, FR-1.4, FR-1.5, FR-1.12, FR-1.13 |
| BR-03 | FR-1.6, FR-1.7 |
| BR-04 | FR-1.8, FR-1.10, FR-1.11, FR-1.12, FR-1.13, FR-1.14, NFR-14 |
| BR-05 | FR-1.9, NFR-01 |
| BR-06 | FR-2.1, FR-2.2, FR-2.3, FR-2.4, FR-2.5, FR-2.6, FR-2.7, FR-2.9, FR-2.10 |
| BR-07 | FR-2.8, FR-7.4 |
| BR-08 | FR-3.7, FR-3.8, FR-3.9, FR-3.10, FR-3.11 |
| BR-09 | FR-3.1, FR-3.2, FR-3.3, FR-3.4, FR-3.6, FR-3.7 |
| BR-10 | FR-3.12, FR-3.13, FR-3.15, FR-3.18 |
| BR-11 | FR-3.14, FR-3.16, FR-3.17 |
| BR-12 | FR-4.2, FR-4.3, FR-4.4, FR-4.5 |
| BR-13 | FR-4.6, FR-4.7, FR-4.8, FR-5.2, FR-5.3 |
| BR-14 | FR-2.8, FR-5.1, FR-5.4, FR-5.5, FR-5.6, FR-5.8 |
| BR-15 | FR-4.1 |
| BR-16 | FR-6.1, FR-6.2, FR-6.3, FR-6.4, FR-6.5, FR-6.8 |
| BR-17 | FR-6.6 |
| BR-18 | FR-6.7, FR-10.5, FR-10.6 |
| BR-19 | FR-7.1, FR-7.2, FR-7.3, FR-7.4, FR-7.6 |
| BR-20 | FR-7.5 |
| BR-21 | FR-5.3, FR-10.1, FR-10.2, FR-10.3, FR-10.10 |
| BR-22 | FR-10.4, FR-10.7, FR-10.8, FR-10.9 |
| BR-23 | FR-11.1, FR-11.2, FR-11.4, FR-11.5, FR-11.8 |
| BR-24 | FR-11.3, FR-11.6 |
| BR-25 | FR-11.7, NFR-10 |
| BR-26 | FR-8.1, FR-8.2, FR-8.8 |
| BR-27 | FR-8.3, FR-8.4, FR-8.5, FR-8.6, FR-8.7 |
| BR-28 | FR-9.1, FR-9.2, FR-9.3 |
| BR-29 | FR-9.4, FR-9.5, FR-9.6 |
| BR-30 | FR-9.7, FR-9.8 |
| BR-31 | FR-13.1, FR-13.2, FR-13.3, FR-13.4, FR-13.5, FR-13.6 |
| BR-32 | FR-12.1, FR-12.2 |
| BR-33 | FR-12.3, FR-12.4 |
| BR-34 | FR-12.5, FR-12.6, FR-12.7 |
| BR-35 | FR-14.1, FR-14.2, FR-14.3, FR-14.6 |
| BR-36 | FR-14.4 |
| BR-37 | FR-14.5 |
| BR-38 | FR-6.9, FR-9.1, FR-9.4, FR-9.5, FR-11.1, NFR-16 |
| BR-39 | NFR-10 |
| BR-40 | FR-15.1, FR-15.2, FR-15.3, FR-15.4, FR-15.5, FR-15.6, FR-15.8, FR-15.9 |
| BR-41 | FR-15.2, FR-15.7 |
| BR-42 | FR-16.1, FR-16.2, FR-16.3, FR-16.4, FR-16.5, FR-16.6 |

## 10. Acceptance test scenarios
End-to-end scenarios that prove version 1.0. Each becomes one or more feature files (see the [test plan](TEST-PLAN.md#7-feature-catalogue)).

| ID | Scenario | Covers |
|---|---|---|
| AT-01 | An agency signs up, completes onboarding, and upgrades from trial to Pro by card. | FR-1.1–FR-1.4 |
| AT-02 | A guest opens a form link inside the WhatsApp browser on a phone and submits without any code; the lead appears in the inbox in real time. | FR-3.4, FR-3.6, FR-3.11 |
| AT-03 | A client completes a WhatsApp Flow enquiry; the planner replies inside the 24-hour window, then only templates are allowed after it closes. | FR-3.7, FR-3.8, FR-13.2 |
| AT-04 | A Lead Ads test lead arrives through the webhook, is detected as a duplicate of an existing contact, and is merged. | FR-3.9, FR-3.14 |
| AT-05 | Lead → client → quote with packages → low-margin approval → sent → client requests changes → v2 accepted → event, budget and deposit invoice created. | FR-3.16, FR-4.3–FR-4.7 |
| AT-06 | The client pays the deposit through SSLCommerz (sandbox) and Stripe (test); duplicate webhooks don't double-count; the event becomes Confirmed. | FR-5.3, FR-10.3, FR-6.1 |
| AT-07 | Two guests race for the last paid ticket; one gets it, and the other's hold expires and is released. | FR-10.5 |
| AT-08 | Vendor booked → PO sent → vendor confirms by link → uploads invoice → Finance pays the bill → profit and loss updates. | FR-7.2–FR-7.5, FR-11.6 |
| AT-09 | Staff submit expenses offline; one is above the limit and needs approval; budget alert at 80%; settle-up suggests transfers. | FR-11.1–FR-11.4 |
| AT-10 | Itinerary with a too-short gap is flagged; stop order is optimised; a shuttle run is tracked live with a delay alert. | FR-8.3–FR-8.6, FR-9.2, FR-9.3 |
| AT-11 | Two scanners check in guests offline, one duplicate scan, then sync; dashboard counts are correct. | FR-9.4–FR-9.6 |
| AT-12 | A user of agency A tries to reach every type of agency B resource and is refused each time. | NFR-01, FR-2.4 |
| AT-13 | Conversion events show as deduplicated in Meta Test Events; the ROI report links spend to booked clients. | FR-12.2–FR-12.4 |
| AT-17 | On a tour agency's storefront, a customer opens a tour, swipes the gallery, picks a departure for 2 people and pays the deposit; the last seats can't be double-booked; the agency sees the booking in the inbox. | FR-15.1–FR-15.6 |
| AT-15 | A client opens the booking link from WhatsApp without signing in, accepts the quote and pays the deposit; after the agency resets the link, the old link no longer opens the page. | FR-2.8, FR-5.1–FR-5.3 |
| AT-16 | A platform owner changes a plan limit and extends one agency's trial in the console; both are audited and the agency Owner sees the trial change. | FR-1.10–FR-1.13 |
| AT-14 | In the demo agency, sending a WhatsApp message and refunding are blocked; the nightly reset restores the data. | FR-14.5 |

## 11. Open questions
| # | Question | Owner | Needed by |
|---|---|---|---|
| Q1 | Final plan prices and limits after agency interviews | Product | Before launch |
| Q2 | Which SMS gateway in Bangladesh, if any, for version 1.1 | Product | Phase 1.1 |
| Q3 | Become a Meta Tech Provider before launch, or start with agencies using the platform's own number? | Product | Before step 3 of the build |
| Q4 | Should the app support printing badges at check-in? | Product | Phase 1.1 |
