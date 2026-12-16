// Puts the feature videos where visitors can watch them (/videos). They are kept once, in docs/demo. Only these are
// copied: the set-up videos in the same folder show account screens and must not be published.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const from = new URL("../../docs/demo/", import.meta.url);
const to = new URL("public/clips/", import.meta.url);
const CLIPS = {
  "01-sign-up-and-branding.mp4": "1.mp4",
  "02-enquiry-to-inbox.mp4": "2.mp4",
  "03-pipeline-notes-reminders.mp4": "3.mp4",
  "04-catalogue-and-quote.mp4": "4.mp4",
  "05-client-accepts-quote.mp4": "5.mp4",
  "06-deposit-confirms-booking.mp4": "6.mp4",
  "07-plan-the-event-and-guests.mp4": "7.mp4",
  "08-vendors-bills-expenses.mp4": "8.mp4",
  "09-client-follows-along.mp4": "9.mp4",
  "10-dashboard-money-and-team.mp4": "10.mp4",
  "ai/1-ai-in-use.mp4": "ai.mp4",
};
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
for (const [name, clip] of Object.entries(CLIPS)) cpSync(fileURLToPath(new URL(name, from)), new URL(clip, to));
