// Demo videos of Rally, one per feature area, following one new agency from sign-up to profit.
//   node tools/demo-video/rally.mjs            all of them, in order
//   node tools/demo-video/rally.mjs 3 4        only these (they continue from the last full run)
// Needs the local stack (docs/RUNNING.md) with the API on :4500, the admin on :5173, the portal on :3001 and
// Mailpit on :8025. Never run it against dev or live: it signs up an agency and fills it with made-up people.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { record, sleep } from "./recorder.mjs";

const ADMIN = "http://localhost:5173";
const PORTAL = "http://localhost:3001";
const MAIL = "http://localhost:8025";
const OUT = new URL("../../docs/demo/", import.meta.url).pathname;

const health = await (await fetch("http://localhost:4500/health")).json();
if (health.environment !== "local") throw new Error(`These videos are recorded on local only, not ${health.environment}`);

// The made-up agency of this run, with a throwaway password, kept between runs outside the repository.
const STATE = join(tmpdir(), "rally-demo-video.json");
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
const keep = (more) => writeFileSync(STATE, JSON.stringify(Object.assign(state, more)), { mode: 0o600 });
const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

async function mailLink(to, pattern) {
  for (let i = 0; i < 40; i++) {
    const { messages } = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json();
    for (const m of messages ?? []) {
      const { Text } = await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json();
      const link = (Text ?? "").match(pattern)?.[0];
      if (link) return link;
    }
    await sleep(500);
  }
  throw new Error(`No email with the link arrived for ${to}`);
}

async function signIn(p) {
  await p.goto(`${ADMIN}/sign-in`);
  await p.fill("input[type=email]", state.email);
  await p.fill("input[type=password]", state.password);
  await p.click("button[type=submit]");
  await p.see("Dashboard", 20_000);
}
async function openEvent(p) {
  await p.click("main tbody tr");
  await p.see("Checklist", 20_000);
}
const copied = async (p) => {
  const link = await p.evaluate("window.__demo.copied");
  if (!link) throw new Error("Nothing was copied");
  return link;
};

const videos = [
  {
    file: "01-sign-up-and-branding",
    async run(p) {
      const id = randomBytes(3).toString("hex");
      keep({
        email: `nadia.${id}@nodi-events.test`,
        password: randomBytes(12).toString("base64url"),
        slug: `nodi-events-${id}`,
      });
      await p.title("1 · Sign up and brand your agency", "Nadia runs Nodi Events, a wedding and corporate event agency");
      await p.goto(`${ADMIN}/sign-up`);
      await p.say("A 14-day trial starts with a name, an email and a password.");
      await p.fill("label=Your name", "Nadia Rahman");
      await p.fill("label=Work email", state.email);
      await p.fill("label=Password", state.password);
      await p.click("text=Create account");
      await p.see("Check your email");
      await p.say("Rally emails a link to confirm the address.");
      await p.goto(await mailLink(state.email, /http\S+verify-email\S+/));
      await p.see("Email confirmed");
      await p.say("Confirmed. Now she signs in.");
      await p.goto(`${ADMIN}/sign-in`);
      await p.fill("label=Work email", state.email);
      await p.fill("label=Password", state.password);
      await p.click("button[type=submit]");
      await p.see("Create your agency", 20_000);
      await p.say("She names the agency and picks its web address.");
      await p.fill("label=Agency name", "Nodi Events");
      await p.fill("label=Agency address", state.slug);
      await p.see("is free");
      await p.click("text=Start my trial");
      await p.see("Dashboard", 20_000);
      await p.say("The agency is ready: an empty dashboard and a running trial.");
      await p.goto(`${ADMIN}/settings`);
      await p.show("text=Branding", 600);
      await p.say("Branding: her colour and contact details go on every form, quote and page clients see.");
      await p.fill("label=Colour code", "#7a2e5d");
      await p.fill("label=Footer (address, phone)", "Nodi Events · Dhanmondi, Dhaka");
      await p.fill("label=WhatsApp and phone number for clients", "+8801712000111");
      await p.click("text=Save branding");
      await p.see("Saved");
      await p.goto(`${PORTAL}/${state.slug}/f/enquiry`);
      await p.say("Her public enquiry form already carries the brand.");
    },
  },
  {
    file: "02-enquiry-to-inbox",
    before: signIn,
    async run(p) {
      await p.title("2 · Catch every enquiry", "A form link shared anywhere, and one live inbox");
      await p.goto(`${ADMIN}/forms`);
      await p.say("Each form has a link to copy, or to share on WhatsApp and Facebook.");
      await p.show("text=Share on Facebook");
      await p.goto(`${PORTAL}/${state.slug}/f/enquiry?utm_source=facebook&utm_campaign=winter-weddings`);
      await p.say("Tania taps the link on Facebook. No app and no sign-in.");
      await p.fill("label=Your name", "Tania Hossain");
      await p.fill("label=Mobile number", "01712345678");
      await p.fill("label=Email", "tania@example.test");
      await p.choose("label=What are you planning?", "Wedding");
      await p.choose("label=Event date", inDays(75));
      await p.fill("label=Number of guests", "200");
      await p.fill("label=Anything else?", "Evening reception with dinner and stage decor.");
      await p.click("input[type=checkbox]");
      await p.click("text=Send enquiry");
      await p.see("Thank you");
      await p.say("Sent. Her consent is stored with the exact words she agreed to.");
      await p.goto(`${ADMIN}/inbox`);
      await p.see("Tania Hossain");
      await p.say("It is in the inbox at once, marked with where it came from.");
      await p.show("has=Tania Hossain", 300).catch(() => undefined);
      await p.fill("label=Search name or phone", "Tania");
      await p.say("Search, filter by stage, tag, assign, or export to a spreadsheet.");
    },
  },
  {
    file: "03-pipeline-notes-reminders",
    before: signIn,
    async run(p) {
      await p.title("3 · Work the pipeline", "Stages, notes and reminders, so no client is forgotten");
      await p.goto(`${ADMIN}/pipeline`);
      await p.see("Tania Hossain");
      await p.say("Every enquiry is a card, in the stage it has reached.");
      await p.click("text=Tania Hossain");
      await p.see("Timeline");
      await p.say("Opening it shows what she asked for and everything that happened since.");
      await p.fill("label=Add a note", "Called her. Budget about 6 lakh, prefers a garden venue.");
      await p.click("text=Save note");
      await p.see("Budget about 6 lakh");
      await p.say("Notes land on the timeline for the whole team.");
      await p.fill("label=Remind me to…", "Send the quote to Tania");
      await p.choose("label=When", `${inDays(1)}T10:00`);
      await p.click("text=Set reminder");
      await p.say("A reminder brings her back tomorrow morning.");
      await p.click("text=Close");
      await p.say("Now move the card on: first contacted, then qualified.", 1500);
      await p.choose("main select", "Contacted");
      await p.choose("main select", "Qualified");
      await p.say("The board and the timeline both remember each move.");
    },
  },
  {
    file: "04-catalogue-and-quote",
    before: signIn,
    async run(p) {
      await p.title("4 · Price it and send a quote", "From a catalogue to a private link the client can accept");
      await p.goto(`${ADMIN}/catalogue`);
      await p.say("The catalogue holds what the agency sells, with the price and its own cost.");
      for (const [name, category, unit, price, cost] of [
        ["Dinner buffet", "Catering", "per guest", "1400", "1000"],
        ["Stage and floral decor", "Décor", "each", "120000", "80000"],
      ]) {
        await p.click("text=Add item");
        await p.fill("label=Name", name);
        await p.fill("label=Category", category);
        await p.choose("label=Unit", unit);
        await p.fill("label=Sell price", price);
        await p.fill("label=Your cost", cost);
        await p.click("text=Save");
        await p.see(name);
      }
      await p.say("Two items, ready to reuse in every quote.");
      await p.goto(`${ADMIN}/pipeline`);
      await p.click("text=Tania Hossain");
      await p.click("has=Make a quote");
      await p.fill("label=What it's for", "Wedding reception");
      await p.click("text=Create draft");
      await p.see("Add from catalogue", 20_000);
      await p.say("The quote starts from the enquiry, so her details are already filled in.");
      await p.choose("label=Add from catalogue…", "Dinner buffet");
      await p.choose("label=Add from catalogue…", "Stage and floral decor");
      await p.say("Per-guest items follow the guest count by themselves.");
      await p.show("text=🔒 Only your team sees this");
      await p.say("The agency sees its own cost and margin. The client never does.");
      await p.click("text=Save");
      await p.see("Saved");
      await p.click("text=Send");
      await p.click("has=As a link I'll share");
      await p.click("text=Send");
      await p.see("Copy link", 20_000);
      await p.say("Sent. The private link is ready to share, and Rally shows when the client opens it.");
      await p.click("has=Copy link");
      keep({ quote: await copied(p), quotePage: await p.evaluate("location.pathname") });
    },
  },
  {
    file: "05-client-accepts-quote",
    before: signIn,
    async run(p) {
      await p.title("5 · The client says yes", "One private page, on any phone, with no account");
      await p.goto(state.quote);
      await p.see("Wedding reception");
      await p.say("Tania opens her link: every line and the total.");
      await p.scroll(420);
      await p.show("#respond", 700);
      await p.say("She can ask for changes, or accept by typing her name.");
      await p.fill("input[name=name]", "Tania Hossain");
      await p.click("input[name=agree]");
      await p.click("text=Accept quote");
      await p.see("Accepted by", 20_000);
      await p.say("Accepted. Her page now follows the booking: deposit, full payment, event day.");
      await p.goto(`${ADMIN}${state.quotePage}`);
      await p.see("Accepted by");
      await p.say("The agency sees it at once, and Rally has already set up the event and its invoices.");
      await p.goto(`${ADMIN}/events`);
      await p.see("Wedding reception", 20_000);
      await p.say("The event is waiting in Events.");
      await openEvent(p);
      keep({ eventPage: await p.evaluate("location.pathname") });
    },
  },
  {
    file: "06-deposit-confirms-booking",
    before: signIn,
    async run(p) {
      await p.title("6 · The deposit confirms the booking", "Paid by bKash, checked by the agency, confirmed by Rally");
      await p.goto(state.quote);
      await p.see("Payments");
      await p.say("Her page says what to pay next, and by when.");
      await p.show("text=I've paid this", 700);
      await p.click("text=I've paid this");
      await p.choose("label=How did you pay?", "bKash");
      await p.fill("label=Transaction ID or receipt number", "BKX7Q2M9LP");
      await p.say("She paid the deposit by bKash and sends the transaction ID.");
      await p.click("text=Send to the agency");
      await p.see("The agency will check the payment");
      await p.goto(`${ADMIN}/finance`);
      await p.see("BKX7Q2M9LP");
      await p.say("The payment waits in Finance until someone checks that the money arrived.");
      await p.click("has=Verify");
      await p.see("Paid", 20_000);
      await p.say("Verified: the invoice is paid.");
      await p.goto(`${ADMIN}${state.eventPage}`);
      await p.see("Confirmed", 20_000);
      await p.say("The event moved from Planning to Confirmed by itself.");
      await p.goto(state.quote);
      await p.say("And Tania's page ticks off the deposit.");
    },
  },
  {
    file: "07-plan-the-event-and-guests",
    before: signIn,
    async run(p) {
      await p.title("7 · Plan the day and invite guests", "Agenda, checklist and RSVPs in one event workspace");
      await p.goto(`${ADMIN}${state.eventPage}`);
      await p.see("Agenda");
      const day = await p.evaluate(`document.querySelector('[aria-label="Day"]').value`);
      for (const [title, start, end, place] of [
        ["Guests arrive", "18:00", "19:00", "Garden gate"],
        ["Dinner", "19:30", "21:00", "Main hall"],
      ]) {
        await p.fill("label=Session", title);
        await p.choose("label=Day", day);
        await p.choose("label=Starts", start);
        await p.choose("label=Ends", end);
        await p.fill("label=Place (e.g. Main hall)", place);
        await p.click("text=Add session");
        await p.see(title);
      }
      await p.show('[aria-label^="Dinner,"]', 400);
      await p.say("Sessions sit on a timeline. Drag one to move it; Rally warns about clashes.");
      await p.click("label=Confirm the venue booking");
      await p.say("The checklist came from the wedding template, with dates counted back from the event.");
      await p.fill("label=Guest name", "Rahim Uddin");
      await p.fill("label=Phone", "01811223344");
      await p.fill("label=Group (e.g. Bride's side)", "Bride's side");
      await p.click("text=Add guest");
      await p.see("Copy RSVP link");
      await p.say("Each guest gets a personal RSVP link to send on WhatsApp.");
      await p.click("text=Copy RSVP link");
      await p.goto(await copied(p));
      await p.see("Can you come?");
      await p.say("Rahim opens it on his phone and answers.");
      await p.click("text=Yes, I'll be there");
      await p.choose("input[type=number], select", "2");
      await p.click("text=Send my answer");
      await p.see("Your answer is saved");
      await p.goto(`${ADMIN}${state.eventPage}`);
      await p.show("text=Guests and RSVPs", 500);
      await p.say("The headcount updates: Rahim plus two.");
    },
  },
  {
    file: "08-vendors-bills-expenses",
    before: signIn,
    async run(p) {
      await p.title("8 · Vendors, bills and expenses", "Who does the work, what they cost, and what is left");
      await p.goto(`${ADMIN}/vendors`);
      await p.fill("label=Name", "Dhaka Flower House");
      await p.choose("label=Type", "Decor");
      await p.fill("label=Phone", "01911556677");
      await p.click("text=Add vendor");
      await p.see("Dhaka Flower House");
      await p.say("The vendor list is shared by every event, with ratings from past work.");
      await p.goto(`${ADMIN}${state.eventPage}`);
      await p.choose("label=Choose a vendor", "Dhaka Flower House");
      await p.fill("label=What for", "Stage and flowers");
      await p.fill("label=Agreed price", "75000");
      await p.click("text=Book");
      await p.see("Dhaka Flower House");
      await p.say("Booked for this event at an agreed price, with its own purchase order number.");
      await p.choose("label=Which booking?", "Dhaka Flower House");
      await p.fill("label=Bill amount", "75000");
      await p.click("text=Add bill");
      await p.see("Still owed");
      await p.say("Their bill goes in with a due date, so nothing is paid late or twice.");
      await p.click("text=Pay");
      await p.click("text=Record payment");
      await p.sleep(1200);
      await p.say("Paid in full and recorded.");
      await p.fill("label=Expense", "Fuel and parking");
      await p.fill("label=Paid to", "Padma filling station");
      await p.fill("label=Amount", "3500");
      await p.click("text=I paid this myself");
      await p.click("text=Add expense");
      await p.see("Fuel and parking");
      await p.say("Nadia paid the fuel herself, so Rally remembers that the agency owes her.");
      await p.show("text=Invoices", 500);
      await p.say("The budget bar and expected profit follow every cost, with VAT left out.");
    },
  },
  {
    file: "09-client-follows-along",
    before: signIn,
    async run(p) {
      await p.title("9 · The client follows along", "The same private link, from quote to event day");
      await p.goto(state.quote);
      await p.see("Dinner");
      await p.say("The link Tania accepted the quote on is now her booking page.");
      await p.show("has=The plan", 900);
      await p.say("She sees the plan for the day, with times and places.");
      await p.show("text=Payments", 900);
      await p.say("What she has paid, and what comes next. No costs, no vendors, no internal notes.");
      await p.evaluate("window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' })");
      await p.sleep(900);
      await p.click("text=বাংলা");
      await p.sleep(1200);
      await p.say("The whole page also speaks Bangla.");
    },
  },
  {
    file: "10-dashboard-money-and-team",
    before: signIn,
    async run(p) {
      await p.title("10 · See the whole business", "Dashboard, ledger, reimbursements, team and audit log");
      await p.goto(`${ADMIN}/`);
      await p.see("Clients owe you");
      await p.say("The dashboard: who is waiting, what is coming up, and who owes what.");
      await p.goto(`${ADMIN}/finance`);
      await p.see("Ledger");
      await p.show("text=Reimbursements", 600);
      await p.say("Reimbursements work out who is owed for costs they paid themselves.");
      await p.show("text=Ledger", 600);
      await p.say("The ledger lists every payment in and out, ready to export for the accountant.");
      await p.goto(`${ADMIN}/settings`);
      await p.fill("label=Email", "imran@nodi-events.test");
      await p.choose("label=Role", "Planner");
      await p.click("text=Send invitation");
      await p.see("imran@nodi-events.test");
      await p.say("Invite the team as owner, planner or finance. Each role sees only its part.");
      await p.show("text=Audit log", 700);
      await p.say("The audit log keeps who did what, and when.");
      await p.title("Rally", "From the first enquiry to the final profit");
    },
  },
];

const only = process.argv.slice(2).map(Number);
for (const [i, v] of videos.entries()) {
  if (only.length && !only.includes(i + 1)) continue;
  await record(join(OUT, `${v.file}.mp4`), v.run, { before: v.before });
  console.log(`✓ ${v.file}`);
}
