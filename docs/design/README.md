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
| _pending_ | | | |

Once chosen, update SRS §6.1 and the design tokens ticket, then follow the "Phase 0.5: UI/UX design and decision" tickets in [`tools/taskflow-import/rally-tasks.mjs`](../../tools/taskflow-import/rally-tasks.mjs).
