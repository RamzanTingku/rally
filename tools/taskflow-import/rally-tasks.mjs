// The Rally task list as a tree: Epic → Feature → User story → Task (or Human validation), built from docs/PLAN.md,
// BRD, SRS, TDD, TEST-PLAN and the monitoring design. sync.mjs loads it into TaskFlow.
//
// epic(n, label, title, due, goal, features)   one per build phase; label is added to every ticket in it
// feature(title, summary, stories)
// story(title, userStory, tasks)               userStory is "As a …, I want …, so that …"
// t(title, priority, labels, refs, doneWhen, opts?)
//   priority: U = URGENT (blocks other work), H = HIGH (Must), M = MEDIUM (Should), L = LOW (Could or later)
//   labels:   area labels
//   refs:     where the requirement or design lives in the docs
//   doneWhen: the check that closes the ticket
//   opts.pts: story points (0.5, 1, 2, 3, 5, 8, 13 or 21), sized by scope. Priority is not size.
//             1 point is a small change (one endpoint, a config file); 3 is a feature with its screen
//             and tests; 8 or more is a big piece that could be split. TaskFlow assumes 2.5 h a point
//             until logged time says otherwise.
//   opts.hours: an hour estimate where the time is clear (mostly a person's own time); wins over points
//   opts.done: true puts the ticket straight into the Done column
//   opts.formerly: the ticket's old title, so sync.mjs renames it instead of making a new one
//   opts.kind: "links", "docs" or "commits" for the project hub tickets that sync.mjs fills in
// v(...) takes the same arguments and makes a Human validation ticket: something only the owner can do or
// check (an account, a repo setting, a click-through of a finished screen). It sits under a story.
// Epics, features and stories take their priority from their highest child, their labels from their
// children, and are done when everything under them is done. Titles must be unique: sync matches on them.

const t = (title, priority, labels, refs, doneWhen, opts = {}) => ({ type: "TASK", title, priority, labels, refs, doneWhen, ...opts });
const v = (title, priority, labels, refs, doneWhen, opts = {}) => ({ type: "VALIDATION", title, priority, labels, refs, doneWhen, ...opts });
const story = (title, userStory, children) => ({ type: "STORY", title, userStory, children });
const feature = (title, summary, children) => ({ type: "FEATURE", title, summary, children });
const epic = (n, label, name, due, goal, children) => ({ type: "EPIC", n, label, name, title: `Phase ${n}: ${name}`, due, goal, children });

export const REPO = "https://github.com/RamzanTingku/rally";
export const STORY_POINTS = [0.5, 1, 2, 3, 5, 8, 13, 21];
// Must-haves for the local MVP by 20 Dec 2026 (docs/MVP.md): labelled mvp and due that day.
export const MVP_DUE = "2026-12-20";
const MVP = new Set(["Convert lead to client with draft quote, or to guest", "Team invites by email or WhatsApp with roles and 7-day expiry", "Permission policies from the SRS matrix, with a test for every row", "Booking page: progress, what needs me now and the quote, opened from the private link", "Offline payments and verification", "Tasks with relative due dates and overdue reminders", "Vendor directory with encrypted payment details", "Vendor bookings per event", "Expenses with receipt photos", "Event P&L and close lock", "Dashboard: pipeline, events, overdue invoices, tasks, cash, reply time", "Demo agency 'Shaadi & Co. Events' with realistic seed data", "Click through agency sign-up: new agency, trial end date, switch between agencies", "Click through sign-in: sign up, confirm the email, sign in, sign out, reset the password", "Click through enquiry form → inbox: submit the public form on a phone and see it in the inbox", "Bulk actions and CSV import/export for leads", "Team screen: members, roles, event access, suspend and remove", "WhatsApp and Call buttons on the booking page", "Spam protection without a challenge: honeypot, time trap, per-phone and per-form limits", "Booking links: reset by the agency, stop 90 days after the event", "Pay invoices online from the portal"]);
const LEAF = new Set(["TASK", "VALIDATION"]);
const RANK = { U: 4, H: 3, M: 2, L: 1 };
const PRIORITY = { U: "URGENT", H: "HIGH", M: "MEDIUM", L: "LOW" };

export const epics = [
  epic(0, "p0-discovery", "Discovery and documents", "2027-01-05", "Agree what to build, confirm the market and get every outside account ready, so the build never waits.", [
    feature("Requirements and design documents", "BRD, SRS, TDD, test plan, setup guides and the monitoring design.", [
      story("Agreed requirements and design", "As the product team, we want the requirements and design written and signed off, so that the build starts from one agreed plan.", [
        t("Write brief plan, BRD, SRS, TDD, test plan and Meta setup guide", "H", ["docs"], "docs/", "All documents written; 54 diagrams render; IDs line up", { pts: 13, done: true }),
        t("Push the documents to the private repo RamzanTingku/rally", "M", ["docs"], "README.md", "Repo exists and is private", { pts: 0.5, done: true }),
        t("Review and sign off BRD, SRS and TDD", "H", ["docs"], "BRD §16", "Approval table filled; open questions answered or moved to tickets", { pts: 2, hours: 3 }),
        t("Write the monitoring design, setup guide and Datadog dashboards as code", "H", ["docs", "monitoring"], "TDD §23, ADR-014, SRS NFR-14/NFR-16, TEST-PLAN §9.6, setup/monitoring.md, ops/datadog/", "Diagrams render; links resolve; apply.mjs --check passes", { pts: 8, done: true }),
      ]),
      story("Project hub in TaskFlow", "As anyone working on Rally, I want the task list, documents, links and commits on this board, so that everything about the project is one click away.", [
        t("Break the build into tickets and load them into TaskFlow", "M", ["docs", "tooling"], "tools/taskflow-import/, README.md", "Live TaskFlow has project RLY with every ticket", { pts: 3, done: true }),
        t("Structure the task list as Epic → Feature → User story → Task, with monitoring tickets", "M", ["docs", "tooling"], "tools/taskflow-import/rally-tasks.mjs", "Every task sits under a story, every story under a feature, every feature under an epic", { pts: 3, done: true }),
        t("Project links: repository, documents, live sites and monitoring", "M", ["docs"], "README.md", "Links are on this ticket", { pts: 1, done: true, kind: "links" }),
        t("User manual and technical guide: local, dev, live and the database", "M", ["docs"], "docs/USER-MANUAL.md, docs/OPERATIONS.md", "Both linked from the README; links and diagrams check; pnpm db:ui shows every schema", { pts: 2, done: true }),
        t("Project documents: BRD, SRS, TDD, test plan and setup guides", "M", ["docs"], "docs/", "Current documents are attached to this ticket", { pts: 1, done: true, kind: "docs" }),
        t("Commit log: every commit to RamzanTingku/rally", "L", ["docs"], "git log", "Each commit is a comment on this ticket", { pts: 1, done: true, kind: "commits" }),
        v("Change the TaskFlow password (it was pasted in a chat once)", "H", ["accounts", "security"], "TaskFlow Account page", "Password changed on TaskFlow's Account page; old one no longer signs in", { pts: 0.5, hours: 0.25 }),
      ]),
    ]),
    feature("Market research", "Confirm goals, baselines and prices with real agencies.", [
      story("Validated market and pricing", "As the business owner, I want agencies' goals and prices confirmed, so that Rally solves real problems at a price agencies will pay.", [
        t("Interview 8–10 event agencies to confirm goals and baselines", "H", ["research"], "BRD §4, §11.1, §13", "Notes for each interview; baselines in BRD §4 confirmed or corrected", { pts: 13, hours: 20 }),
        t("Confirm plan prices and limits", "M", ["research"], "BRD §5.4, SRS §11 Q1", "Final prices and limits written into BRD §5.4", { pts: 2, hours: 2 }),
        t("Decide when to become a Meta Tech Provider", "M", ["research", "meta"], "SRS §11 Q3, BRD R1", "Decision recorded; ticket for Embedded Signup moved to the right phase", { pts: 1 }),
      ]),
    ]),
    feature("Third-party accounts", "Google, Stripe, SSLCommerz, Meta and monitoring accounts.", [
      story("Service accounts ready", "As a developer, I want every outside account and key ready before I need it, so that integration work never waits on sign-ups or approvals.", [
        t("Create Google Cloud project with billing, Maps API keys and a budget alert", "H", ["accounts", "maps"], "TDD §13.2", "Server, browser, Android and iOS keys created and restricted; budget alert set", { pts: 2, hours: 1 }),
        t("Create a Stripe test account with Connect, and an SSLCommerz sandbox store", "H", ["accounts", "payments"], "TDD §12.2", "Test keys and sandbox store credentials saved in a password manager", { pts: 2, hours: 1 }),
        t("Meta setup: business portfolio, developer app, WhatsApp test number, system user token", "H", ["accounts", "meta"], "setup guide Parts A–D", "'Hello World' arrives from the test number; permanent token saved", { pts: 3, hours: 2 }),
        t("Meta setup: Facebook Page, ad account, Pixel and Login for Business configuration", "M", ["accounts", "meta"], "setup guide Parts H, J, K", "Page, ad account, dataset and configuration ID exist", { pts: 2, hours: 1.5 }),
        t("Create monitoring accounts: Datadog (trial or student pack), Sentry, Firebase, Better Stack", "M", ["accounts", "monitoring"], "setup/monitoring.md Parts A, H, I, K", "Accounts exist; keys saved in a password manager", { pts: 2, hours: 1 }),
      ]),
    ]),
  ]),
  epic(0.5, "p05-design", "UI/UX design and decision", "2027-01-12", "Explore distinct UI/UX directions, pick one with the owner, test it with real users and turn it into a design system before any screen is built.", [
    feature("Design research and principles", "Who uses each screen, where, and on what device; Bangla type tested early.", [
      story("Grounded design brief", "As the designer, I want the users, contexts and constraints written down, so that every direction is judged against the same real needs.", [
        t("Design brief: users, contexts and constraints (WhatsApp in-app browser, sunlight, Bangla, low-end Android)", "H", ["design", "research"], "SRS §2.3, §5, §6.1, NFR-08, NFR-10", "One-page brief in docs/design/ agreed with the owner", { pts: 2 }),
        t("Review reference products and note patterns worth using", "M", ["design", "research"], "BRD §6, SRS §5", "Notes with screenshots of 8–10 patterns, each tied to a Rally screen", { pts: 2 }),
        t("Bangla and English type test: font pairing, line height, Bangla digits", "H", ["design", "i18n"], "NFR-10, ADR-012", "Chosen pair renders a form, a quote PDF and the scanner correctly at small sizes", { pts: 2 }),
      ]),
    ]),
    feature("Design directions", "At least three distinct looks, each shown on the admin dashboard, a public form and the staff scanner.", [
      story("Directions to choose from", "As the owner, I want several complete UI/UX directions side by side, so that I can choose the look and feel of Rally with confidence.", [
        t("Direction A · Field Ops: admin dashboard, public form and scanner", "H", ["design"], "docs/design/README.md, docs/design/directions/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Three screens on the design canvas", { pts: 3, done: true }),
        t("Direction B · Utshob: admin dashboard, public form and scanner", "H", ["design"], "docs/design/README.md, docs/design/directions/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Three screens on the design canvas", { pts: 3, done: true }),
        t("Direction C · Night Shift: admin dashboard, public form and scanner", "H", ["design"], "docs/design/README.md, docs/design/directions/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Three screens on the design canvas", { pts: 3, done: true }),
        t("Choose the UI/UX direction (or a blend) and record the decision", "U", ["design", "decision"], "docs/design/README.md, SRS §6.1", "Decision table in docs/design/README.md filled; SRS §6.1 updated", { pts: 1, done: true }),
      ]),
    ]),
    feature("Validate the chosen direction", "A clickable prototype tested with agency staff and guests, and checked for accessibility.", [
      story("Direction tested with real users", "As the product team, we want the chosen direction tried by real agency staff and guests, so that we fix confusing screens before building them.", [
        t("Clickable prototype: enquiry form → inbox → quote → portal accept → gate check-in", "H", ["design"], "SRS §5.1–5.3, TDD §10.1, docs/design/prototype/, docs/design/rally-flows-demo.mp4", "Prototype plays end to end on desktop and phone: six flows with a demo video", { pts: 5, done: true }),
        t("Usability test with 5 agency staff and 5 guests on their own phones", "H", ["design", "research"], "BRD §11.1, SRS §2.3", "Findings written up; the top five issues fixed in the prototype", { pts: 8, hours: 12 }),
        t("Accessibility review of colours, focus states and touch targets (WCAG 2.2 AA)", "H", ["design", "a11y"], "NFR-08, SRS §6.1", "Every text colour pair passes 4.5:1; focus style defined; targets at least 44 px", { pts: 3 }),
      ]),
    ]),
    feature("Design system and every screen", "Tokens, components and every admin, storefront, booking page, console and app screen in the chosen A+B blend, ready before the build.", [
      story("Design system ready for the build", "As a front-end or mobile developer, I want tokens and components for both themes, so that I build the agreed design instead of guessing.", [
        t("Design tokens spec: colour, type, spacing, radius, elevation, motion, light and dark", "H", ["design"], "SRS §6.1, TDD §19.1, docs/design/tokens.json, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "tokens.json in docs/design/ covers every value the screens use", { pts: 3, done: true }),
        t("Component specs: buttons, fields, tables, cards, status chips, toasts, empty and error states", "H", ["design"], "SRS §6.1, NFR-08, docs/design/screens/system/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Each component has states, sizes and Bangla and English examples", { pts: 5 }),
        t("Agency branding rules: how an agency's colours and logo apply to the storefront, booking page, forms and PDFs", "M", ["design", "portal"], "FR-1.6, FR-1.7, TDD §16", "Rules keep contrast AA for any brand colour; examples for three agencies", { pts: 2, formerly: "Agency branding rules: how an agency's colours and logo apply to portal, forms and PDFs" }),
      ]),
      story("Every screen designed before the build", "As the owner, I want every admin, portal and app screen designed in the chosen look first, so that the build follows one finished design.", [
        t("Admin screens: sign in, dashboard, inbox, pipeline, lead detail", "H", ["design", "admin"], "SRS §5.1, docs/design/screens/admin/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Five screens on the Admin web page of the design canvas", { pts: 5, done: true }),
        t("Admin screens: email code sign-in step, team, roles and access, my account", "H", ["design", "admin"], "FR-2.6, FR-2.10, docs/design/screens/admin/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Four screens on the Admin web page; sign in has no authenticator step", { pts: 3, done: true }),
        t("Responsive check: every screen fits from 320 px phones to desktop", "H", ["design"], "SRS §6.1, NFR-08", "No sideways scrolling at 320, 360, 768 and 1024 px; phone frames shrink to fit", { pts: 3, done: true }),
        t("Admin screens: forms builder, clients, catalogue, quote builder", "H", ["design", "admin"], "SRS §5.1, docs/design/screens/admin/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Four screens on the Admin web page of the design canvas", { pts: 5, done: true }),
        t("Admin screens: events calendar and the nine event workspace tabs", "H", ["design", "admin"], "SRS §5.1, docs/design/screens/admin/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Ten screens on the Admin web page of the design canvas", { pts: 8, done: true }),
        t("Admin screens: vendors, finance, marketing, messages, reports, settings", "H", ["design", "admin"], "SRS §5.1, docs/design/screens/admin/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Six screens on the Admin web page; the platform console has its own page", { pts: 5, done: true, formerly: "Admin screens: vendors, finance, marketing, messages, reports, settings, super-admin" }),
        t("Form screens: public form, form success and ticket checkout", "H", ["design", "portal"], "SRS §5.2, docs/design/screens/portal/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Three phone screens; the form asks no code", { pts: 2, done: true, formerly: "Portal screens: public form, phone check, form success and ticket checkout" }),
        t("Booking page screens: one page from a shared link with progress, quote, payments, approvals and plan; pay; vendor booking", "H", ["design", "portal"], "FR-2.8, FR-5.1–5.6, SRS §5.2, docs/design/screens/portal/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "BookingPage, BookingPageMore, Pay and VendorBooking on the canvas; no sign-in or code anywhere", { pts: 5, done: true, formerly: "Portal screens: magic link, client home, quote, invoice and pay, approvals, event view, vendor booking" }),
        t("Storefront screens: tour agency home, tour with gallery and itinerary, wedding and conference offers, short booking form", "H", ["design", "portal"], "FR-15, BR-40, BR-41, SRS §5.2, docs/design/screens/portal/, docs/design/screens/storefront/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Phone and desktop storefront screens on the canvas; each event type has its own layout", { pts: 5, done: true }),
        t("Admin screens: storefront offers and offer editor with event-type picker, gallery, sections and departures", "H", ["design", "admin"], "FR-15.1–15.4, docs/design/screens/admin/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Storefront and OfferEditor on the Admin web page", { pts: 3, done: true }),
        t("Platform console screens: sign in, overview with service health, agencies, agency detail, plans, billing, flags, services, audit log", "H", ["design", "admin"], "FR-1.8, FR-1.10–1.14, SRS §5.4, docs/design/screens/console/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Nine screens on the Platform console page; red bar marks the console", { pts: 5, done: true }),
        t("App screens, client mode: choose mode, my booking, explore and book", "M", ["design", "mobile"], "FR-5.8, SRS §5.3, docs/design/screens/app/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "SignIn with Staff, Client and Attendee plus ClientBooking and ClientExplore", { pts: 2, done: true }),
        t("App screens, staff mode: sign in, my events, run sheet, scanner, rejected scan, duty, driver runs, expense, incident", "H", ["design", "mobile"], "SRS §5.3, TDD §18, docs/design/screens/app/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Nine phone screens on the Mobile app page of the design canvas", { pts: 5, done: true }),
        t("App screens, attendee mode: ticket, agenda, directions, announcements", "M", ["design", "mobile"], "SRS §5.3, TDD §18, docs/design/screens/app/, https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1", "Four phone screens on the Mobile app page of the design canvas", { pts: 3, done: true }),
        t("Screen variants: admin at tablet width, every portal screen in Bangla and English, app in dark sunlight-safe mode", "M", ["design"], "SRS §6.1, NFR-10", "Each screen has its tablet or language variant on the canvas", { pts: 5 }),
        t("Empty, loading and error states for every screen", "M", ["design"], "SRS §6.1, NFR-08", "Each screen shows what it looks like with no data, while loading and on failure", { pts: 3 }),
        t("Design handoff: tokens, specs and screens linked from each build ticket", "M", ["design"], "docs/design/", "Every Phase 1–11 UI ticket links its design", { pts: 2 }),
      ]),
    ]),
  ]),
  epic(1, "p1-foundation", "Scaffold, CI/CD and test harness", "2027-01-17", "A monorepo, API platform, app shells, CI/CD, test harness and observability in place before any feature.", [
    feature("Monorepo and local stack", "pnpm + Turborepo workspace and Docker Compose services.", [
      story("One-command local stack", "As a developer, I want the whole stack to start with one command, so that anyone can run Rally locally in minutes.", [
        t("Scaffold pnpm + Turborepo monorepo (api, worker, admin, portal, shared, api-client, ui)", "U", ["infra"], "TDD §4", "`pnpm install && pnpm build` works; folder layout matches TDD §4", { pts: 3, done: true }),
        t("docker-compose: PostgreSQL 17, Redis 7, MinIO, Mailpit, stripe-mock, WireMock", "H", ["infra"], "TDD §22.2, TEST-PLAN §3", "`docker compose up --wait` brings every service up healthy", { pts: 2, formerly: "docker-compose: PostgreSQL 8, Redis 7, MinIO, Mailpit, stripe-mock, WireMock" }),
      ]),
    ]),
    feature("Microservices platform", "Gateway, service kit, contracts, event bus with outbox, bundle mode and contract tests.", [
      story("Split the API into services", "As a developer, I want each part of Rally to run as its own service with its own data, so that one failing part never takes down bookings or payments.", [
        t("Move apps/api/src/core into packages/service-kit (config, logs, errors, health, server factory)", "U", ["api", "infra"], "ADR-015, TDD §2.4, §4", "apps/api builds on service-kit with no behaviour change; all tests pass", { pts: 3, done: true }),
        t("Turn apps/api into services/gateway: routing, auth check, rate limits, signed context token", "U", ["api", "security"], "ADR-016, TDD §2.3, §17.1", "Gateway forwards x-rally-context (EdDSA, 60 s); services refuse calls without it", { pts: 5, done: true }),
        t("Scaffold the services: identity, tenancy, leads, sales, events, logistics, money, comms, marketing, reports, realtime", "U", ["api", "infra"], "TDD §2.3, §4", "Each service starts, answers /health and /ready, and owns its own PostgreSQL schema and user", { pts: 5, done: true }),
        t("packages/contracts: shared zod schemas for HTTP calls and bus events, with versions", "H", ["api"], "ADR-017, TDD §2.3", "A breaking change to an event fails the build", { pts: 3, done: true }),
        t("Event bus on Redis Streams with a transactional outbox and idempotent consumers", "U", ["api", "jobs"], "ADR-018, TDD §2.3, §9", "Event written with the data commits once; a replayed event is skipped via processed_event", { pts: 5, done: true }),
        t("Bundle mode: run every service in one process for the free tier", "H", ["api", "infra"], "ADR-019, TDD §2.5, §22.3", "BUNDLE_SERVICES=all serves the same routes as separate services", { pts: 3, done: true }),
        t("Compose services profile: each service in its own container locally", "M", ["infra"], "TDD §2.5", "`docker compose --profile services up --wait` brings all services up healthy", { pts: 2, done: true }),
        t("Contract tests between services in tests/contracts, run in CI", "H", ["testing", "ci"], "TEST-PLAN §2.3, NFR-17", "A consumer test fails when a provider changes a field it uses", { pts: 3, done: true }),
      ]),
    ]),
    feature("API platform", "Fastify, Drizzle, tenancy guard, contracts, jobs, sockets and files.", [
      story("API foundation", "As a developer, I want a Fastify API with config, errors, health checks, migrations and idempotency, so that every feature builds on the same solid base.", [
        t("Fastify API skeleton: config, pino logs with redaction, problem+json errors, /health, /ready", "H", ["api"], "ADR-011, TDD §7.1, §23", "Unknown route returns RFC 9457 problem; logs carry requestId; secrets redacted", { pts: 3, done: true }),
        t("Drizzle + PostgreSQL: schema folder, migrations at boot with an advisory lock, drizzle-kit check", "H", ["api", "db"], "ADR-002, TDD §6.8", "Two API instances starting together migrate once", { pts: 3, formerly: "Drizzle + PostgreSQL: schema folder, migrations at boot with GET_LOCK, drizzle-kit check", done: true }),
        t("Idempotency-Key middleware backed by Redis", "H", ["api"], "TDD §7.1", "Same key replays the stored response for 24 h; different body with the same key gets 409", { pts: 2, done: true }),
      ]),
      story("Tenant-safe data access", "As an agency owner, I want my data walled off from every other agency, so that no one else can ever see my clients or money.", [
        t("Scoped data access layer and lint rule banning raw db imports", "U", ["api", "security"], "TDD §5.1, §5.3", "dependency-cruiser fails on a raw db import outside db/; scoped() adds tenant_id to every query", { pts: 3, done: true }),
      ]),
      story("Contracts and generated clients", "As a front-end or mobile developer, I want typed clients generated from the API, so that a changed endpoint breaks the build instead of the app.", [
        t("zod → OpenAPI spec, TypeScript client and Kotlin multiplatform client generation", "H", ["api", "ci"], "ADR-013, TDD §7.1", "`pnpm openapi:generate` produces the spec and both clients", { pts: 5, done: true }),
      ]),
      story("Background jobs, realtime and files", "As a developer, I want queues, sockets and file storage ready, so that reminders, live updates and uploads just work.", [
        t("BullMQ setup: outbox table, scheduled_job re-queue on boot, in-process worker flag", "H", ["api", "jobs"], "ADR-008, TDD §9", "Delayed job survives a Redis flush because it is re-queued from PostgreSQL at boot", { pts: 3, done: true }),
        t("Socket.IO gateway: JWT handshake, tenant rooms, Redis adapter", "M", ["api", "realtime"], "TDD §8", "Socket without a valid token is refused; rooms are prefixed with the tenant", { pts: 2, done: true }),
        t("File storage adapter: signed upload and download URLs for R2 / MinIO", "M", ["api"], "TDD §17.3", "Upload URL limited by type and size; download URL expires after 10 min", { pts: 2, done: true }),
      ]),
    ]),
    feature("App shells and design system", "The 'field operations' look, admin SPA, portal and KMP app shells.", [
      story("Visual identity and app shells", "As a user of any Rally app, I want one consistent look and a working shell, so that every screen feels like the same product.", [
        t("Design tokens package for the chosen UI/UX direction", "M", ["design"], "SRS §6.1, TDD §19.1, docs/design/README.md", "packages/ui exports the tokens from the design phase; admin and portal use them; style guide page", { pts: 2, done: true, formerly: "Design tokens and the 'field operations' visual identity" }),
        t("Admin SPA scaffold: Vite, TanStack Router and Query, auth shell, Bangla/English", "M", ["admin"], "ADR-007, TDD §19.1", "Signed-in shell with navigation from SRS §5.1", { pts: 3, done: true }),
        t("Portal scaffold: Next.js App Router, agency and host routing, next-intl, Bangla font", "M", ["portal"], "TDD §19.2", "/{agency}/f/{form} and custom-host rewrite both resolve the tenant", { pts: 3, done: true }),
        t("KMP project scaffold: shared ui/domain/data/platform, androidApp, iosApp, Koin, Ktor, SQLDelight", "M", ["mobile"], "ADR-004, TDD §18.1", "Android and iOS builds show a shared Compose screen", { pts: 5 }),
        v("Install the KMP toolchain: JDK 17, Android Studio with the SDK, Xcode and its command-line tools", "M", ["mobile", "tooling"], "ADR-004, TDD §18.1", "./gradlew build works in mobile/ and the iOS app opens in the simulator", { pts: 1, hours: 2 }),
      ]),
    ]),
    feature("CI/CD pipeline", "GitHub Actions checks, deploys and repo rules.", [
      story("Every change checked before merge", "As a developer, I want every pull request linted, typed, tested and scanned, so that broken or unsafe code never reaches main.", [
        t("ci.yml: lint, typecheck, unit, integration (Testcontainers), migration check, OpenAPI drift, build", "U", ["ci"], "TDD §20.2, §20.3", "Required check on main; fails on a stale client or broken migration", { pts: 5 }),
        t("Security job: gitleaks, pnpm audit, CodeQL", "H", ["ci", "security"], "TDD §20.2, NFR-06", "Planted fake secret is caught in a test branch", { pts: 2, done: true }),
        t("mobile.yml: KMP tests, detekt, ktlint, Android build", "M", ["ci", "mobile"], "TDD §20.2", "Runs only when mobile/ or shared changes", { pts: 2 }),
        t("Branch protection, GitHub Environments, Renovate and release-please", "M", ["ci"], "TDD §20.4", "main needs the required checks; secrets live in environments", { pts: 2 }),
        v("Turn on required checks for main in the GitHub repo settings", "H", ["ci"], "TDD §20.4", "Settings → Branches: main needs the CI and security checks; a red PR can't be merged", { pts: 0.5, hours: 0.25 }),
      ]),
      story("Safe automatic deploys", "As the owner, I want main deployed only after CI passes, with smoke tests and rollback, so that the live site never breaks silently.", [
        t("Hosting: Render (Docker), Render Key Value (noeviction), Aiven PostgreSQL, Vercel projects, R2 bucket", "H", ["infra"], "TDD §22", "All services exist; auto-deploy is off everywhere", { pts: 3, formerly: "Hosting: Render (Docker), Render Key Value (noeviction), Aiven PostgreSQL, Vercel projects, R2 bucket" }),
        t("Three environments: local, dev (sandboxes, own database) and live, with a deploy and maintain guide", "H", ["infra", "docs"], "docs/ENVIRONMENTS.md", "RALLY_ENV local/dev/live; start-up refuses real payments outside live; a blueprint and settings list per environment; deploy.yml sends main to dev and live to live", { pts: 3, done: true }),
        t("cd.yml: Render deploy hook, wait for /health, Vercel CLI deploy, smoke tests, rollback", "H", ["ci", "infra"], "TDD §20.1, §20.4", "A merge to main deploys only after CI passes; a failed smoke test rolls back", { pts: 5 }),
        v("Create the hosting accounts: Render, Aiven PostgreSQL, Vercel and a Cloudflare R2 bucket", "H", ["accounts", "infra"], "TDD §22, PLAN.md hosting", "Each account exists; keys and deploy hooks saved in a password manager and as GitHub secrets", { pts: 1, hours: 1.5 }),
      ]),
    ]),
    feature("Test harness", "playwright-bdd, service fakes, test data and the coverage matrix.", [
      story("Runnable feature tests from day one", "As a developer, I want feature tests, fakes and test data ready, so that each feature lands with its tests passing.", [
        t("Feature-test harness: playwright-bdd, step library, page objects, WhatsApp in-app viewport", "H", ["testing"], "TEST-PLAN §6", "A sample .feature with @FR tag runs locally and in CI", { pts: 5 }),
        t("Service fakes: Stripe, Meta and SSLCommerz webhook signers, WireMock mappings, FakeMapsProvider", "H", ["testing"], "TEST-PLAN §5", "Each fake has a test proving the API accepts its signed payloads", { pts: 5 }),
        t("Test data: factories, seeded Alpha Events and Beta Weddings, fixed clock", "H", ["testing"], "TEST-PLAN §4", "TEST_NOW controls every time-based rule", { pts: 3 }),
        t("Coverage-matrix script: fail CI when a Must requirement has no @FR tag", "M", ["testing", "ci"], "TEST-PLAN §7", "Matrix written to docs/generated; CI fails on a missing Must", { pts: 2 }),
        v("Set up Playwright locally: install the browsers and watch the sample feature pass", "M", ["testing", "tooling"], "TEST-PLAN §6", "pnpm exec playwright install done; the sample feature passes on your machine", { pts: 0.5, hours: 0.5 }),
      ]),
    ]),
    feature("Observability foundation", "OpenTelemetry, logs, metrics, Sentry, RUM and uptime.", [
      story("Traces, logs and metrics from the API", "As the on-call developer, I want every request and job traced, logged and measured, so that I can find the cause of a problem in minutes.", [
        t("OpenTelemetry setup for API and worker with the TELEMETRY_BACKEND switch", "H", ["api", "infra", "monitoring"], "TDD §23.2, §23.9, ADR-014", "With otlp a local OTLP receiver gets traces, metrics and logs; with none nothing is sent", { pts: 3, done: true }),
        t("Logging standard: pino with trace_id, request and tenant fields, redaction allow-list", "H", ["api", "security", "monitoring"], "TDD §23.3, TEST-PLAN §9.6", "Redaction suite passes; every request log line has requestId and trace_id", { pts: 2, done: true }),
        t("Metrics helper plus HTTP and queue metrics (requests, duration, fast tag, queue depth and age, job outcomes)", "H", ["api", "jobs", "monitoring"], "TDD §23.4", "API overview and Queues and jobs dashboards fill with data", { pts: 3, done: true }),
        t("Trace propagation through BullMQ jobs and outgoing calls", "M", ["api", "jobs", "monitoring"], "TDD §23.2, TEST-PLAN §9.6", "Request, its job and the outgoing call share one trace_id in the integration test", { pts: 2, done: true }),
        t("Send API telemetry to Datadog through the agentless OTLP intake", "M", ["infra", "monitoring"], "TDD §23.2, setup/monitoring.md Part B", "Traces, logs and metrics from Render visible in Datadog", { pts: 1 }),
      ]),
      story("Errors, user sessions and uptime", "As the on-call developer, I want errors, slow pages and outages to reach me with readable stacks, so that users don't report problems first.", [
        t("Sentry for API, admin and portal with source maps and releases in cd.yml", "M", ["api", "admin", "portal", "ci", "monitoring"], "TDD §23.1, §23.5, §20.2, setup/monitoring.md Part H", "Test error shows readable source in Sentry; release is the commit SHA", { pts: 2, formerly: "Sentry and uptime monitor with README badge" }),
        t("Datadog Browser RUM and Logs for the admin, Session Replay masked", "M", ["admin", "monitoring"], "TDD §23.5, setup/monitoring.md Part D", "Admin sessions in the Web experience dashboard link to API traces; typed input masked", { pts: 1 }),
        t("Better Stack uptime monitors and status page with README badge", "M", ["infra", "monitoring"], "TDD §23.7, setup/monitoring.md Part K", "API, admin and a form page checked every 3 min; status page live; badge in README", { pts: 1 }),
        v("Set up Sentry: create the API, admin and portal projects and check a test error arrives", "M", ["accounts", "monitoring"], "TDD §23.3, setup/monitoring.md Part H", "DSNs saved as secrets; a test error from each app shows in Sentry with a readable stack", { pts: 1, hours: 1 }),
      ]),
    ]),
  ]),
  epic(2, "p2-tenancy", "Tenancy, auth and subscriptions", "2027-01-31", "Agencies can sign up, invite their team, pay for a plan and trust that their data is theirs alone.", [
    feature("Agency accounts and sign-in", "Sign-up, trial, passwords, tokens, Google, optional email code step and private booking links.", [
      story("Agency sign-up and trial", "As an agency owner, I want to sign up and start a free trial on my own, so that I can try Rally without a sales call.", [
        t("Agency sign-up with 14-day Pro trial", "H", ["api", "admin"], "FR-1.1", "Unique slug; trial end shown; welcome email; optional sample data", { pts: 3, done: true }),
        t("Admin screens: sign in, sign up, onboarding checklist, team and billing settings", "M", ["admin"], "SRS §5.1", "Screens match the screen inventory", { pts: 3 }),
        v("Click through agency sign-up: new agency, trial end date, switch between agencies", "H", ["admin"], "FR-1.1", "A new agency is created on a 14-day Pro trial and you land in its admin", { pts: 1, hours: 0.5 }),
      ]),
      story("Secure sign-in for agency users", "As an agency user, I want sign-in that is quick but hard to break into, so that our clients' data stays safe.", [
        t("Email and password auth: verification, reset, argon2id, breached-password check", "H", ["api", "auth"], "FR-2.1", "Reset links single-use and expire after 1 h", { pts: 5, done: true }),
        t("JWT (EdDSA) access tokens, rotating refresh tokens with reuse detection, sessions list", "U", ["api", "auth", "security"], "FR-2.7, TDD §17.1", "Reusing an old refresh token revokes the whole family", { pts: 5, done: true }),
        t("Google sign-in for agency users", "M", ["api", "auth"], "FR-2.2", "Invited user with a matching verified Google email signs in", { pts: 2 }),
        // Not needed for now (owner, 13 Dec 2026). Its My account switch and trusted-devices list come with it.
        t("Optional two-step sign-in by email code, turned on or off by each user", "L", ["api", "admin", "auth", "security"], "FR-2.6, TDD §17.1", "Off by default; 6-digit code expires in 10 min and works once; 5 wrong codes end the attempt; trust this device for 30 days, listed on My account; Owner or Admin can turn it off for a member (audited)", { pts: 3, formerly: "Two-factor sign-in (TOTP) for owners with recovery codes" }),
        t("My account: profile, language, password and signed-in devices", "M", ["admin", "auth"], "FR-2.7, SRS §5.1", "Matches docs/design/screens/admin/MyAccount.dc.html, apart from two-step sign-in", { pts: 3, done: true, formerly: "My account: profile, language, two-step on or off, trusted devices, sessions" }),
        t("Sign-in rate limits and lockout", "H", ["api", "security"], "FR-2.9", "10 failures in 15 min → 429 for 15 min; owner emailed", { pts: 2, done: true }),
        v("Click through sign-in: sign up, confirm the email, sign in, sign out, reset the password", "H", ["auth", "admin"], "FR-2.1, docs/design/screens/admin/", "Each step works in the browser and matches the design; anything odd noted on this ticket", { pts: 1, hours: 0.5 }),
      ]),
      story("Client and vendor access without passwords", "As a client or vendor, I want to open my page straight from a link, so that I never need a password or a code.", [
        t("Private booking and vendor links: 128-bit token, hash stored, reset by the agency, expire 90 days after the event", "H", ["api", "portal", "auth", "security"], "FR-2.8, TDD §17.1", "Link opens with no sign-in or code; reset kills the old link; noindex and no-referrer; 20 bad tokens a minute from one IP are blocked", { pts: 3, formerly: "Magic links and one-time codes for clients and vendors" }),
        t("Booking links: reset by the agency, stop 90 days after the event", "H", ["api", "admin", "security"], "FR-2.8", "New link stops the old one at once; a link stops working the day after event + 90 days", { pts: 2, done: true }),
      ]),
    ]),
    feature("Team and permissions", "Invites, several roles per person, editable and custom roles, and event-level assignment.", [
      story("Invite the team with the right roles", "As an agency owner, I want to invite staff with roles and limit them to their events, so that each person sees only what they need.", [
        t("Team invites by email or WhatsApp with roles and 7-day expiry", "H", ["api", "admin"], "FR-2.3", "Invite can carry several roles; expired and revoked invites show a clear message", { pts: 3, done: true }),
        t("Several roles per member: permissions are the union of their roles", "H", ["api", "security"], "FR-2.4, FR-2.10, TDD §6.2, §17.2", "A Planner + Finance member can do both; removing a role takes effect on the next request", { pts: 2, done: true }),
        t("Role and suspension changes take effect on the next request, not at the next token refresh", "M", ["api", "security"], "FR-2.10", "Gateway checks a per-member version in Redis; a removed role is refused at once", { pts: 2, done: true }),
        t("Roles and access editor: edit built-in roles, create custom roles, Owner-only permissions locked", "H", ["api", "admin", "security"], "FR-2.10, SRS §3.2, TDD §17.2", "Admin can't grant a permission they don't have; a role in use can't be deleted; the last Owner can't be removed; every change audited", { pts: 5 }),
        t("Team screen: members, roles, event access, suspend and remove", "M", ["admin"], "FR-2.3, FR-2.5, FR-2.10", "Matches docs/design/screens/admin/Team.dc.html", { pts: 3, done: true }),
        t("Planner event access: see only assigned events unless granted all events", "M", ["api", "admin", "security"], "FR-2.5", "An unassigned event returns 404 for that planner; changes apply at once", { pts: 3 }),
        t("Permission policies from the SRS matrix, with a test for every row", "U", ["api", "security"], "FR-2.4, SRS §3.2, TDD §17.2", "Every route declares an action; a test fails for a route without one", { pts: 5, done: true }),
        t("Event-level assignment for planners and field staff", "M", ["api"], "FR-2.5", "Unassigned events return 404 for that user", { pts: 2 }),
      ]),
    ]),
    feature("Subscriptions and billing", "Plans, limits, Stripe Billing, trials and SSLCommerz invoices.", [
      story("Plans and limits", "As the platform owner, I want plans with clear limits, so that agencies pay for what they use.", [
        t("Plans, entitlements and limits (402 plan-limit)", "H", ["api"], "FR-1.2, TDD §5.4", "Hitting a limit blocks creation and keeps data", { pts: 3 }),
        t("Plan limit: new leads a month (402 plan-limit)", "H", ["api"], "FR-1.2", "Forms and imports stop at the plan's monthly limit; plan changes apply at once", { pts: 2, done: true }),
        t("Plan limit: active events (402 plan-limit)", "H", ["api"], "FR-1.2", "A new event past the plan's active events is refused; events from accepted quotes never are", { pts: 1, done: true }),
        t("Plan limit: users, counting open invitations (402 plan-limit)", "H", ["api"], "FR-1.2", "An invitation past the plan's users is refused; re-inviting the same person still fits", { pts: 1, done: true }),
        t("Upgrade note in the admin when a plan limit is hit", "H", ["web"], "FR-1.2", "Any 402 plan-limit shows a plain note at the top with what to do", { pts: 1, done: true }),
      ]),
      story("Pay for Rally", "As an agency owner, I want to pay by card or invoice and get reminded before my trial ends, so that the service never stops by surprise.", [
        t("Stripe Billing: checkout, customer portal, subscription webhooks", "H", ["api", "payments"], "FR-1.3, TDD §10.6", "Plan updates within 1 min of the webhook", { pts: 5 }),
        t("Failed-payment grace period (7 days, then read-only)", "H", ["api", "jobs"], "FR-1.4, BRL-02", "Needs subscription billing first; read-only mode itself is built", { pts: 3 }),
        t("Trial reminders (7, 3, 1 days) and read-only mode when the trial ends", "H", ["api", "jobs", "web"], "FR-1.4", "Owners are emailed; the gateway allows only reading, sign-in and billing; the admin shows why", { pts: 3, done: true }),
        t("Annual plan paid by SSLCommerz invoice", "M", ["api", "payments"], "FR-1.5", "Successful payment activates the plan for 12 months", { pts: 3 }),
      ]),
    ]),
    feature("White-label branding", "Logo, colours and the agency's own domain.", [
      story("Agency branding and custom domains", "As an agency owner, I want my logo, colours and domain on forms and the portal, so that clients see my brand, not Rally's.", [
        t("Branding settings with contrast check", "M", ["admin", "portal"], "FR-1.6", "Brand shows on portal, forms, tickets and PDFs", { pts: 2, done: true }),
        t("Custom domains through the Vercel domains API", "M", ["api", "portal", "infra"], "FR-1.7, TDD §16", "Pending → Verified → Active with HTTPS", { pts: 3 }),
      ]),
    ]),
    feature("Platform administration and data", "Platform console for the Rally team, secrets, export, deletion and audit log.", [
      story("Platform console for the Rally team", "As a Rally team member, I want our own console to see and manage every agency, so that we can support them, bill them and stop abuse.", [
        t("Platform console app (apps/console) on its own domain with platform roles: owner, support, finance ops", "H", ["admin", "security"], "FR-1.8, FR-1.10, SRS §5.4", "Email code always required; 8-hour sessions; agency accounts can't sign in", { pts: 5, formerly: "Super-admin console: agencies, usage, plans, suspend, flags, support access" }),
        t("Console: agencies list and agency detail with usage, suspend, extend trial and support access with a reason", "H", ["admin", "api"], "FR-1.8, SRS §5.4", "Every action is in the audit log and visible to the agency owner; support access is read-only and time-limited", { pts: 3 }),
        t("Console overview: revenue, trials to watch, signups and service health", "M", ["admin", "monitoring"], "FR-1.11", "Health of each service comes from its /ready and metrics", { pts: 3 }),
        t("Console plans and prices editor", "M", ["admin", "api"], "FR-1.12", "Changing a limit applies to new and renewing subscriptions without a deploy", { pts: 2 }),
        t("Console billing: failed payments, retries, credits and annual invoices", "M", ["admin", "payments"], "FR-1.13", "Credit and retry are audited", { pts: 3 }),
        t("Console feature flags and scheduled announcements", "M", ["admin", "api"], "FR-1.14", "Banner shows only in its time window to the chosen agencies", { pts: 3 }),
      ]),
      story("Own and protect agency data", "As an agency owner, I want my secrets encrypted, my actions audited and my data exportable, so that I stay in control of my business data.", [
        t("Envelope encryption for per-agency secrets with key versions", "U", ["api", "security"], "TDD §17.3", "Secrets unreadable in the DB; key rotation re-encrypts records", { pts: 3 }),
        t("Data export ZIP and account closure with 30-day deletion", "H", ["api", "jobs"], "FR-1.9", "Export of 10,000 records ready within 15 min", { pts: 5 }),
        t("Audit log: append-only table written in the same transaction", "H", ["api", "security"], "FR-14.4, TDD §17.4", "Money, permission and integration changes always logged", { pts: 3 }),
        t("Audit log API from bus events: who, what, when; owner and finance read; entries can't be changed", "H", ["api", "security"], "FR-14.4", "Every event logged once; planners refused; finance sees money only; UPDATE and DELETE refused by the database", { pts: 3, done: true }),
      ]),
    ]),
    feature("Tenancy and auth release checks", "Isolation suite and feature tests.", [
      story("Tenancy and auth verified end to end", "As the owner, I want tests that prove no agency can reach another's data, so that a release can't leak data.", [
        t("Tenant isolation suite: call every OpenAPI route with another agency's IDs", "U", ["testing", "security"], "NFR-01, TEST-PLAN §9.1", "All routes return 404; sockets and file URLs refused; runs on every PR", { pts: 5 }),
        t("Feature tests: tenancy and auth", "H", ["testing"], "TEST-PLAN §7, AT-01, AT-12", "tenancy/*.feature and auth/*.feature pass in CI", { pts: 3 }),
      ]),
    ]),
  ]),
  epic(3, "p3-leads", "Forms, inbox and share links", "2027-02-14", "Every enquiry from a form, WhatsApp or Facebook lands in one inbox and moves through a pipeline.", [
    feature("Form builder", "Schemas, builder UI, settings and versions.", [
      story("Build forms without code", "As a planner, I want to build enquiry, registration and RSVP forms myself, so that I can launch a campaign the same day.", [
        t("Form schema in packages/shared with a runtime zod builder", "H", ["api", "shared"], "TDD §14.1", "Same schema validates web, Flow and import submissions", { pts: 3 }),
        t("Form builder UI: field types, sections, conditional logic, templates", "H", ["admin"], "FR-3.1", "A 10-field form with one condition built in under 5 min", { pts: 8 }),
        t("Form settings: open and close dates, capacity, one per phone, language", "H", ["api", "admin"], "FR-3.2", "Closed or full forms show a friendly message", { pts: 2, done: true }),
        t("Form versioning", "H", ["api"], "FR-3.3", "Old submissions keep their original questions", { pts: 2 }),
      ]),
    ]),
    feature("Public forms and share links", "Fast pages for in-app browsers, no codes, spam protection and the submission pipeline.", [
      story("Fast forms that open from WhatsApp and Facebook", "As a client on a phone, I want the form to open instantly inside WhatsApp or Facebook, so that I finish it before I lose interest.", [
        t("Public form pages: fast server rendering, link preview image, Share on WhatsApp and Facebook, prefill, UTM shown in the inbox", "U", ["portal"], "FR-3.4", "Pasting a form link in WhatsApp or Facebook shows a branded preview; tagged links show their source on each enquiry", { pts: 3, done: true }),
        t("QR code for each form link, and a page-speed budget in the WhatsApp viewport", "H", ["portal"], "FR-3.4", "LCP ≤ 2.5 s on slow 4G in the WhatsApp viewport; JS ≤ 70 KB; QR downloads as PNG", { pts: 2, formerly: "Public form pages: fast server rendering, link preview image, QR, Share on WhatsApp, prefill, UTM" }),
        t("Lighthouse CI budgets for form pages", "M", ["testing", "portal"], "NFR-02, TEST-PLAN §10", "CI fails when a form page breaks the budget", { pts: 1 }),
      ]),
      story("Trusted submissions", "As a planner, I want real phone numbers and no spam, so that my team only follows up genuine enquiries.", [
        t("Phone number check without a code: format, country and duplicate check", "M", ["api", "portal"], "FR-3.4, FR-3.6", "Form never asks for a one-time code; bad numbers get a clear message", { pts: 2, done: true, formerly: "Phone OTP (WhatsApp first, SMS fallback)" }),
        t("Spam protection: Turnstile, honeypot, rate limits", "H", ["api", "portal", "security"], "FR-3.6", "Floods blocked; normal users never challenged", { pts: 2 }),
        t("Spam protection without a challenge: honeypot, time trap, per-phone and per-form limits", "H", ["api", "portal", "security"], "FR-3.6", "Bots and floods dropped or refused; people never see a challenge", { pts: 2, done: true }),
      ]),
      story("Every submission becomes a lead", "As a planner, I want each submission turned into a lead with consent recorded, so that nothing is copied by hand.", [
        t("Submission pipeline: validate, normalise phone, upsert contact, create lead, record consent", "H", ["api"], "TDD §14.2", "Same person in different phone formats becomes one contact", { pts: 3, done: true }),
      ]),
    ]),
    feature("Leads inbox and pipeline", "Inbox, notifications, pipeline board, lead detail and clean-up tools.", [
      story("See and answer every enquiry in one place", "As a sales planner, I want all enquiries in one live inbox with alerts, so that no lead waits for a reply.", [
        t("Email and push notifications plus per-user preferences", "H", ["api"], "FR-13.1, FR-13.6", "Each message records channel, status and error", { pts: 5 }),
        t("Inbox: list, filters, saved views, real-time updates", "H", ["admin", "realtime"], "FR-3.11", "New submission appears within 3 s without a refresh", { pts: 3, done: true }),
        t("Response-time indicator and 'Needs reply' list", "M", ["admin"], "FR-3.18", "Median first reply time on the dashboard", { pts: 2, done: true }),
        v("Click through enquiry form → inbox: submit the public form on a phone and see it in the inbox", "H", ["portal", "admin"], "FR-3.4, FR-3.11", "The enquiry shows in the inbox within seconds with the right name, phone and answers", { pts: 1, hours: 0.5 }),
      ]),
      story("Move leads through the pipeline", "As a sales planner, I want a pipeline with notes and follow-ups, so that I always know the next step for each lead.", [
        t("Pipeline board with stages and lost reasons", "H", ["admin"], "FR-3.12", "Stage changes recorded in the timeline", { pts: 3, done: true }),
        t("Lead detail: timeline, notes with @mentions, follow-up reminders", "H", ["admin", "api"], "FR-3.13", "Reminder fires at its time", { pts: 3, done: true }),
        v("Click through the pipeline: drag leads between stages, mark one lost with a reason, check the timeline", "H", ["admin"], "FR-3.12, FR-3.13", "Stage changes stick after a reload and show on the lead timeline", { pts: 1, hours: 0.5 }),
      ]),
      story("Keep the lead list clean", "As an agency owner, I want duplicates merged, leads assigned fairly and bulk tools, so that the list stays useful as it grows.", [
        t("Duplicate detection and merge", "M", ["api", "admin"], "FR-3.14", "Merge keeps every timeline entry", { pts: 3, done: true }),
        t("Assignment rules: round-robin or by form", "M", ["api"], "FR-3.15", "9 leads across 3 planners → 3 each", { pts: 2, done: true }),
        t("Bulk actions and CSV import/export for leads", "M", ["admin", "api"], "FR-3.17", "200 leads updated within 5 s; import reports failed rows", { pts: 3, done: true }),
      ]),
    ]),
    feature("Forms and inbox release checks", "Feature tests.", [
      story("Forms and inbox verified end to end", "As the owner, I want forms, share links and the inbox covered by feature tests, so that a release never loses a lead.", [
        t("Feature tests: forms, share link, inbox, pipeline", "H", ["testing"], "TEST-PLAN §8.1, AT-02", "leads/*.feature (web forms and inbox) pass", { pts: 3 }),
      ]),
    ]),
  ]),
  epic(4, "p4-channels", "WhatsApp and Facebook", "2027-02-28", "Agencies talk to leads on WhatsApp and capture Facebook leads without leaving Rally.", [
    feature("Meta platform connection", "Webhooks, Facebook Login for Business and health metrics.", [
      story("Receive Meta events safely", "As the platform owner, I want every Meta webhook verified and queued, so that no message or lead is lost or forged.", [
        t("Meta webhook endpoint: verify challenge, check signature, store, queue", "U", ["api", "meta", "security"], "TDD §12.3, §14.4", "Bad signature → 400 and nothing stored; duplicates ignored", { pts: 2 }),
      ]),
      story("Connect the agency's Facebook assets", "As an agency owner, I want to connect my Pages, ad account and Pixel in a few clicks, so that I don't handle tokens myself.", [
        t("Facebook Login for Business: connect Pages, ad accounts and Pixel", "M", ["api", "admin", "meta"], "FR-12.1, TDD §15", "Connected assets listed; disconnect removes tokens", { pts: 3 }),
      ]),
      story("Meta health metrics", "As the on-call developer, I want Meta usage, errors and token expiry measured, so that I act before WhatsApp stops working.", [
        t("Meta and WhatsApp metrics: calls, errors, app usage, token days left, messages by kind", "M", ["api", "meta", "monitoring"], "TDD §23.4, ops/datadog/dashboards/integrations-quotas.json", "Meta section of the quotas dashboard fills; meta-token-expiry and meta-rate-limit monitors evaluate", { pts: 2 }),
      ]),
    ]),
    feature("WhatsApp", "Cloud API adapter, inbox conversations, templates, Flows and consent.", [
      story("Chat with leads on WhatsApp from the inbox", "As a sales planner, I want to read and answer WhatsApp chats in Rally, so that every conversation is shared with the team.", [
        t("Channel interface and WhatsApp Cloud API adapter with status webhooks", "H", ["api", "meta"], "FR-3.8, TDD §14.3", "Delivered and read receipts shown", { pts: 5 }),
        t("WhatsApp conversations in the inbox: 24-hour window timer and template picker", "H", ["admin", "meta"], "FR-3.8", "Outside the window only templates can be chosen", { pts: 3 }),
        t("Message templates: registry, submit to Meta, track approval", "H", ["api", "meta"], "FR-13.2, setup guide Part G", "Rejected template shows Meta's reason", { pts: 3 }),
      ]),
      story("Forms inside WhatsApp", "As a client, I want to fill the form inside the chat, so that I never leave WhatsApp.", [
        t("WhatsApp Flows: generate from form schema, publish, send, handle nfm_reply", "H", ["api", "meta"], "FR-3.7, TDD §10.1", "Completed Flow appears in the inbox within 10 s", { pts: 8 }),
        t("Endpoint Flows with encryption for live capacity data", "L", ["api", "meta"], "TDD §14.4, setup guide Part F", "Flow shows live remaining seats", { pts: 5 }),
      ]),
      story("WhatsApp consent", "As a client, I want to stop messages with one word, so that I'm only contacted when I want to be.", [
        t("WhatsApp opt-in and opt-out (STOP / বন্ধ)", "H", ["api", "meta"], "FR-13.5, BRL-12", "No template reaches an opted-out number", { pts: 2 }),
      ]),
    ]),
    feature("Facebook", "Lead Ads and Messenger.", [
      story("Facebook leads and Messenger in the inbox", "As a sales planner, I want Facebook leads and Messenger chats in the inbox, so that I don't check another app.", [
        t("Facebook Lead Ads: leadgen webhook, fetch lead, field mapping, 90-day backfill", "M", ["api", "meta"], "FR-3.9, TDD §10.2", "Test lead appears within 30 s", { pts: 3 }),
        t("Messenger conversations in the inbox", "L", ["api", "meta"], "FR-3.10", "Messages thread per person; replies arrive", { pts: 3 }),
      ]),
    ]),
    feature("WhatsApp and Facebook release checks", "Fixtures, feature tests and manual checks on Meta's test tools.", [
      story("WhatsApp and Facebook verified end to end", "As the owner, I want Meta flows tested against fixtures and the real test number, so that Meta changes don't break us unnoticed.", [
        t("Meta WireMock fixtures and nightly drift check against the test number", "M", ["testing", "meta"], "TEST-PLAN §5", "Shape drift opens an issue", { pts: 2 }),
        t("Feature tests: WhatsApp Flow, inbox window, Lead Ads, consent", "H", ["testing"], "AT-03, AT-04", "leads/whatsapp-*.feature, lead-ads.feature, comms/consent.feature pass", { pts: 3 }),
        t("Manual check on the Meta test number and Lead Ads Testing Tool", "M", ["testing", "meta"], "TEST-PLAN §15", "Checklist items for WhatsApp and Lead Ads ticked", { pts: 1 }),
      ]),
    ]),
  ]),
  epic(5, "p5-sales", "Clients, quotes, storefront and invoices", "2027-03-21", "Customers browse and book from the agency's storefront, clients follow everything on one booking page, and money goes straight into the agency's account.", [
    feature("Clients and quotes", "Clients, catalogue, quote builder, PDFs and conversion to events.", [
      story("Client records and catalogue", "As a planner, I want clients and a priced catalogue in one place, so that quotes take minutes, not hours.", [
        t("Clients module", "H", ["api", "admin"], "FR-4.1", "Client page shows lifetime revenue and history", { pts: 3, done: true }),
        t("Catalogue items and packages", "H", ["api", "admin"], "FR-4.2", "Price changes don't alter sent quotes", { pts: 3, done: true }),
        t("Convert lead to client with draft quote, or to guest", "H", ["api", "admin"], "FR-3.16", "Converted records carry the form answers", { pts: 2, done: true }),
      ]),
      story("Build and send quotes", "As a planner, I want to build a priced quote and send it as a PDF or WhatsApp link, so that the client can say yes the same day.", [
        t("Quote builder: per-head pricing, discounts, VAT, internal margin", "H", ["admin", "api"], "FR-4.3", "Guest count updates per-head lines; margin never reaches the portal", { pts: 5, done: true }),
        t("Low-margin quote approval", "M", ["api", "admin"], "FR-4.4", "Planner can't send below the threshold", { pts: 2, done: true }),
        t("PDF rendering with headless Chromium and Bangla fonts", "H", ["api", "jobs"], "ADR-012", "Bangla conjunct letters render correctly", { pts: 3 }),
        t("Send quote by email or WhatsApp with open tracking", "H", ["api"], "FR-4.5", "First open recorded on the lead timeline", { pts: 2, done: true }),
        t("Quote expiry and reminder", "M", ["api", "jobs"], "FR-4.8, BRL-03", "Expired quote can't be accepted", { pts: 1, done: true }),
      ]),
      story("Accepted quote becomes an event", "As a planner, I want an accepted quote to create the event, invoices and budget, so that nothing is set up twice.", [
        t("On acceptance: create event, invoices from schedule, budget from costs", "H", ["api"], "FR-4.7, TDD §10.1", "All created within 5 s; deposit link sent", { pts: 3, done: true }),
      ]),
    ]),
    feature("Client booking page", "One page per booking from a shared link: progress, quote, payments, approvals, plan and WhatsApp.", [
      story("One booking page, no sign-in", "As a client, I want everything about my booking on one page I open from a link, so that booking never feels hard.", [
        t("Booking page: progress, what needs me now and the quote, opened from the private link", "H", ["portal"], "FR-5.1, FR-2.8", "Shows only this booking; no sign-in or code; LCP ≤ 2.5 s on slow 4G", { pts: 3, formerly: "Portal: magic-link session and client home", done: true }),
        t("Booking page quote: accept or ask for changes, see every line", "H", ["portal", "api"], "FR-4.6, FR-5.2", "Accepted quote is locked; a change request creates a new version", { pts: 3, formerly: "Portal quote view: accept, request changes, compare versions", done: true }),
        t("sales.booking_view read model fed by events from money, events and comms", "H", ["api"], "TDD §6.4b, ADR-018", "Booking page loads from one query; it updates within 5 s of a payment", { pts: 3 }),
      ]),
      story("Approve, pay and talk from the page", "As a client, I want to approve changes, pay and reach my planner from the same page, so that nothing gets lost in chats.", [
        t("Booking page approvals for menu, décor and budget changes", "M", ["portal", "api"], "FR-5.4", "Approved budget change updates the event", { pts: 3, formerly: "Portal approvals for menu, décor and budget changes" }),
        t("Booking page plan, shared documents, and WhatsApp and Call buttons", "M", ["portal"], "FR-5.5, FR-5.6", "Buttons open WhatsApp or the dialler with the planner's number", { pts: 2, done: true, formerly: "Portal event view, shared documents and messages" }),
        t("WhatsApp and Call buttons on the booking page", "M", ["portal"], "FR-5.6", "Buttons open WhatsApp with the booking named, or the dialler, with the agency's number", { pts: 1, done: true }),
      ]),
    ]),
    feature("Agency storefront", "Each agency's public site where customers browse offers by event type, see the gallery and book.", [
      story("Offers that fit the business", "As an agency owner, I want offers laid out for my kind of business, so that a tour looks like a tour and a wedding package looks like a wedding.", [
        t("Business type at sign-up and offer types: tour, wedding, conference, concert or show, custom", "H", ["api", "admin"], "FR-15.1, BR-41", "Each type comes with its own default sections", { pts: 2 }),
        t("Offer editor: type picker, gallery up to 40 photos and video links, sections, booking rules", "H", ["admin", "api"], "FR-15.2, FR-15.3", "Matches docs/design/screens/admin/OfferEditor.dc.html; images resized and stored in R2", { pts: 5 }),
        t("Tour departures with seats, prices and sold-out dates", "H", ["api", "admin"], "FR-15.4", "Seats never go below zero", { pts: 3 }),
        t("Storefront offers list in the admin with visits and bookings", "M", ["admin"], "FR-15.9", "Matches docs/design/screens/admin/Storefront.dc.html", { pts: 2 }),
      ]),
      story("Browse and book without an account", "As a customer, I want to browse offers with photos and every detail, then book in one short form, so that booking takes a minute.", [
        t("Storefront home: offers by place, date and type, agency branding, Bangla and English", "H", ["portal"], "FR-15.5, FR-1.6", "LCP ≤ 2.5 s on slow 4G; works on the agency's own domain", { pts: 3 }),
        t("Offer pages laid out by type: gallery, day by day, route, packages, agenda, tickets", "H", ["portal"], "FR-15.6", "Tour, wedding and conference pages match the storefront designs", { pts: 5 }),
        t("Short booking form with a 15-minute seat hold, pay a deposit or pay later", "U", ["portal", "api", "payments"], "FR-15.7, TDD §6.4b", "Two customers never get the last seat; the booking link is sent on WhatsApp", { pts: 5 }),
        t("Storefront SEO and link previews: Open Graph image from the cover photo, sitemap", "M", ["portal"], "FR-15.8", "Shared link shows the cover photo in WhatsApp and Facebook", { pts: 2 }),
        t("Feature tests: storefront browse and book, booking page", "H", ["testing"], "AT-15, AT-16, TEST-PLAN §6", "storefront/ and booking/ features pass in CI", { pts: 3 }),
      ]),
    ]),
    feature("Invoices and payments", "Money maths, gateways, invoices, refunds, ledger and reconciliation.", [
      story("Money maths that never loses a poisha", "As a finance user, I want amounts stored and split exactly, so that totals always add up.", [
        t("Money helpers: minor units, largest-remainder rounding, property tests", "U", ["shared", "payments"], "ADR-010, TEST-PLAN §9.3", "fast-check suites pass for totals, splits and conversions", { pts: 2, done: true }),
      ]),
      story("Agencies take payments directly", "As an agency owner, I want clients to pay into my own Stripe or SSLCommerz account, so that Rally never holds my money.", [
        t("PaymentGateway interface and webhook processing pipeline", "U", ["api", "payments"], "TDD §12.1, §12.3", "Duplicate and out-of-order webhooks give exactly one payment", { pts: 5 }),
        t("Stripe Connect onboarding (Standard accounts, direct charges)", "H", ["api", "payments"], "FR-10.1, TDD §10.5", "account.updated makes the provider Active", { pts: 3 }),
        t("SSLCommerz adapter: session, IPN with validation API, refunds", "H", ["api", "payments"], "FR-10.1, TDD §12.2", "IPN with a wrong amount is rejected", { pts: 5 }),
      ]),
      story("Invoice and collect", "As a finance user, I want invoices paid online or recorded offline, with reminders, so that I get paid on time.", [
        t("Invoices: numbering, VAT, partial payments, statuses", "H", ["api", "admin"], "FR-10.2, BRL-09", "Voided invoice keeps its number", { pts: 3, done: true }),
        t("Pay invoices online from the portal", "H", ["portal", "payments"], "FR-10.3, FR-5.3", "Invoice paid within 1 min of the webhook; receipt emailed", { pts: 3, done: true }),
        t("Offline payments and verification", "H", ["api", "admin"], "FR-10.4", "Unverified reports don't count as paid", { pts: 2, done: true }),
        t("Overdue invoice reminders", "M", ["api", "jobs"], "FR-10.10", "Reminders stop once paid", { pts: 1, done: true }),
      ]),
      story("Refunds, ledger and reconciliation", "As a finance user, I want refunds, a ledger and a daily check against the gateway, so that every payment is accounted for.", [
        t("Refunds within refund terms", "H", ["api", "payments"], "FR-10.7, TDD §10.4", "Can't refund more than was paid", { pts: 3 }),
        t("Payments ledger", "H", ["api", "admin"], "FR-10.8, TDD §12.4", "Ledger totals equal payments minus refunds", { pts: 3, done: true }),
        t("Daily reconciliation job and mismatch list", "M", ["api", "jobs", "payments"], "FR-10.9", "Missing payment listed next morning with one-click import", { pts: 3 }),
        t("Webhook and payment metrics: received, processed on time, rejected, lag, payments, reconciliation mismatches", "H", ["api", "payments", "monitoring"], "TDD §23.4, ops/datadog/dashboards/webhooks-payments.json", "Webhooks and payments dashboard fills; webhook-on-time SLO has data", { pts: 2 }),
      ]),
    ]),
    feature("Sales and payments release checks", "Feature tests and manual gateway checks.", [
      story("Lead to booked event verified end to end", "As the owner, I want the whole journey from lead to paid deposit tested, so that the money path never breaks.", [
        t("Feature tests: sales, portal, payments and the lead-to-booked-event journey", "H", ["testing"], "AT-05, AT-06, TEST-PLAN §8.2", "sales/, portal/, payments/ and journeys/lead-to-booked-event pass", { pts: 5 }),
        t("Manual: Stripe CLI and SSLCommerz sandbox payments and refunds", "M", ["testing", "payments"], "TEST-PLAN §15", "Checklist items for payments ticked", { pts: 1 }),
      ]),
    ]),
  ]),
  epic(6, "p6-operations", "Events, vendors, expenses and profit", "2027-04-11", "Plan events, book vendors, track expenses against budgets and see the profit of every event.", [
    feature("Event planning", "Workspace, templates, agenda, tasks, documents and guests.", [
      story("Plan an event in one workspace", "As a planner, I want each event's agenda, templates and run sheet in one workspace, so that the whole team plans from the same page.", [
        t("Event workspace and statuses", "H", ["api", "admin"], "FR-6.1, BRL-04", "Deposit paid → Confirmed; Closed only from Completed", { pts: 3, done: true }),
        t("Event templates: wedding, corporate, conference, tour", "M", ["api"], "FR-6.2", "Wedding template adds 3 days with sessions and tasks", { pts: 2, done: true }),
        t("Agenda builder timeline with conflict flags", "H", ["admin"], "FR-6.3", "Overlaps and double-booked staff show in red", { pts: 5, done: true }),
        t("Run sheet PDF", "L", ["api"], "FR-6.8", "Sessions, vendors, staff and contacts in time order", { pts: 2, done: true }),
      ]),
      story("Event tasks and documents", "As a planner, I want tasks with due dates and shared documents, so that nothing is forgotten before the day.", [
        t("Tasks with relative due dates and overdue reminders", "H", ["api", "admin"], "FR-6.4", "Moving the event date moves relative due dates", { pts: 3, done: true }),
        t("Event documents: upload, open, remove, and who each is shared with", "M", ["api", "admin"], "FR-6.5", "PDF or picture up to 20 MB by signed URL; sharing flags for the client and each booked vendor", { pts: 2, done: true }),
        t("Shared event documents on the client's booking page", "M", ["portal", "api"], "FR-6.5, FR-5.5", "Only documents shared with the client are listed; downloads go through the private link and expire in 10 minutes", { pts: 1, done: true }),
        t("Shared event documents on the vendor link", "M", ["portal", "api"], "FR-6.5, FR-7.3", "Only documents shared with that vendor's booking are listed", { pts: 1, formerly: "Shared event documents on the booking page and vendor link" }),
      ]),
      story("Guest list and RSVPs", "As a planner, I want the guest list and RSVPs managed with the client, so that headcounts are always right.", [
        t("Guests and RSVPs: groups, plus-ones, notes", "H", ["api", "admin"], "FR-6.6", "RSVP answers update guests; live counts", { pts: 3, done: true }),
        t("Client guest-list import in the portal", "M", ["portal"], "FR-5.7", "500-guest CSV with row-level errors", { pts: 2 }),
      ]),
    ]),
    feature("Vendors", "Directory, bookings, purchase orders, vendor links, bills and ratings.", [
      story("Vendor directory and bookings", "As a planner, I want vendors, bookings and purchase orders per event, so that I know who is booked and at what price.", [
        t("Vendor directory with encrypted payment details", "H", ["api", "admin"], "FR-7.1, BRL-15", "Payment details visible to Finance and Owner only", { pts: 3, done: true }),
        t("Vendor bookings per event", "H", ["api", "admin"], "FR-7.2", "Confirmed bookings count as event costs", { pts: 2, done: true }),
        t("Purchase orders", "M", ["api"], "FR-7.3", "Unique PO number with vendor link", { pts: 1, done: true }),
        t("Vendor ratings", "L", ["admin"], "FR-7.6", "Average rating in the directory", { pts: 1, done: true }),
      ]),
      story("Vendors confirm and bill by link", "As a vendor, I want to confirm bookings and send invoices from a link, so that I don't need an account.", [
        t("Vendor link: confirm, schedule, map, upload invoice", "M", ["portal"], "FR-7.4, TDD §10.11", "Upload creates a draft bill", { pts: 3 }),
        t("Vendor bills, payables and aging", "H", ["api", "admin"], "FR-7.5", "Totals match the P&L", { pts: 3, done: true }),
      ]),
    ]),
    feature("Expenses and budgets", "Receipts, approvals, splits, budgets and reimbursements.", [
      story("Record and approve expenses", "As field staff, I want to log an expense with a photo and have it approved quickly, so that I get my money back.", [
        t("Expenses with receipt photos", "H", ["api", "admin"], "FR-11.1", "Receipts compressed to ≤ 1 MB", { pts: 3, done: true }),
        t("Expense approval by role limits", "H", ["api"], "FR-11.2, BRL-07, TDD §10.10", "No self-approval above the limit", { pts: 2, done: true }),
        t("Expense splits and rebillable items", "M", ["api"], "FR-11.5", "Splits add up exactly", { pts: 2, done: true }),
      ]),
      story("Budgets that warn early", "As a planner, I want alerts at 80% and 100% of budget, so that I can act before the event loses money.", [
        t("Budgets with 80% and 100% alerts", "H", ["api", "admin"], "FR-11.3", "One alert per threshold", { pts: 2, done: true }),
      ]),
      story("Reimburse staff", "As a finance user, I want to settle up staff who paid out of pocket, so that nobody is owed money after an event.", [
        t("Reimbursements and settle-up", "M", ["api", "admin"], "FR-11.4", "Every balance settles to zero in ≤ n − 1 transfers", { pts: 3, done: true }),
      ]),
    ]),
    feature("Profit per event", "P&L, close lock and multi-currency.", [
      story("Profit and loss per event", "As an agency owner, I want the profit of every event, in BDT or USD, so that I know which events are worth doing.", [
        t("Event P&L and close lock", "H", ["api", "admin"], "FR-11.6, BRL-14", "Figures match the ledger; closing locks them", { pts: 3, done: true }),
        t("Multi-currency with daily FX job", "M", ["api", "jobs"], "FR-11.7, BRL-08", "Past documents never change with new rates", { pts: 3 }),
      ]),
    ]),
    feature("Operations release checks", "Feature tests.", [
      story("Events to closed P&L verified end to end", "As the owner, I want events, vendors and expenses tested up to the closed P&L, so that profit figures can be trusted.", [
        t("Feature tests: events, vendors, expenses and the close-event journey", "H", ["testing"], "AT-08, AT-09, TEST-PLAN §8.6", "events/, vendors/, expenses/ and journeys/close-event pass", { pts: 3 }),
      ]),
    ]),
  ]),
  epic(7, "p7-maps", "Maps and routing", "2027-04-25", "Venues on the map, itineraries with real travel times, shuttles, and Maps costs under control.", [
    feature("Venues and maps", "Maps provider, Places search, event maps and directions.", [
      story("Venues on the map", "As a planner, I want to find venues and see them on the event map, so that I plan with real locations.", [
        t("MapsProvider interface with Google and fake providers", "H", ["api", "maps"], "TDD §13.4", "Tests and keyless demo use the fake provider", { pts: 2 }),
        t("Venues with Places autocomplete (session tokens) through the API", "H", ["api", "admin", "maps"], "FR-8.1, TDD §13.1", "Place ID stored; pin can be moved", { pts: 3 }),
        t("Event map in admin and portal", "H", ["admin", "portal", "maps"], "FR-8.2", "All event places with category icons", { pts: 3 }),
      ]),
      story("Guests find the venue", "As a guest, I want directions from my confirmation or ticket, so that I arrive on time.", [
        t("Navigate deep links to Google Maps", "H", ["portal", "mobile"], "FR-8.7", "Opens Google Maps with the destination", { pts: 1 }),
        t("Venue map and directions in confirmations", "M", ["api", "portal"], "FR-8.8", "In email, WhatsApp and the app", { pts: 1 }),
      ]),
    ]),
    feature("Routing and transport", "Itineraries, travel-time conflicts, stop order and shuttles.", [
      story("Itineraries with real travel times", "As a planner, I want travel times checked against the agenda, so that the schedule is actually possible.", [
        t("Itineraries with Routes API and route caching", "H", ["api", "maps"], "FR-8.3, TDD §10.9, §13.3", "Reordering recalculates within 2 s", { pts: 5 }),
        t("Travel-time conflict check in the agenda", "H", ["api", "admin"], "FR-8.4", "Shows 'Needs 48 min, has 30 min'", { pts: 2 }),
        t("Stop-order optimisation", "M", ["api", "maps"], "FR-8.5", "Suggested order with time saved", { pts: 3 }),
      ]),
      story("Shuttles and vehicles", "As a transport lead, I want vehicles and shuttle runs planned per event, so that every guest has a ride.", [
        t("Vehicles and shuttle runs", "H", ["api", "admin"], "FR-8.6", "Guests can't exceed capacity", { pts: 3 }),
      ]),
    ]),
    feature("Maps cost control", "Counters, quotas and budget alerts.", [
      story("Maps costs stay within budget", "As the platform owner, I want Maps usage counted and capped per agency, so that one agency can't run up our Google bill.", [
        t("Maps cost guard: per-tenant counters, quotas, budget alert", "H", ["api", "maps"], "TDD §13.2, BRD R3", "Plan quota blocks extra calls; alert at 80%", { pts: 3 }),
        t("Google Maps metrics: calls by API and plan, quota used", "M", ["api", "maps", "monitoring"], "TDD §23.4, §13.2", "Maps section of the quotas dashboard fills; maps-quota monitor evaluates", { pts: 1 }),
      ]),
    ]),
    feature("Maps release checks", "Feature tests.", [
      story("Logistics verified end to end", "As the owner, I want venues, itineraries and shuttles tested with the fake maps provider, so that routing never breaks quietly.", [
        t("Feature tests: logistics", "H", ["testing"], "AT-10", "logistics/*.feature pass with the fake maps provider", { pts: 2 }),
      ]),
    ]),
  ]),
  epic(8, "p8-event-day", "Tickets, check-in and live operations", "2027-05-09", "Sell tickets, check guests in offline, and run the day with a live map of staff and shuttles.", [
    feature("Ticketing", "Ticket types, checkout with holds, promo codes and signed QR tickets.", [
      story("Sell tickets without overselling", "As an agency owner, I want tickets sold online with holds and promo codes, so that I never sell more seats than I have.", [
        t("Ticket types: price, quantity, sales window, per-order limit", "H", ["api", "admin"], "FR-6.7", "Sales stop at quantity or window end", { pts: 2, done: true }),
        t("Ticket checkout with 10-minute holds and no overselling", "U", ["api", "portal", "payments"], "FR-10.5, BRL-06, TDD §10.3", "Two buyers never get the last seat; holds release within 1 min", { pts: 5 }),
        t("Promo codes", "M", ["api", "portal"], "FR-10.6", "Clear message for invalid or used-up codes", { pts: 2 }),
      ]),
      story("Tickets that work offline", "As a guest, I want a signed QR ticket that scans without internet, so that entry is quick even with no signal.", [
        t("Signed QR tickets (Ed25519) sent by email, WhatsApp and app", "H", ["api", "security"], "TDD §18.3", "Tickets issued within 30 s of payment", { pts: 3 }),
        t("Event pack endpoint for offline scanners", "H", ["api"], "FR-9.5, TDD §10.7", "Pack has tickets, names, types and the public key", { pts: 2 }),
      ]),
    ]),
    feature("Check-in", "Batch sync and the check-in dashboard.", [
      story("Fast check-in at the door", "As a door scanner, I want scans to sync later and conflicts to be listed, so that the queue keeps moving.", [
        t("Check-in batch sync: first scan wins, conflicts listed", "H", ["api"], "FR-9.5", "Same client_ref twice counts once", { pts: 3 }),
        t("Check-in dashboard", "H", ["admin", "realtime"], "FR-9.6", "Counts update within 3 s", { pts: 2 }),
      ]),
    ]),
    feature("Live operations", "Shifts, live map, shuttle tracking, incidents, staff broadcast and event-day metrics.", [
      story("See staff and shuttles live", "As an event lead, I want to see staff and shuttles on a live map, so that I can fix problems before guests notice.", [
        t("Shifts and on-duty switch with consent", "H", ["api"], "FR-9.1, BRL-13", "Off duty stops sharing within 10 s", { pts: 2 }),
        t("Live ops map with location stream", "H", ["admin", "realtime", "maps"], "FR-9.2, TDD §10.8", "Positions within 3 s; stale after 2 min", { pts: 5 }),
        t("Shuttle run tracking with ETA and delay alerts", "M", ["api", "admin"], "FR-9.3", "Delay over 10 min alerts the ops lead", { pts: 3 }),
      ]),
      story("Handle incidents and talk to staff", "As an event lead, I want incidents logged and messages sent to all staff, so that everyone acts on the same information.", [
        t("Incidents with photo and severity", "M", ["api", "admin"], "FR-9.7", "High severity pushes to Admins", { pts: 2 }),
        t("Staff broadcast", "M", ["api", "admin"], "FR-9.8", "Delivered within 5 s", { pts: 2 }),
      ]),
      story("Event-day health metrics", "As the on-call developer, I want check-ins, sync results and sockets measured during the event, so that I see trouble before the venue calls.", [
        t("Event-day metrics: check-ins, sync results, staff on duty, location updates, sockets, shuttle delays", "M", ["api", "realtime", "monitoring"], "TDD §23.4, ops/datadog/dashboards/event-day.json", "Event day dashboard fills during a test with two phones; checkin-sync SLO has data", { pts: 2 }),
      ]),
    ]),
    feature("Announcements", "Reminders, quiet hours and data retention.", [
      story("Reminders and announcements", "As a planner, I want automatic reminders that respect quiet hours, so that guests are informed without being annoyed.", [
        t("Announcements and automatic reminders with quiet hours", "H", ["api", "jobs"], "FR-13.3, FR-13.4, TDD §10.12", "Scheduled sends within 1 min of their time", { pts: 3 }),
        t("Retention job: location history 30 days, webhooks 90 days", "M", ["api", "jobs"], "BRL-13, SRS §8.3", "Old rows deleted nightly", { pts: 1 }),
      ]),
    ]),
    feature("Event-day release checks", "Load tests and feature tests.", [
      story("Event day verified under load", "As the owner, I want check-in and webhooks load-tested at peak, so that the busiest hour doesn't take us down.", [
        t("k6 load tests: checkin-peak and webhook-burst", "M", ["testing"], "NFR-02, NFR-03, TEST-PLAN §10", "Thresholds met in the nightly run", { pts: 3 }),
        t("Feature tests: tickets, check-in and live ops", "H", ["testing"], "AT-07, AT-10, AT-11, TEST-PLAN §8.3, §8.4", "operations/*.feature and payments/ticket-checkout pass", { pts: 3 }),
      ]),
    ]),
  ]),
  epic(9, "p9-marketing", "Meta marketing", "2027-05-19", "Agencies' Facebook and Instagram ads optimise for real leads and sales, and they see cost per booked client.", [
    feature("Ad tracking", "Pixel, Conversions API and consent-gated measurement.", [
      story("Consent-gated tracking on the portal", "As a visitor, I want tracking to start only after I agree, so that my choice is respected.", [
        t("Meta Pixel on the portal after cookie consent", "M", ["portal", "meta"], "FR-12.2, TDD §15", "No Pixel before consent", { pts: 1 }),
        t("Datadog RUM for the portal, started only after analytics consent", "M", ["portal", "monitoring"], "TDD §23.5, TEST-PLAN §9.6", "Playwright proves no Datadog request before consent; form-page LCP shows in the Web experience dashboard", { pts: 1 }),
      ]),
      story("Server-side conversions", "As an agency owner, I want leads and sales sent to Meta from the server, so that my ads optimise for real results.", [
        t("Conversions API sender with event_id deduplication and hashed data", "M", ["api", "jobs", "meta"], "FR-12.2, TDD §15", "Test Events shows browser and server events deduplicated", { pts: 3 }),
      ]),
    ]),
    feature("Ad results", "Insights sync and the ROI report.", [
      story("Cost per booked client", "As an agency owner, I want ad spend matched to booked clients, so that I know which campaigns pay off.", [
        t("Daily ad insights sync", "M", ["api", "jobs", "meta"], "FR-12.3", "Yesterday's spend present by 07:00 Dhaka time", { pts: 2 }),
        t("ROI report: cost per lead and per booked client", "M", ["admin"], "FR-12.4", "Numbers match inbox and P&L", { pts: 3 }),
      ]),
    ]),
    feature("Publishing to Facebook", "Lead Ads drafts, Page posts and the Facebook Event kit.", [
      story("Promote events on Facebook from Rally", "As a marketer, I want to draft Lead Ads and Page posts from Rally, so that a campaign starts from the event, not from scratch.", [
        t("Lead Ads form and paused campaign drafts", "L", ["api", "meta"], "FR-12.5", "Campaigns always created PAUSED", { pts: 3 }),
        t("Facebook Page posts (now or scheduled)", "L", ["api", "meta"], "FR-12.6", "Post appears with link and image", { pts: 2 }),
        t("Facebook Event kit: description, cover image, link", "L", ["admin"], "FR-12.7", "One-click copy and download", { pts: 1 }),
      ]),
    ]),
    feature("Marketing release checks", "Feature tests and Meta's Test Events tool.", [
      story("Meta marketing verified end to end", "As the owner, I want Pixel and Conversions API events tested and seen in Test Events, so that agencies' ad data is right.", [
        t("Feature tests and manual Test Events check", "M", ["testing", "meta"], "AT-13", "marketing/*.feature pass; Test Events checked", { pts: 2 }),
      ]),
    ]),
  ]),
  epic(10, "p10-admin", "Web admin polish and reports", "2027-05-23", "A polished, accessible web admin with a dashboard, reports, audit log and search, in Bangla and English.", [
    feature("Dashboard and reports", "Home dashboard, reports and exports.", [
      story("Agency dashboard", "As an agency owner, I want one screen with pipeline, events, money and reply time, so that I know how the business is doing at a glance.", [
        t("Dashboard: pipeline, events, overdue invoices, tasks, cash, reply time", "H", ["admin"], "FR-14.1", "Loads in under 1.5 s with 2 years of data", { pts: 3, done: true }),
        v("Click through the dashboard: this week's enquiries, win rate, replies waiting and the pipeline", "M", ["admin"], "FR-14.1", "Figures match the inbox and pipeline for the demo agency", { pts: 0.5, hours: 0.5 }),
      ]),
      story("Reports and exports", "As an agency owner, I want reports I can export and get by email, so that I can share results with partners.", [
        t("Reports: funnel, revenue and margin, vendor spend, attendance, workload", "M", ["admin", "api"], "FR-14.2", "Filter by date and event type", { pts: 5 }),
        t("Report exports (PDF, CSV) and monthly email", "M", ["api", "jobs"], "FR-14.3", "PDF matches on-screen numbers", { pts: 3 }),
      ]),
    ]),
    feature("Admin usability", "Audit log screen, global search, states and visual polish.", [
      story("Audit trail screen", "As an agency owner, I want to see who changed what, so that I can answer questions and spot mistakes.", [
        t("Audit log screen with filters and export", "H", ["admin"], "FR-14.4", "Entries can't be edited", { pts: 2, done: true }),
      ]),
      story("Find anything fast", "As an agency user, I want one search box for leads, clients and events, so that I never hunt through menus.", [
        t("Global search (Ctrl/⌘-K)", "M", ["admin", "api"], "FR-14.6", "Results within 300 ms for 50,000 records", { pts: 3 }),
      ]),
      story("Polished screens", "As an agency user, I want every screen to handle loading, errors and empty data gracefully, so that the app always feels reliable.", [
        t("Loading, error and empty states on every screen", "M", ["admin", "portal"], "NFR-09", "No blank screens on slow or failed requests", { pts: 3, done: true }),
        t("Visual polish of the 'field operations' design", "M", ["design"], "SRS §6.1", "Screens reviewed against the style guide", { pts: 3 }),
      ]),
    ]),
    feature("AI help", "Drafts from a model that a person checks: quotes, replies, receipts and questions.", [
      story("AI does the typing", "As an agency user, I want AI to prepare quotes, replies, expenses and reports, so that I only check and click.", [
        t("AI: make an enquiry and a quote from a client's pasted message", "H", ["api", "admin"], "FR-16.1, FR-16.5, AI.md", "Only catalogue items at catalogue prices; nothing saved before the person confirms", { pts: 5, done: true }),
        t("AI: draft a reply to an enquiry in Bangla or English", "M", ["api", "admin"], "FR-16.2", "Phone, email and staff notes don't reach the provider; nothing is sent by Rally", { pts: 3, done: true }),
        t("AI: fill in an expense from a photo of the receipt", "M", ["api", "admin"], "FR-16.3", "Payee, amount, date and method filled in to check", { pts: 3, done: true }),
        t("AI: ask your business a question", "M", ["api", "admin"], "FR-16.4", "The AI picks the report; Rally works out the figures and shows how it read the question", { pts: 5, done: true }),
        t("AI: demo videos with the real provider", "M", ["docs", "admin"], "FR-16.1, FR-16.2, FR-16.3, FR-16.4", "One short video for each helper", { pts: 1 }),
        v("Create the AI provider key and try all four AI helpers with real messages and receipts", "H", ["admin"], "AI.md", "Bangla, English and mixed messages are read correctly, and mistakes are noted as tickets", { pts: 0.5, hours: 0.5 }),
      ]),
    ]),
    feature("Accessibility and language", "axe checks, screen readers and the Bangla pass.", [
      story("Usable with a screen reader and in Bangla", "As a user, I want the admin to work with a screen reader and in Bangla, so that nobody on the team is left out.", [
        t("Accessibility pass: axe checks and a screen-reader run", "H", ["admin", "portal", "testing"], "NFR-08", "No serious or critical axe violations", { pts: 3 }),
        t("Bangla translation pass and missing-key check in CI", "H", ["admin", "portal"], "NFR-10", "Every key exists in en and bn", { pts: 3, done: true }),
      ]),
    ]),
  ]),
  epic(11, "p11-mobile", "KMP mobile app", "2027-05-30", "One Kotlin Multiplatform app for field staff and attendees that keeps working without signal.", [
    feature("App foundation", "Sign-in, offline sync, push and language.", [
      story("Sign in on the phone", "As staff or an attendee, I want to sign in the way that suits me, so that I get to my work or my tickets quickly.", [
        t("App: choose mode; staff sign in with email or Google; client and attendee open from a link or code", "H", ["mobile", "auth"], "FR-2.1, FR-2.8, FR-5.8, FR-6.9", "Clients and attendees never need a password; tokens in Keystore and Keychain", { pts: 3, formerly: "App sign-in: staff (email, Google) and attendee (magic link, ticket code), secure storage" }),
      ]),
      story("Works without signal", "As field staff, I want my actions saved and synced later, so that a weak signal never loses work.", [
        t("Offline outbox and sync engine (WorkManager, BGTaskScheduler)", "U", ["mobile"], "TDD §18.3, NFR-11", "Queued actions sync once, in order", { pts: 8 }),
      ]),
      story("Notifications and language", "As an app user, I want push notifications in Bangla or English, so that I don't miss anything important.", [
        t("Push notifications (FCM and APNs)", "H", ["mobile"], "FR-13.1", "Invalid device tokens removed", { pts: 3 }),
        t("Bangla and English in the app", "M", ["mobile"], "NFR-10", "All strings translated", { pts: 2 }),
      ]),
    ]),
    feature("Staff mode", "Scanner, duty tracking, driver runs, expenses and incidents.", [
      story("Scan tickets at the door", "As a door scanner, I want to scan QR tickets offline, so that check-in never stops.", [
        t("Scanner: CameraX + ML Kit and AVFoundation, offline verification", "H", ["mobile"], "FR-9.4, FR-9.5", "Result within 1 s; 200 scans offline", { pts: 5 }),
      ]),
      story("Share location while on duty", "As field staff, I want location shared only while I'm on duty, with a clear indicator, so that my privacy is respected.", [
        t("Duty and location tracking with consent and indicator", "H", ["mobile"], "FR-9.1", "Sharing only while on duty", { pts: 5 }),
      ]),
      story("Drive shuttle runs", "As a driver, I want my run sheet, a map and one-tap navigation, so that I reach every stop on time.", [
        t("Maps in the app: maps-compose and GMSMapView bridge", "H", ["mobile", "maps"], "TDD §18.2", "Same RallyMap API on both platforms", { pts: 5 }),
        t("Driver runs: run sheet, stops, navigate, arrived and departed", "H", ["mobile"], "FR-8.6, FR-8.7, FR-9.3", "Boarded counts reach the ops map", { pts: 3 }),
      ]),
      story("Log expenses and incidents in the field", "As field staff, I want to log expenses and incidents with a photo, so that nothing is forgotten after the event.", [
        t("Add expense with camera, offline", "H", ["mobile"], "FR-11.1", "Syncs exactly once", { pts: 3 }),
        t("Incident reporting with photo", "M", ["mobile"], "FR-9.7", "High severity pushes to Admins", { pts: 2 }),
      ]),
    ]),
    feature("Client mode", "The client's booking in the app, opened from the booking link or QR.", [
      story("My booking in the app", "As a client, I want my booking in the app with reminders, so that I never miss a payment or approval.", [
        t("Client mode: open from App Links / Universal Links or the booking QR, no sign-in", "H", ["mobile"], "FR-5.8", "Booking link opens the app when installed, the web page when not", { pts: 3 }),
        t("Client mode screens: my booking, pay, updates and explore the agency's offers", "M", ["mobile"], "FR-5.8, FR-15", "Matches ClientBooking and ClientExplore designs; reminders 3 days before each payment", { pts: 3 }),
      ]),
    ]),
    feature("Attendee mode", "Tickets, agenda, directions and in-app purchase.", [
      story("My tickets, agenda and directions", "As an attendee, I want my tickets, agenda and directions in the app, offline, so that I have everything on the day.", [
        t("Attendee mode: tickets offline, agenda, directions, announcements", "H", ["mobile"], "FR-6.9, FR-8.8", "Ticket QR available without network", { pts: 3 }),
      ]),
      story("Buy tickets in the app", "As an attendee, I want to buy tickets in the app, so that I don't need a browser.", [
        t("Stripe PaymentSheet bridge for in-app ticket purchase", "M", ["mobile", "payments"], "TDD §18.2", "Test card purchase issues tickets", { pts: 3 }),
      ]),
    ]),
    feature("Mobile stability", "Crashlytics, AppTelemetry and the Datadog KMP SDK.", [
      story("Readable crash reports from both platforms", "As a mobile developer, I want crashes on Android and iOS with readable Kotlin stacks, so that I can fix them the same day.", [
        t("Firebase Crashlytics on Android with mapping upload and a debug 'Test crash'", "H", ["mobile", "monitoring"], "TDD §23.6, setup/monitoring.md Part I, NFR-16", "Test crash appears in Crashlytics with a readable stack", { pts: 2 }),
        t("Crashlytics on iOS with CrashKiOS and Kotlin framework dSYM upload in CI", "H", ["mobile", "ci", "monitoring"], "TDD §23.6, §20.2, setup/monitoring.md Part J", "A Kotlin crash on iOS shows a readable Kotlin stack; release.yml uploads both dSYMs", { pts: 3 }),
        t("AppTelemetry interface with Kermit writers for Crashlytics and Datadog", "M", ["mobile", "monitoring"], "TDD §23.6, §18.2", "Kotlin test with the fake passes; no personal data in breadcrumbs", { pts: 2 }),
      ]),
      story("App performance and API traces", "As a mobile developer, I want screen timings, hangs and API calls traced to the server, so that I know whether the app or the API is slow.", [
        t("Datadog Kotlin Multiplatform SDK: RUM views, Ktor resources with trace headers, ANRs and app hangs", "M", ["mobile", "monitoring"], "TDD §23.6, setup/monitoring.md Part E", "Mobile app dashboard fills; an app API call opens its server trace", { pts: 3 }),
      ]),
    ]),
    feature("Mobile release checks", "Maestro flows and the signed release.", [
      story("App tested and shipped", "As the owner, I want Maestro flows on both platforms and a signed Android build, so that every release is installable and works.", [
        t("Maestro flows: Android on PRs, iOS nightly", "H", ["mobile", "testing"], "TEST-PLAN §8.7", "checkin-offline.yaml and the other flows pass", { pts: 3 }),
        t("Signed Android release build and release.yml", "M", ["mobile", "ci"], "TDD §20.2", "APK attached to a GitHub Release", { pts: 2 }),
      ]),
    ]),
  ]),
  epic(12, "p12-launch", "Demo, deploy and launch", "2027-06-09", "A realistic demo agency, every app deployed, monitoring and alerts live, and Rally ready to show.", [
    feature("Local MVP by 20 Dec", "The smallest Rally an agency can use from enquiry to a paid, confirmed event, running locally (docs/MVP.md).", [
      story("MVP scope and documents", "As the owner, I want the MVP scope fixed and documented in easy language, so that we finish the must-haves by Sunday.", [
        t("MVP scope: must-have features for a local MVP by 20 Dec", "U", ["docs"], "docs/MVP.md", "docs/MVP.md lists what is in and out; MVP tickets carry the mvp label", { pts: 1, done: true }),
        t("Printable quote and invoice pages (browser Save as PDF)", "H", ["admin", "portal"], "FR-4.3, FR-10.1", "Print shows a clean A4 page with agency name, lines, totals and terms", { pts: 2, done: true }),
        t("User manual in easy language for every MVP screen", "H", ["docs"], "docs/USER-MANUAL.md", "Each MVP step in docs/MVP.md has a short how-to with screenshots", { pts: 3, done: true }),
        t("Technical guide: architecture, run locally, database per schema, tests", "H", ["docs"], "docs/OPERATIONS.md, docs/TDD.md", "A new developer can run, test and inspect the database from the guide alone", { pts: 2, done: true }),
        t("Tutorials: enquiry to paid booking, invoices and payments, team", "H", ["docs"], "docs/USER-MANUAL.md §12", "Written on 20 Dec against the finished MVP", { pts: 2 }),
        v("Click through the whole MVP locally: enquiry to a paid, confirmed event", "H", ["demo"], "docs/MVP.md", "Every step in docs/MVP.md works on your computer", { pts: 1, hours: 1 }),
      ]),
    ]),
    feature("Demo agency", "Seed data, demo mode and nightly reset.", [
      story("Try Rally with a realistic demo", "As a visitor, I want a ready-made demo agency I can sign into with one click, so that I see Rally working without setting anything up.", [
        t("Demo agency 'Shaadi & Co. Events' with realistic seed data", "H", ["api", "demo"], "FR-14.5", "Every module has believable data", { pts: 3, done: true }),
        t("Demo mode: blocked outbound actions, one-click role sign-in, nightly reset", "H", ["api", "demo"], "FR-14.5, BRL-16", "Reset within 5 min; blocked actions explain why", { pts: 3 }),
      ]),
    ]),
    feature("Production launch", "Legal pages, deploy, cold starts, security scan and the release checklist.", [
      story("Legal pages", "As a user, I want clear privacy, terms and data deletion pages, so that I know how my data is used.", [
        t("Privacy policy, terms and data deletion pages", "H", ["portal"], "setup guide Part B, NFR-07", "Linked from forms, portal and the Meta app", { pts: 1, done: true }),
      ]),
      story("Everything deployed", "As the owner, I want every app deployed with the right settings and kept warm, so that the first visit is fast.", [
        t("Production deploy of all apps with the TDD environment variables", "H", ["infra"], "TDD §22.3", "Live smoke tests pass", { pts: 3 }),
        t("Cold-start screen and uptime pings", "M", ["portal", "admin"], "BRD R6", "Visitors see a friendly wake-up screen", { pts: 1 }),
      ]),
      story("Pre-release checks", "As the owner, I want a security scan and the full manual checklist done, so that we launch without known holes.", [
        t("OWASP ZAP baseline and fixes", "H", ["security", "testing"], "NFR-06", "No high alerts", { pts: 2 }),
        t("Run the full pre-release manual checklist", "H", ["testing"], "TEST-PLAN §15", "All items ticked", { pts: 3 }),
      ]),
    ]),
    feature("Monitoring at launch", "Datadog dashboards, monitors and SLOs, heartbeats, the alert drill and costs.", [
      story("Dashboards, monitors and alerts live", "As the on-call developer, I want dashboards, monitors, SLOs and heartbeats live and drilled, so that I hear about problems before users do.", [
        t("Apply Datadog dashboards, monitors and SLOs and route alerts", "H", ["infra", "monitoring"], "TDD §23.8, ops/datadog/README.md, setup/monitoring.md Parts F and L", "apply.mjs creates 8 dashboards, 14 monitors and 5 SLOs; a second run only updates; alerts reach the owner", { pts: 2 }),
        t("Heartbeats for demo reset, reconciliation and FX jobs", "M", ["api", "jobs", "monitoring"], "TDD §23.7, setup/monitoring.md Part K", "A skipped job raises a Better Stack alert", { pts: 1 }),
        t("Alert drill before release", "H", ["testing", "monitoring"], "TEST-PLAN §9.6, TDD §23.10", "Rejected-webhook, heartbeat and Crashlytics alerts each arrive within 10 minutes", { pts: 1 }),
      ]),
      story("Monitoring costs under control", "As the owner, I want monitoring costs reviewed with a cheaper fallback ready, so that the free tier ending doesn't surprise us.", [
        t("Datadog cost review and switch-off plan (Grafana Cloud or none)", "L", ["infra", "monitoring"], "TDD §23.9, §24, setup/monitoring.md Part G", "Usage reviewed; switching backend needs only env changes", { pts: 1 }),
      ]),
    ]),
    feature("Launch materials", "README, screenshots, APK, demo video and the portfolio site.", [
      story("Show Rally to employers", "As the developer, I want a clear README, demo video and portfolio entry, so that people understand Rally in two minutes.", [
        t("README: screenshots, GIF, architecture diagram, live links, demo video", "H", ["docs"], "Portfolio documentation standard", "Recruiter can understand the project in a minute", { pts: 2 }),
        t("Android APK on GitHub Releases and iOS demo video", "M", ["mobile", "docs"], "PLAN.md hosting", "Links in the README", { pts: 2 }),
        t("Add Rally to the portfolio site", "L", ["docs"], "Portfolio project ideas", "Card with live demo link", { pts: 1 }),
      ]),
    ]),
  ]),
  epic(13, "p13-later", "Later phases", null, "Ideas kept for after launch.", [
    feature("Meta at scale", "Business verification and Embedded Signup.", [
      story("Agencies connect WhatsApp themselves", "As an agency owner, I want to connect my own WhatsApp number in the app, so that I don't need help from Rally's team.", [
        t("Meta business verification, app review, Tech Provider and Embedded Signup", "L", ["meta"], "setup guide Part L, BRD R1", "Agencies connect their own WhatsApp numbers", { pts: 8 }),
      ]),
    ]),
    feature("Field extras", "Receipt reading and badge printing.", [
      story("Faster field work", "As field staff, I want receipts read for me and badges printed at check-in, so that I spend less time typing.", [
        t("Receipt reading (OCR)", "L", ["api", "mobile"], "FR-11.8, BRD §7.3", "Amount and date suggested from the photo", { pts: 5 }),
        t("Badge printing at check-in", "L", ["mobile"], "SRS §11 Q4", "Badge prints after a scan", { pts: 3 }),
      ]),
    ]),
    feature("Platform growth", "Local SMS and paid hosting.", [
      story("Ready for more agencies", "As the platform owner, I want a local SMS gateway and paid hosting, so that Rally keeps up as agencies join.", [
        t("SMS gateway for Bangladesh", "L", ["api"], "SRS §11 Q2", "OTP and reminders by SMS", { pts: 3 }),
        t("Move to paid hosting: separate worker, persistent Redis, managed PostgreSQL backups", "L", ["infra"], "TDD §22.2, §24", "No cold starts; daily backups", { pts: 3, formerly: "Move to paid hosting: separate worker, persistent Redis, managed PostgreSQL backups" }),
      ]),
    ]),
  ]),
];

/** Every ticket, parents before children, ready for the TaskFlow API. */
export function tickets() {
  const list = [];
  const walk = (node, ep, parent) => {
    const kids = node.children ?? [];
    const leaves = (n) => (n.children ? n.children.flatMap(leaves) : [n]);
    const below = leaves(node);
    const priority = LEAF.has(node.type) ? node.priority : below.reduce((p, x) => (RANK[x.priority] > RANK[p] ? x.priority : p), "L");
    const areas = [...new Set(below.flatMap((x) => x.labels))];
    const refs = [...new Set(below.flatMap((x) => x.refs.split(/,\s*/)))].join(", ");
    const done = LEAF.has(node.type) ? !!node.done : below.length > 0 && below.every((x) => x.done);
    const docsLine = refs.length > 400 ? refs.slice(0, 400).replace(/,[^,]*$/, ", …") : refs;
    const description = {
      EPIC: [node.goal, "", `Phase ${ep.n}, due ${ep.due ?? "after launch"}. Docs: PLAN.md build order, BRD §13 roadmap.`, "Done when: every feature under this epic is done."],
      FEATURE: [node.summary, "", `Docs: ${docsLine}`, "Done when: every user story under this feature is done."],
      STORY: [node.userStory, "", `Docs: ${docsLine}`, "Done when: every task under this story is done."],
      TASK: [`Phase ${ep.n}: ${ep.name}${ep.due ? ` (due ${ep.due})` : ""}`, `Docs: ${node.refs}`, `Done when: ${node.doneWhen}`],
      VALIDATION: [
        `Phase ${ep.n}: ${ep.name}${ep.due ? ` (due ${ep.due})` : ""}`,
        "Human validation: only the owner can do or check this. Claude prepares everything around it.",
        `Docs: ${node.refs}`,
        `Done when: ${node.doneWhen}`,
      ],
    }[node.type];
    const mvpItem = MVP.has(node.title) || (LEAF.has(node.type) && ep.n === 12 && parent?.title === "MVP scope and documents");
    list.push({
      type: node.type,
      title: node.title,
      parent: parent?.title ?? null,
      formerly: node.formerly ?? null,
      kind: node.kind ?? null,
      done,
      points: node.pts ?? null,
      estimateHours: node.hours ?? null,
      priority: PRIORITY[priority],
      labels: [ep.label, ...(mvpItem ? ["mvp"] : []), ...(node.type === "EPIC" ? [] : areas)].slice(0, 8),
      dueDate: mvpItem ? `${MVP_DUE}T12:00:00.000Z` : ep.due ? `${ep.due}T12:00:00.000Z` : null,
      description: [...description, "", `Docs live in ${REPO.replace("https://", "")}/tree/main/docs`].join("\n"),
    });
    for (const k of kids) walk(k, ep, node);
  };
  for (const ep of epics) walk(ep, ep, null);
  return list;
}
