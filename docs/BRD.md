# Rally: Business Requirements Document (BRD)

| | |
|---|---|
| Product | Rally, SaaS for event management companies |
| Document | Business Requirements Document |
| Version | 0.1 (draft for review) |
| Date | 12 December 2026 |
| Related | [Brief plan](PLAN.md) · [SRS](SRS.md) · [TDD](TDD.md) · [Test plan](TEST-PLAN.md) |

**Change history**

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-12-12 | First draft |

---

## 1. Purpose of this document
This document explains **why** Rally is being built, **who** it serves, and **what** the business needs from it. It does not say how the software works; that is in the [SRS](SRS.md) (what the system must do) and the [TDD](TDD.md) (how it is built).

Every business requirement has an ID (`BR-xx`). The SRS traces each functional requirement (`FR-x.y`) back to these IDs.

## 2. Background and problem
Event management companies in Bangladesh plan weddings, corporate events, conferences and tours. Most of them run the business on a mix of tools that don't talk to each other:

| Where work happens today | What goes wrong |
|---|---|
| **WhatsApp chats and the Facebook Page inbox** | Enquiries get buried among hundreds of chats. Replies take hours, and the client books someone faster. Nobody knows how many enquiries came in, or from which ad. |
| **Word and Excel quotes** | A quote takes 2–3 days. Prices are copied by hand, mistakes slip in, and the margin is a guess. |
| **bKash screenshots and cash** | Deposits are checked by scrolling through the bKash app. Finance rebuilds the picture at month end. |
| **Paper receipts and personal spending** | Staff pay vendors from their own pockets. Receipts get lost, and reimbursements cause arguments. |
| **Phone calls on the event day** | Drivers, shuttles and helpers are coordinated by calling around. Late shuttles are discovered when guests complain. |
| **Printed guest lists** | Check-in queues are slow, and nobody knows how many guests have arrived. |
| **Boosted Facebook posts** | Money is spent on ads, but nobody knows which ad brought a paying client. |

The result: **lost leads, slow quotes, unknown profit, and stressful event days.** Owners only find out an event lost money after it is over.

## 3. Vision
> **Rally is the operating system for event agencies: from the first WhatsApp message to the final profit report.**

| | |
|---|---|
| **For** | event management companies with 3–50 staff |
| **who** | win clients on WhatsApp and Facebook and run events across many vendors and venues |
| **Rally is** | a web and mobile platform |
| **that** | turns chats into booked events, keeps every taka of income and cost in one place, and keeps the event day under control |
| **unlike** | spreadsheets plus WhatsApp, generic CRMs, or foreign planner software |
| **Rally** | works where Bangladeshi clients already are (WhatsApp and Facebook), takes local payments (bKash, Nagad, cards), speaks Bangla, and covers event-day logistics on Google Maps |

## 4. Goals and success measures (KPIs)
The baselines are assumptions to confirm in agency interviews (see §13).

| # | Goal | KPI | Baseline (assumed) | Target, 6 months after an agency starts |
|---|---|---|---|---|
| G1 | Convert more enquiries | Share of leads that become booked events | ~10% | 18% |
| G2 | Reply faster | Median time to first reply to a new lead | 3–6 hours | under 15 minutes |
| G3 | Quote faster | Median time from lead to quote sent | 2–3 days | same day (under 4 hours) |
| G4 | Know the margin | Share of events closed with a full profit and loss statement | close to 0% | 100% |
| G5 | Get paid faster | Share of deposits paid within 3 days of the client accepting the quote | unknown | 80% |
| G6 | Less cash handling | Share of client payments made online | under 20% | 60% |
| G7 | Smooth event day | Check-in speed per scanner | 2–3 guests a minute | 6 or more guests a minute |
| G8 | Measurable marketing | Share of Meta campaigns with a known cost per booked client | 0% | 100% |

**Platform (Rally's own) KPIs:** trial-to-paid conversion of at least 20%, monthly churn of 3% or less, net revenue retention of at least 100%, and an NPS of at least 40.

## 5. Market and business model

### 5.1 Target customers
| Segment | Typical size | Main needs |
|---|---|---|
| **Wedding planners** (holud, biye, bou-bhat, reception) | 3–15 staff, 4–20 events a month in season | Leads from Facebook and WhatsApp, packages and quotes, vendor coordination, guest RSVPs, client approvals |
| **Corporate event agencies** | 10–50 staff | Formal quotes and invoices with VAT, budgets, shuttles, check-in, reports for the client |
| **Conference and expo organisers** | 5–30 staff | Registration forms, paid tickets, agendas, check-in at scale |
| **Tour and trip organisers** | 3–15 staff | Multi-stop routes, vehicles, per-person payments, expense splits |

**Geography:** Bangladesh first (Dhaka, Chattogram, Sylhet), then Nepal and Sri Lanka, and diaspora weddings organised from abroad.

**What these users have in common:**
- they work from their phones
- WhatsApp is their main tool
- payments come by bKash, Nagad, bank transfer and cash
- they mix Bangla and English
- they are sensitive to price, so plans are priced in BDT

### 5.2 Value for each user
| User | What Rally gives them |
|---|---|
| Agency owner | One view of leads, bookings, cash and profit; less dependence on any one planner's phone |
| Planner | Every enquiry in one inbox; quotes in minutes from packages; tasks and agendas that keep themselves up to date |
| Finance | Payments confirmed automatically; receipts attached to every expense; profit for every event |
| Field staff and drivers | A run sheet on the phone, navigation in one tap, and fast check-in even without internet |
| Client | A clear quote, online payment, progress updates, and approvals without endless calls |
| Guest | A short form that opens inside WhatsApp or Facebook; a ticket and directions on their phone |
| Vendor | Clear bookings and schedules; an easy way to send invoices |

### 5.3 Revenue model
- **Subscription per agency** (SaaS), billed monthly or annually.
- **Add-ons:** extra WhatsApp numbers, extra users, and SMS credits passed through at cost plus a margin.
- **No cut of client or ticket payments by default.** Money goes straight to the agency. The design allows an optional platform fee later (§9 of the TDD).

### 5.4 Plans (indicative, to be validated)
| | **Starter** | **Pro** | **Business** |
|---|---|---|---|
| Price a month | ৳2,900 (about $24) | ৳7,900 (about $65) | ৳19,900 (about $165) |
| Users | 3 | 10 | 30 |
| Active events | 5 | 25 | Unlimited |
| New leads a month | 300 | 2,000 | 10,000 |
| Web forms and WhatsApp share links | ✓ | ✓ | ✓ |
| Quotes, invoices, SSLCommerz payments | ✓ | ✓ | ✓ |
| Booking page and vendor links | — | ✓ | ✓ |
| WhatsApp Cloud API number (Flows, templates) | — | 1 | 3 |
| Facebook Lead Ads and Messenger | — | ✓ | ✓ |
| Stripe Connect (international cards) | — | ✓ | ✓ |
| Maps, routing and live operations | Venues only | ✓ | ✓ |
| Meta marketing (Pixel, ROI, ad drafts) | — | ✓ | ✓ |
| Custom domain and full branding | — | ✓ | ✓ |
| API access, priority support | — | — | ✓ |

- **Annual billing:** two months free.
- **Trial:** 14 days of Pro, no card needed.

### 5.5 Alternatives and how Rally differs
| Alternative | Strengths | Gaps for these agencies |
|---|---|---|
| WhatsApp, Facebook Page, Excel and bKash | Free and familiar | No structure, no history, no profit view, everything lives on one person's phone |
| Generic CRMs (free CRMs, Zoho-style suites) | Good sales pipelines | No vendors, event operations, routing or ticketing; limited local payment and WhatsApp-form support |
| Ticketing platforms | Ticket sales and check-in | Built for the event organiser, not for an agency managing clients, quotes and vendors |
| Foreign planner and agency software | Proposals and booking pages | Priced in USD; no bKash, Nagad or SSLCommerz; no Bangla; no forms inside WhatsApp; weak on event-day logistics |

**What only Rally offers:**
1. Forms and conversations native to WhatsApp and Facebook, in one inbox.
2. Local payments that go straight to the agency.
3. Profit for every event, from the quote through vendor costs and expenses.
4. Event-day logistics on Google Maps: routes, shuttles and live tracking.
5. A field-staff app that works offline.
6. Bangla and English.

## 6. Stakeholders and personas

### 6.1 Stakeholders
| Stakeholder | Interest | Involvement |
|---|---|---|
| Platform owner (Rally) | Revenue, retention, low support cost | Builds and runs Rally; uses the platform console |
| Agency owner | Growth, cash flow, margin, control | Buyer and main user; approves the plan purchase |
| Planner (account manager) | Close leads, run events smoothly | Daily user of the inbox, quotes and events |
| Finance officer | Accurate money records | Invoices, payments, expenses, reconciliation |
| Field staff, scanner, driver | Clear instructions on the day | Mobile app user |
| Client | A great event at an agreed price, without surprises | Portal user; approves and pays |
| Guest or attendee | Easy registration, directions, quick entry | Forms, tickets, app |
| Vendor | Clear orders and on-time payment | Vendor link |
| External platforms (Meta, Google, Stripe, SSLCommerz) | Their policies and terms | Approve apps and templates; process data and payments |

### 6.2 Personas
| Persona | Story | Needs from Rally |
|---|---|---|
| **Nusrat, agency owner.** Runs a 12-person wedding agency in Dhaka. | Gets 60–100 enquiries a week in season, spread over three planners' phones. Learns an event lost money only weeks later. | A live pipeline, profit per event, cash collected, and no dependence on any one planner's phone. |
| **Tanvir, planner.** | Handles 40 WhatsApp chats a day and builds quotes in Excel late at night. | One inbox, quick replies, quotes built from packages, reminders to follow up. |
| **Mitu, finance.** | Matches bKash screenshots against the bKash app and chases staff for receipts. | Payments confirmed automatically, expenses that come with receipts, a clear list of who owes what. |
| **Kabir, driver and field staff.** | Uses a basic Android phone with patchy mobile data at venues. | A run sheet, navigation in one tap, and a check-in scanner that works offline. |
| **Ayesha and Rafi, clients.** | Busy professionals planning their wedding, tired of calling the agency for updates. | See the quote, pay online, approve the décor and menu, track progress. |
| **Imran, guest.** | Sees a registration link in a Facebook group and opens it on his phone. | A form that loads fast inside Facebook, a ticket on WhatsApp, directions to the venue. |
| **Karim, vendor (decorator).** | Gets orders by phone and is often paid late. | A written booking with date and venue, and a simple way to send his invoice. |

### 6.3 Context diagram
```mermaid
flowchart LR
  subgraph people["People"]
    team["Agency team<br/>owner, planners, finance<br/>(web admin)"]
    staff["Field staff and drivers<br/>(mobile app)"]
    client["Agency's clients<br/>(booking page)"]
    guest["Guests and attendees<br/>(forms, tickets, app)"]
    vendor["Vendors<br/>(vendor link)"]
    owner["Platform owner<br/>(super-admin)"]
  end
  rally(["Rally platform"])
  subgraph ext["External services"]
    meta["Meta<br/>WhatsApp, Facebook, Ads, Events Manager"]
    gmaps["Google Maps Platform"]
    pay["Stripe and SSLCommerz<br/>cards, bKash, Nagad"]
    notify["Email, push, SMS"]
  end
  team --> rally
  staff --> rally
  client --> rally
  guest --> rally
  vendor --> rally
  owner --> rally
  rally <--> meta
  rally <--> gmaps
  rally <--> pay
  rally --> notify
```

## 7. Scope

### 7.1 In scope (version 1.0)
- **Tenancy and subscriptions:**
  - self-service agency sign-up and trial
  - plans and limits
  - branding and custom domain
  - a platform console for the Rally team (agencies, plans, billing, flags, support, service health)
- **Team:** built-in and custom roles managed by the Owner or an Admin, more than one role per person, invites, optional two-step sign-in by email code, access to assigned events only.
- **Leads:**
  - form builder
  - share links made for the WhatsApp and Facebook in-app browsers
  - WhatsApp Flows and conversations
  - Facebook Lead Ads and Messenger
  - unified inbox and pipeline
- **Storefront:** a public site per agency where customers browse its events (tours, weddings, corporate, concerts) with a rich gallery and full details, and book in a few taps without an account.
- **Sales:** clients, a package catalogue, quotes with margin, online acceptance, payment schedules.
- **Booking page:** one simple page per booking, opened from a shared link with no sign-in or code: progress, quote, payments, approvals and the plan.
- **Events:** templates, agenda, tasks, documents, guests and RSVPs, tickets.
- **Vendors:** directory, bookings, purchase orders, vendor links, payables.
- **Money:**
  - invoices and online payments (Stripe Connect, SSLCommerz)
  - offline payments and refunds
  - payments ledger and reconciliation
  - expenses, approvals, budgets, reimbursements
  - profit and loss per event, multi-currency
- **Logistics:** venues on Google Maps, itineraries, travel-time checks, shuttles, live operations map, incidents.
- **Check-in:** QR tickets, offline scanning, live counts.
- **Communications:** email, push, WhatsApp templates, scheduled reminders, consent.
- **Meta marketing:** Pixel and Conversions API, ad insights and ROI, Lead Ads drafts, Page posts.
- **Reports, audit log and demo mode.**
- **Apps:** web admin, storefront, booking page and forms, platform console, Android and iOS app (staff, client and attendee modes).
- **Architecture:** microservices behind one gateway, so each business area can change, scale and fail on its own (see [TDD §2](TDD.md#2-architecture)).

### 7.2 Out of scope for version 1.0
- A shared vendor marketplace across agencies.
- Payroll and HR.
- Full double-entry accounting and tax filing (Rally exports to accounting tools instead).
- A seating chart designer.
- Hotel and flight booking integrations.
- A separately branded mobile app for each agency.
- An offline mode for the web admin.
- AI features: quote suggestions, chat summaries, receipt reading.

### 7.3 Later phases
| Phase | Ideas |
|---|---|
| 1.1 | Receipt reading (OCR), SMS gateway, seat plans, badge printing |
| 1.2 | AI reply suggestions and lead scoring, a vendor marketplace, accounting exports (e.g. QuickBooks or Tally formats) |
| 2.0 | White-label mobile apps, multi-branch agencies, a public API and Zapier-style integrations |

## 8. Business processes
Each process shows the **new way with Rally**. The main sales process also shows **today's way**, for comparison.

### 8.1 Enquiry → lead → quote → deposit → booked event

**Today**
```mermaid
flowchart TD
  a1["Client messages on WhatsApp<br/>or comments on a Facebook post"] --> a2["Planner replies when free<br/>(hours to a day)"]
  a2 --> a3["Back and forth in chat<br/>date, guests, budget"]
  a3 --> a4["Quote typed in Word or Excel<br/>(2 to 3 days)"]
  a4 --> a5["PDF sent on WhatsApp"]
  a5 --> a6{"Client replies?"}
  a6 -->|No| a7["Lead forgotten"]
  a6 -->|Yes| a8["Deposit by bKash<br/>screenshot sent in chat"]
  a8 --> a9["Finance checks the bKash app<br/>and updates Excel"]
  a9 --> a10["Event noted in a notebook<br/>or a shared sheet"]
```

**With Rally**
```mermaid
flowchart TD
  b0["Customer browses the agency's storefront<br/>gallery, details, dates and price"] --> b0b["Books in one short form<br/>no account, no code"]
  b0b --> b3
  b1["Client taps the agency's link or ad<br/>on WhatsApp or Facebook"] --> b2["Fills a short form inside the chat<br/>or the in-app browser"]
  b2 --> b3["Lead appears in the Rally inbox<br/>assigned to a planner, who is notified"]
  b3 --> b4["Planner replies on WhatsApp<br/>from Rally within minutes"]
  b4 --> b5["Quote built from packages<br/>with live margin"]
  b5 --> b6["Booking link sent on WhatsApp<br/>client opens one page, no sign-in"]
  b6 --> b7{"Client decides"}
  b7 -->|Asks for changes| b5
  b7 -->|Declines or quote expires| b8["Lead marked lost<br/>with a reason"]
  b7 -->|Accepts| b9["Deposit invoice created<br/>from the payment schedule"]
  b9 --> b10["Client pays online<br/>card, bKash or Nagad"]
  b10 --> b11["Payment confirmed automatically"]
  b11 --> b12["Event created from a template<br/>with budget and tasks"]
```

### 8.2 Planning and vendor booking
Today, vendors are booked by phone, nothing is written down, and costs only become known after the event.

```mermaid
flowchart TD
  c1["Event created from the accepted quote"] --> c2["Template adds days, sessions,<br/>tasks and budget lines"]
  c2 --> c3["Planner books vendors<br/>from the directory"]
  c3 --> c4["Purchase order sent<br/>by WhatsApp or email"]
  c4 --> c5{"Vendor confirms<br/>through the vendor link?"}
  c5 -->|No, after 48 hours| c6["Reminder, or choose<br/>another vendor"]
  c6 --> c3
  c5 -->|Yes| c7["Booking confirmed<br/>cost added to event costs"]
  c7 --> c8["Changes the client must approve<br/>sent to the booking page"]
  c8 --> c9{"Client approves?"}
  c9 -->|Yes| c10["Budget and invoice schedule updated"]
  c9 -->|No| c3
```

### 8.3 Guest registration and ticket sales
Today: a Google Form or Facebook comments, payments by bKash screenshot, a printed list.

```mermaid
flowchart TD
  d1["Agency publishes a registration form<br/>with ticket types"] --> d2["Link shared on WhatsApp, Facebook,<br/>ads and QR posters"]
  d2 --> d3["Guest opens the link<br/>in the in-app browser"]
  d3 --> d4["Fills the form<br/>phone verified if required"]
  d4 --> d5{"Paid ticket?"}
  d5 -->|No| d8["Ticket issued"]
  d5 -->|Yes| d6["Seats held for 10 minutes<br/>guest pays online"]
  d6 --> d7{"Payment confirmed?"}
  d7 -->|No, the hold expires| d9["Seats released"]
  d7 -->|Yes| d8
  d8 --> d10["QR ticket sent on WhatsApp or email<br/>and shown in the app"]
  d10 --> d11["Purchase reported to Meta<br/>for ad optimisation"]
```

### 8.4 Event day: routing, shuttles and check-in
Today: phone calls, guesses about traffic, printed lists.

```mermaid
flowchart TD
  e1["Planner sets venues and itineraries<br/>on the map"] --> e2["Rally calculates routes and travel times<br/>and flags gaps that are too short"]
  e2 --> e3["Shuttle runs planned<br/>vehicles, drivers, stops, guests"]
  e3 --> e4["Before the event, scanner phones<br/>download the guest list"]
  e4 --> e5["Staff go on duty<br/>location sharing starts"]
  e5 --> e6["Live operations map shows drivers,<br/>shuttles and estimated arrivals"]
  e6 --> e7{"Shuttle late?"}
  e7 -->|Yes| e8["Alert to the ops lead<br/>guests notified"]
  e7 -->|No| e9["Guests arrive"]
  e8 --> e9
  e9 --> e10["QR scanned<br/>works with or without internet"]
  e10 --> e11["Live check-in counts<br/>no-shows identified"]
  e11 --> e12["Incidents logged with photo<br/>and location"]
```

### 8.5 Expenses and approvals
Today: staff pay from their own pockets, receipts get lost, and reimbursements are disputed.

```mermaid
flowchart TD
  f1["Staff pays a vendor or buys supplies"] --> f2["Photographs the receipt in the app<br/>works offline"]
  f2 --> f3{"Within the auto-approve limit<br/>for their role?"}
  f3 -->|Yes| f5["Approved"]
  f3 -->|No| f4["Finance or owner reviews"]
  f4 -->|Rejects with a reason| f6["Staff fixes and resubmits"]
  f6 --> f3
  f4 -->|Approves| f5
  f5 --> f7["Budget line updated<br/>alerts at 80% and 100%"]
  f5 --> f8{"Paid from personal money?"}
  f8 -->|Yes| f9["Added to the reimbursement list<br/>settle-up shows who is owed"]
  f8 -->|No| f10["Recorded as paid by the agency"]
```

### 8.6 Client invoicing and closing an event (profit)
Today: profit is worked out weeks later in Excel, if at all.

```mermaid
flowchart TD
  g1["Payment schedule from the quote<br/>e.g. 30% / 50% / 20%"] --> g2["Invoices issued on schedule<br/>and sent to the booking page"]
  g2 --> g3{"Paid by the due date?"}
  g3 -->|No| g4["Automatic reminders<br/>by email and WhatsApp"]
  g4 --> g3
  g3 -->|Yes, online| g5["Payment confirmed by the provider"]
  g3 -->|Yes, offline| g6["Finance records it<br/>and attaches proof"]
  g5 --> g7["Event completed"]
  g6 --> g7
  g7 --> g8["Final costs checked<br/>vendor bills and expenses"]
  g8 --> g9["Profit and loss statement<br/>revenue, costs, margin vs quote"]
  g9 --> g10["Event closed<br/>numbers locked, report shared"]
```

### 8.7 Agency sign-up → trial → paid plan
```mermaid
flowchart TD
  h1["Agency visits the Rally site<br/>or tries the demo"] --> h2["Signs up<br/>14-day Pro trial"]
  h2 --> h3["Onboarding checklist<br/>branding, payment provider, first form, team"]
  h3 --> h4["Reminders 7, 3 and 1 days<br/>before the trial ends"]
  h4 --> h5{"Chooses a plan?"}
  h5 -->|Card| h6["Stripe Billing subscription"]
  h5 -->|Annual, local payment| h7["SSLCommerz invoice"]
  h6 --> h8["Active"]
  h7 --> h8
  h5 -->|No| h9["Read-only mode<br/>export still allowed"]
  h9 -->|Pays later| h8
  h9 -->|No payment for 30 days| h10["Data deleted<br/>after a final warning"]
```

## 9. Business requirements
Priorities use MoSCoW: **M** must have, **S** should have, **C** could have.

| ID | Area | Requirement | Why it matters | Pri | Goal |
|---|---|---|---|---|---|
| BR-01 | Tenancy | Agencies can sign up themselves and try Rally free for 14 days | Low-cost sales without a sales team | M | Platform |
| BR-02 | Tenancy | Paid plans with limits, payable online by card or locally | Recurring revenue | M | Platform |
| BR-03 | Tenancy | Agencies can show their own brand and domain to clients and guests | Agencies sell their own brand, not Rally's | S | Platform |
| BR-04 | Tenancy | The platform owner can oversee, support and suspend agencies | Run the business safely | M | Platform |
| BR-05 | Tenancy | Each agency's data is isolated, owned by the agency, and exportable | Trust; legal clarity | M | Platform |
| BR-06 | Team | Agency staff get secure access matched to their role | Protect client data and money | M | — |
| BR-07 | Team | Clients and vendors can take part without creating passwords | Adoption by outsiders | M | G5 |
| BR-08 | Leads | Enquiries from WhatsApp, Facebook and the web land in one inbox | No lost leads | M | G1, G2 |
| BR-09 | Leads | Forms are easy to fill from WhatsApp and Facebook on any phone | More completed enquiries and registrations | M | G1 |
| BR-10 | Leads | Teams reply and follow up quickly; no lead is forgotten | Speed wins bookings | M | G1, G2 |
| BR-11 | Leads | Lead data stays clean (no duplicates) and converts to clients or guests in one step | Less typing, fewer mistakes | S | G1 |
| BR-12 | Sales | Professional quotes are produced quickly, with a known margin | Faster sales, healthy margins | M | G3, G4 |
| BR-13 | Sales | Clients accept quotes and pay deposits online | Faster cash | M | G5, G6 |
| BR-14 | Clients | Clients see progress and approve changes without phone calls | Happier clients, fewer disputes | S | — |
| BR-15 | Clients | Client records keep the full history of each client | Repeat business | M | — |
| BR-16 | Events | Events are planned with agendas, tasks, templates and documents | Consistent delivery | M | — |
| BR-17 | Events | Guest lists and RSVPs are managed in one place | Accurate head counts | M | G7 |
| BR-18 | Events | Agencies can sell tickets for their events | New revenue for conference and tour agencies | M | G6 |
| BR-19 | Vendors | Vendors and their bookings are managed per event | Fewer missed bookings | M | G4 |
| BR-20 | Vendors | Vendor payables and due dates are tracked | Pay on time; know true costs | M | G4 |
| BR-21 | Money | Payments are collected online, by card, bKash or Nagad, straight to the agency | Cash flow; less cash handling | M | G5, G6 |
| BR-22 | Money | Offline payments and refunds are recorded, and payments reconciled | One trustworthy money record | M | G4 |
| BR-23 | Money | Expenses are captured with receipts and approved by limits | Control spending; fair reimbursements | M | G4 |
| BR-24 | Money | Budgets are controlled and every event's profit is known | Protect the margin | M | G4 |
| BR-25 | Money | BDT and USD are supported side by side | Diaspora and corporate clients | S | — |
| BR-26 | Logistics | Venues and key places are on a shared map | Everyone goes to the right gate | M | G7 |
| BR-27 | Logistics | Routes, travel times and shuttle plans are realistic | On-time events | M | G7 |
| BR-28 | Event day | Staff and shuttles are tracked live during the event | React before guests complain | S | G7 |
| BR-29 | Event day | Check-in is fast and works even without internet | Short queues | M | G7 |
| BR-30 | Event day | Incidents are logged and staff are coordinated | Accountability | S | G7 |
| BR-31 | Comms | Announcements and reminders go out by WhatsApp, push, email or SMS, with consent | Fewer no-shows; legal messaging | M | G7 |
| BR-32 | Marketing | Leads and sales are reported to Meta so ads optimise for real results | Cheaper leads | S | G8 |
| BR-33 | Marketing | Ad spend is linked to leads, bookings and profit | Spend money where it works | S | G8 |
| BR-34 | Marketing | Lead Ads and Page posts can be launched from Rally | Save time on marketing | C | G8 |
| BR-35 | Reporting | Owners see dashboards and reports on pipeline, revenue and margin | Better decisions | M | G1–G8 |
| BR-36 | Reporting | Every important change is recorded in an audit trail | Trust and accountability | M | — |
| BR-37 | Sales (Rally) | Prospects can try a realistic demo instantly | Sales and portfolio | M | Platform |
| BR-38 | Apps | Field staff and attendees have a mobile app | Work happens on phones | M | G7 |
| BR-39 | Apps | Rally is available in Bangla and English | Usable by every staff member | S | — |
| BR-40 | Sales | Customers browse the agency's events on a public storefront with a rich gallery and full details, and book in a few taps without an account | More bookings with less back-and-forth | M | G1, G5 |
| BR-41 | Sales | The storefront fits the agency's kind of business (tours, weddings, corporate, concerts) | Each agency looks like a specialist | S | G1 |
| BR-42 | Sales, Finance | AI prepares quotes, replies, expenses and reports for the team to check | Less typing, faster answers to clients, and no figures made up by a machine | S | G1 |

## 10. Business rules
| ID | Rule |
|---|---|
| BRL-01 | **Plan limits** (users, active events, leads a month, WhatsApp numbers) follow §5.4. Going over a limit never deletes data; it blocks creating more and suggests an upgrade. |
| BRL-02 | **Trial:** 14 days of Pro. Without a paid plan after the trial, or after a failed payment plus a 7-day grace period, the agency becomes read-only. Export always works. Data is deleted 30 days after read-only starts, after a final warning. |
| BRL-03 | **Quote validity:** 14 days by default, configurable per quote. Expired quotes can't be accepted; a new version is needed. |
| BRL-04 | **Payment schedule:** the default is a 30% deposit on acceptance, 50% two weeks before the event and 20% after it. Each agency can change it per quote. An event is "Confirmed" only after the deposit is paid. |
| BRL-05 | **Refunds and cancellations** follow the terms the agency sets on the quote or ticket type (e.g. "deposit non-refundable within 30 days of the event"). Rally enforces the windows and records every refund. Only Finance or Owner can refund. |
| BRL-06 | **Ticket holds** last 10 minutes during checkout. Unpaid holds are released automatically. Tickets never oversell. |
| BRL-07 | **Expense approval limits** by role (defaults, configurable): Field staff up to ৳5,000 and Planner up to ৳20,000 are auto-approved; anything above needs Finance or Owner. Nobody approves their own expense above their limit. |
| BRL-08 | **Currencies:** each agency has a base currency (BDT or USD). Every document has its own currency. The exchange rate on the document date is stored and never recalculated afterwards. |
| BRL-09 | **Invoice numbers** run in sequence per agency per year (e.g. `INV-2027-0042`) and are never reused. Invoices are voided, never deleted. |
| BRL-10 | **VAT** is configurable per agency and per line (Bangladesh default 15%). Rally shows VAT on documents but does not file taxes. |
| BRL-11 | **Data ownership:** each agency owns its data; Rally processes it on the agency's behalf. Agencies never see each other's data. |
| BRL-12 | **Messaging consent:** WhatsApp template messages go only to contacts who opted in (form checkbox or an inbound message) and are sent within Meta's rules. "STOP" or unsubscribe is honoured immediately. |
| BRL-13 | **Location privacy:** staff location is shared only while they are on duty, with a visible indicator. Location history is kept for 30 days. |
| BRL-14 | **Profit and loss is locked** when an event is closed. Later changes need Owner approval and are recorded in the audit log. |
| BRL-15 | **Vendor payment details** (bank or bKash numbers) are visible only to Finance and Owner. |
| BRL-16 | **Demo agency:** no real messages, payments or ad actions; data resets every night. |

## 11. Assumptions, dependencies and constraints

### 11.1 Assumptions
- Agencies will move enquiries to Rally if replying from Rally is as easy as replying from WhatsApp.
- Clients will pay online when bKash, Nagad and cards are offered.
- Staff have Android 8+ or iOS 16+ phones with a camera and GPS.
- The baselines in §4 are realistic. To be confirmed by interviewing 8–10 agencies.

### 11.2 Dependencies
| Dependency | Needed for | Notes |
|---|---|---|
| Meta: WhatsApp Cloud API, Graph API, Marketing API, Conversions API | Leads, messages, marketing | Needs a Meta Business portfolio, a developer app, approved message templates, and app review for public use. Onboarding agencies' own WhatsApp numbers requires Rally to become a Meta **Tech Provider** (business verification and app review). See [the setup guide](setup/meta-whatsapp-facebook.md). |
| Google Maps Platform | Venues, routes, maps | Needs a billing account; free monthly usage caps per API apply. |
| Stripe (Billing, Connect) | Subscriptions, international card payments | Stripe doesn't accept businesses registered in Bangladesh, so Bangladeshi agencies use SSLCommerz. Stripe runs in test mode for the demo. |
| SSLCommerz | Local cards, bKash, Nagad | Each agency needs its own merchant store; the sandbox is used for the demo. |
| Email provider (Brevo) and push (FCM, APNs) | Notifications | Free tiers cover the demo. |

### 11.3 Constraints
- **Budget:** the portfolio demo must run on free tiers (Render, Vercel Hobby, Aiven free PostgreSQL, Cloudflare R2, Brevo). This means cold starts and small database limits.
- **Team:** one developer, so the scope is staged (§13).
- **Platform policies:** Meta messaging rules (24-hour customer service window, template approval) and Google Maps terms (limits on caching) shape the design.
- **Payments:** card data never touches Rally's servers; only hosted checkout pages and the providers' mobile SDKs are used.

## 12. Risks
| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | Meta app review or Tech Provider approval is delayed or refused | Medium | High | Share links work without any Meta approval; WhatsApp and Facebook are added on top. The demo uses the test number. |
| R2 | Agencies keep replying from their phones instead of Rally | High | High | Fast mobile inbox and WhatsApp replies from Rally; show response-time KPIs to owners. |
| R3 | Google Maps costs grow with usage | Medium | Medium | Server-side caching within the terms, quotas per API, budget alerts, per-agency usage counters. |
| R4 | Payment provider differences (Stripe vs SSLCommerz) cause bugs | Medium | High | One payment interface, shared test suite, webhook replay tests, daily reconciliation. |
| R5 | Agencies don't trust a new tool with money data | Medium | High | Audit log, exports, clear data ownership, demo with real-looking data. |
| R6 | Free-tier cold starts hurt the demo | High | Low | Cold-start screen (as in TaskFlow), uptime pings, demo video. |
| R7 | Scope too large for one developer | High | Medium | Strict MoSCoW; build in phases (§13); MVP first. |
| R8 | Bangla text renders badly in PDFs | Medium | Medium | Render PDFs from HTML with a real browser engine and embedded Bangla fonts (TDD ADR-012). |
| R9 | Privacy concerns about staff tracking | Low | Medium | On-duty only, visible indicator, 30-day retention, consent screen. |

## 13. Roadmap
```mermaid
gantt
  title Rally roadmap
  dateFormat YYYY-MM-DD
  axisFormat %b %Y
  section Discovery
  BRD SRS TDD and test plan             :active, d1, 2026-12-12, 10d
  Agency interviews                     :d2, 2026-12-15, 21d
  section Foundation
  Scaffold, CI/CD and test harness      :f1, 2027-01-04, 14d
  Tenancy, auth and subscriptions       :f2, after f1, 14d
  section Revenue engine
  Forms, inbox and share links          :r1, after f2, 14d
  WhatsApp and Facebook channels        :r2, after r1, 14d
  Clients, quotes, storefront and invoices  :r3, after r2, 21d
  section Operations
  Events, vendors, expenses and P and L :o1, after r3, 21d
  Maps and routing                      :o2, after o1, 14d
  Tickets, check-in and live ops        :o3, after o2, 14d
  section Growth
  Meta marketing                        :g1, after o3, 10d
  section Apps
  Web admin polish                      :a1, after o3, 14d
  KMP mobile app                        :a2, after o2, 35d
  section Launch
  Demo agency, deploy and docs          :l1, after a2, 10d
  Public demo                           :milestone, m1, after l1, 0d
```

**Milestones**
1. **M1, documents approved:** end of December 2026.
2. **M2, revenue engine:** leads through to a paid deposit, end to end.
3. **M3, operations:** an event from planning to a closed profit and loss statement.
4. **M4, public demo:** all apps deployed, demo agency live, README with video.

## 14. Success criteria for version 1.0
1. The demo agency can show the full journey: an enquiry from a WhatsApp link → lead → quote → online deposit → event → vendor bookings and expenses → check-in → closed profit and loss.
2. Every Must requirement in §9 has passing feature tests (see the [test plan](TEST-PLAN.md)).
3. Agency data is isolated, proven by automated cross-tenant tests.
4. Form pages load in under 2.5 s on a mid-range Android phone over slow 4G inside the WhatsApp browser.
5. The live demo, the Android APK and the iOS demo video are linked from the README.

## 15. Glossary
| Term | Meaning |
|---|---|
| Agency (tenant) | An event management company subscribed to Rally. All its data is separate from other agencies. |
| Lead | A potential client or guest who made contact (form, message or ad). |
| Quote | A priced offer to a client, made of packages and line items. |
| Payment schedule | How a quote's total is split into invoices (deposit, milestones, final). |
| Vendor | A supplier the agency books (caterer, decorator, transport, venue). |
| Payable | Money the agency owes a vendor. |
| P&L | Profit and loss: revenue minus costs for one event. |
| Itinerary | A planned sequence of stops on one day, with routes. |
| Shuttle run | One trip of a vehicle along a route with stops and guests. |
| Check-in | Confirming a guest's arrival by scanning their QR ticket. |
| WhatsApp Flow | A form that opens inside a WhatsApp chat. |
| Message template | A pre-approved WhatsApp message, needed to message someone more than 24 hours after their last message. |
| Lead Ads | Facebook and Instagram ads with a built-in form. |
| Pixel / Conversions API | Meta's tools that receive website and server events (leads, purchases) so ads can optimise. |
| bKash, Nagad | Bangladeshi mobile wallets. |
| SSLCommerz | A Bangladeshi payment gateway (cards, bKash, Nagad, internet banking). |
| Stripe Connect | Stripe's way of letting platforms take payments for other businesses, straight into their accounts. |

## 16. Approval
| Role | Name | Decision | Date |
|---|---|---|---|
| Product owner | | | |
| Technical lead | | | |
