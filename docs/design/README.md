# Rally UI/UX design directions

Three directions to choose from before any screen is built. Each one is shown on the same three screens, so they compare like for like:

- **Admin dashboard** (web, 1280 px): what an agency owner sees first thing in the morning
- **Public form** (phone, 390 px): an enquiry form opened from WhatsApp, in Bangla
- **Staff scanner** (app, 390 px): check-in at the gate, offline, in sunlight

**View them:** [Rally UI/UX design directions (canvas)](https://claude.ai/artifact/Dw2ekQLzUJftR63MS3Wvc1) (private to the owner). The source of each screen is in [`directions/`](directions/). The files are Design Component pages and render on that canvas.

The sample names, numbers and events on the screens are made up for the mockups.

## The three directions

| | A · Field Ops | B · Utshob | C · Night Shift |
|---|---|---|---|
| **Idea** | Rally as an operations tool: paper surfaces, transit-map lines for each event's progress, signal colours for status. The look SRS §6.1 describes today | Rally as part of the celebration: warm ivory, maroon and marigold from Bangladeshi wedding colours, soft rounded cards | Rally as a control room: dark, dense, map first, built around the event day |
| **Colours** | Paper `#f4f3ef`, ink `#1b1f24`, signal blue `#1f4fd1`, amber `#f2a81d`, green `#1d7a46`, red `#b8321f` | Ivory `#fbf6ee`, maroon `#7a1f2b`, marigold `#e8a317`, leaf green `#2f6b4f` | Night `#0f1419`, panel `#182029`, teal `#2dd4bf`, amber `#fbbf24`, red `#fca5a5` |
| **Type** | Space Grotesk headings, IBM Plex Sans body, IBM Plex Mono numbers, Hind Siliguri for Bangla | Fraunces headings, Inter body, Hind Siliguri for Bangla | Inter throughout, JetBrains Mono for numbers and times, Hind Siliguri for Bangla |
| **Admin layout** | Dark sidebar with every module; KPI strip; each event drawn as a line with stops (quote → deposit → vendors → event day) | Top bar with fewer, friendlier sections; event cards with a calendar leaf; plain-language "waiting to hear from you" list | Icon rail; opens on live ops for today's event: counters, live map with shuttle routes, live feed |
| **Public form** | All fields on one screen, square and high contrast, step counter | One rounded card under a branded header, chips for the event type | One question per screen, big answer buttons, progress bar |
| **Scanner** | Bordered blocks, big green result band, counters | Friendly "Welcome, Tanvir!" card, rounded | Full-screen camera, half-screen ADMIT band readable at arm's length |
| **Strengths** | Dense and scannable for staff; works well in black-and-white print; distinctive | Warm and premium for clients; agency brand colours fit in easily; least intimidating for new users | Best for event-day work and long sessions; numbers and live status stand out |
| **Risks** | Can feel cold to clients on the portal; square style needs care to stay friendly | Lower information density in the admin; serif headings need a good Bangla pairing | Dark forms feel unusual inside WhatsApp; dark admin is harder in bright offices; needs a light theme too |

A blend is possible, for example **A for the admin and app** with **B for the client portal and forms** (the portal takes each agency's brand colours anyway, FR-1.6).

## Decision

| Date | Chosen direction | Notes | By |
|---|---|---|---|
| 2026-12-12 | **Blend of A and B** | A (Field Ops) for the staff tools: admin web and the staff side of the app. B (Utshob) for everything clients and guests see: portal, public forms, ticket checkout and the attendee side of the app. | Owner |

### The blend in practice
- **Two themes, one family.** *Operations* (A) for staff: paper surfaces, ink lines, transit-line progress, signal colours, IBM Plex. *Celebration* (B) for clients and guests: ivory, rounded cards, Fraunces headings, the agency's brand colour (maroon `#7a1f2b` by default) with marigold highlights.
- **Shared between them:** Hind Siliguri for Bangla everywhere; the transit line for progress (an event's stages in the admin, the client's steps in the portal); plain, warm copy from B in both.
- **A borrows from B:** 12 px card corners instead of square boxes, softer card borders, friendly greetings and empty states, so the admin feels less cold.
- **B borrows from A:** monospace for ticket codes and amounts where exactness matters, and the high-contrast scanner result band.
- **App:** staff mode uses Operations (sunlight contrast, one-handed); client and attendee modes use Celebration.
- **Storefront:** each agency's own site in Celebration with the agency's brand colour (the tour samples use Pathik Tours' teal `#1f5f5b`). Each offer type has its own layout: a tour shows departures, day by day and the route; a wedding shows packages and décor; a conference shows the agenda, speakers and tickets. Photos on the screens are drawn stand-ins for real gallery photos.
- **Booking page:** one page per booking, opened from a link shared on WhatsApp. No sign-in and no code, and no extra options beyond what the client needs now.
- **Platform console:** for the Rally team only. Operations theme with a red bar on every page so it is never mistaken for an agency's admin.

All 72 screens in the chosen blend are on the same canvas, on the *Design system*, *Admin web*, *Storefront (desktop)*, *Storefront, booking page and forms (phone)*, *Mobile app* and *Platform console* pages. Sources: [`screens/`](screens/).

## Files
| Path | What |
|---|---|
| [`tokens.json`](tokens.json) | Colours, fonts, radii, spacing and rules for both themes |
| [`screens/system/`](screens/system/) | Design tokens and components boards |
| [`screens/admin/`](screens/admin/) | 31 admin web screens: the nine event workspace tabs, storefront offers and offer editor, team, roles and access, my account and the optional email-code sign-in step |
| [`screens/storefront/`](screens/storefront/) | 2 desktop storefront screens for a tour agency: home and a tour with its gallery |
| [`screens/portal/`](screens/portal/) | 13 phone screens: storefront, tour, itinerary, wedding and conference offers, booking form, the booking page, pay, public form, ticket checkout and vendor booking |
| [`screens/app/`](screens/app/) | 15 app screens: choose mode, 8 staff, 2 client, 4 attendee |
| [`screens/console/`](screens/console/) | 9 platform console screens for the Rally team |
| [`prototype/`](prototype/) · [online](https://claude.ai/artifact/Nm35shMpCc2zqjbq9rm7RQ) | Click-through prototype of seven flows: tour booking, other event types, the client's booking page, agency, team, platform console and event day. Open `prototype/index.html` in a browser; arrow keys move between steps |
| [`rally-flows-demo.mp4`](rally-flows-demo.mp4) | Demo video of the same seven flows, about 3 minutes |
| [`directions/`](directions/) | The three directions the blend was chosen from |

## Responsive rules
Every screen is checked for sideways scrolling at 320, 360, 768 and 1024 px.
- Admin pages reflow: the side nav moves above the content and cards stack.
- Wide tables scroll inside their card, never the page.
- Phone screens are fluid up to 390 px, so they fit 320–360 px Android phones.
