# Demo videos

Ten short videos follow one made-up agency, **Nodi Events**, from sign-up to profit. They are recorded from the
real app running locally, and every name and number in them is invented. No sound: captions say what happens.

| # | Video | What it shows |
|---|---|---|
| 1 | [Sign up and brand your agency](01-sign-up-and-branding.mp4) | Trial sign-up, email confirmation, the agency's address, colour and contact details |
| 2 | [Catch every enquiry](02-enquiry-to-inbox.mp4) | The public form shared on Facebook, consent, and the live inbox |
| 3 | [Work the pipeline](03-pipeline-notes-reminders.mp4) | Stages, notes, reminders and the timeline |
| 4 | [Price it and send a quote](04-catalogue-and-quote.mp4) | Catalogue, a quote from an enquiry, private cost and margin, the private link |
| 5 | [The client says yes](05-client-accepts-quote.mp4) | Accepting online; the event and its invoices appear by themselves |
| 6 | [The deposit confirms the booking](06-deposit-confirms-booking.mp4) | The client reports a bKash payment, the agency verifies it, the event is confirmed |
| 7 | [Plan the day and invite guests](07-plan-the-event-and-guests.mp4) | Agenda, checklist, RSVP link and headcount |
| 8 | [Vendors, bills and expenses](08-vendors-bills-expenses.mp4) | Vendor booking with an order number, bills, expenses, budget and profit |
| 9 | [The client follows along](09-client-follows-along.mp4) | The booking page with the plan and payments, in English and Bangla |
| 10 | [See the whole business](10-dashboard-money-and-team.mp4) | Dashboard, reimbursements, ledger, team invitations and audit log |

**Not filmed:** paying online through SSLCommerz (it needs the sandbox's own checkout page), ticket types, event
documents, changing a quote after the client asks for changes, and low-margin approval. The
[feature story](../FEATURE-STORY.md) and the [user manual](../USER-MANUAL.md) describe them.

## Where visitors see them

These ten and the first AI video also play at `/videos` on the admin website, linked from sign-up and sign-in.
`apps/admin/copy-clips.mjs` copies only those at build time; the set-up videos below stay private. After recording
again, check the lengths in `apps/admin/src/videos.tsx` and the still pictures in `apps/admin/public/posters`.

## AI videos

Two more, with a spoken explanation: [the AI helpers in use](ai/1-ai-in-use.mp4) and
[how the AI works](ai/2-how-the-ai-works.mp4). What each one covers, with times, is in [ai/README.md](ai/README.md).

## How the dev copy was set up

[setup-rally-dev.mp4](setup-rally-dev.mp4) (8 minutes) is for complete beginners: the database, the API, the websites,
automatic updates and email, with the reason for each step. No passwords or keys are shown. Its script is
[rally-dev.json](../../tools/setup-video/rally-dev.json), and `tools/setup-video/make.mjs` turns that and a folder of
screen pictures into the video.

[move-taskflow.mp4](move-taskflow.mp4) (7 minutes) shows TaskFlow moving to new Neon, Render and Vercel accounts while
its address stays the same: copy, test, switch. Its script is
[move-taskflow.json](../../tools/setup-video/move-taskflow.json).

## Record them again

With the local apps running ([how](../RUNNING.md)), plus Google Chrome and ffmpeg:

```bash
node tools/demo-video/rally.mjs
```

It signs up a new made-up agency each time, records all ten videos in order (about ten minutes) and replaces the
files here. If a step fails, it stops and saves a picture of the screen next to the video. It refuses to run against anything but local.

To redo only some videos, add their numbers, for example `node tools/demo-video/rally.mjs 9 10`. Videos 5 to 8
change the booking, so redo those as part of a full run.
