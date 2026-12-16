# Rally's three environments: local, dev and live

How to set up, deploy and look after each copy of Rally. Written for the owner. No step needs coding.

🎬 New to this? Watch the [beginner's video](demo/setup-rally-dev.mp4) first (8 minutes). It shows how dev was set up, screen by
screen, and why each step is there.

| | **Local** | **Dev** | **Live** |
|---|---|---|---|
| What it is | Your laptop, where new work is built and tested | A hosted copy of Rally that looks and works like the real product. You show it to agencies, investors and testers | The real product, used by paying agencies with real clients and real money |
| Status | ✅ In use | ✅ In use since 15 December 2026 ([how it was set up](#4-dev-set-up-once)) | 💤 Not used yet. The code and files for it are ready ([§6](#6-live-when-you-are-ready)) |
| `RALLY_ENV` | `local` | `dev` | `live` |
| Code it runs | Whatever you have checked out | The `main` branch, deployed by itself after every merge | The `live` branch, deployed only when you release |
| Database | Docker Postgres on your laptop | **Its own** PostgreSQL server | **Its own** PostgreSQL server, with backups |
| Payments | SSLCommerz **sandbox** (or none) | SSLCommerz **sandbox**: no real money ever moves | SSLCommerz **live** store: real money |
| Email | Mailpit catches every email (nothing leaves your laptop) | Brevo: real emails, so invite only people you know | Brevo, from your own domain |
| Data | `pnpm seed:demo` | Demo agencies you create by signing up | Real agencies' data |
| Settings live in | `.env` (from `.env.example`) | Render and Vercel, listed in [`ops/env/dev.env.example`](../ops/env/dev.env.example) | Render and Vercel, listed in [`ops/env/live.env.example`](../ops/env/live.env.example) |
| Render blueprint | none | [`render.yaml`](../render.yaml) | [`ops/render/live.yaml`](../ops/render/live.yaml) |

The day-to-day running of the local copy (Docker, ports, the database viewer) is in [OPERATIONS.md](OPERATIONS.md).

## Contents

1. [The rules that keep them apart](#1-the-rules-that-keep-them-apart)
2. [How a change moves from local to live](#2-how-a-change-moves-from-local-to-live)
3. [Local](#3-local)
4. [Dev: set up once](#4-dev-set-up-once)
5. [Dev: everyday use](#5-dev-everyday-use)
6. [Live: when you are ready](#6-live-when-you-are-ready)
7. [Releasing to live](#7-releasing-to-live)
8. [Looking after all three](#8-looking-after-all-three)
9. [Troubleshooting](#9-troubleshooting)

---

## 1. The rules that keep them apart

1. **Each environment has its own database.** Dev never points at the live database, and live never points at dev's. A mistake on dev can't touch real data.
2. **Each environment has its own secrets.** Signing keys, database passwords and API keys are made fresh for each one and never copied across. Someone who learns a dev key still can't get into live.
3. **Only live moves real money.** Dev and local always use the SSLCommerz sandbox.
4. **Demo data never goes to live.**
5. **Code goes one way:** local → `main` (dev) → `live`. Nobody edits dev or live by hand.

Rally checks rules 3 and 4, and the safe settings for dev and live, by itself. A service **won't start** when:

| Setting | Why |
|---|---|
| `RALLY_ENV` isn't `local`, `dev` or `live` | It's a typo, and Rally would otherwise guess |
| `RALLY_ENV=dev` or `live` without `NODE_ENV=production` | Hosted copies must run the fast, locked-down build |
| `RALLY_ENV=dev` or `live` with `DATABASE_TLS` set to `off` or `local` | The database connection must be encrypted and its certificate checked |
| `SSLCOMMERZ_LIVE=true` anywhere but live | Real payments on dev would charge real cards during a demo |

On top of that:
- The payment code uses the sandbox unless **both** `RALLY_ENV=live` and `SSLCOMMERZ_LIVE=true` are set.
- `pnpm seed:demo` asks the API which environment it is. If it's live, the script stops before writing anything.

You can see which environment an API is at any time: open `<api address>/health`. The answer includes `"environment": "dev"` (or `local`, `live`) and `"version"`, the commit it's running. Every log line carries the same name in its `env` field.

## 2. How a change moves from local to live

```mermaid
flowchart LR
  local["Local<br/>build and test"] -->|pull request| ci["CI<br/>all checks"]
  ci -->|merge to main| dev["Dev<br/>deployed by itself"]
  dev -->|you check it, then release:<br/>push main to live| live["Live<br/>real clients"]
```

1. Work is built and tested on **local**.
2. A pull request runs every check in GitHub Actions (`ci.yml`): formatting, lint, types, tests against a real database, the migration check and a secret scan.
3. When it's merged to `main`, CI runs again. If it passes, `deploy.yml` deploys **dev**:
   1. It calls Render's deploy hook. The API starts and applies its database migrations.
   2. Vercel builds the admin and portal.
   3. The workflow waits until `/health` reports the new commit.
   4. It loads the API, admin and portal once to check they respond (a smoke test).
4. When dev looks right, you **release**: push `main` to the `live` branch ([§7](#7-releasing-to-live)). The same workflow deploys **live**, after your approval.

Until an environment is set up, its deploy step is **skipped** with a note in the Actions tab. That's why merges work today without dev existing.

## 3. Local

Nothing new to do. Copy `.env.example` to `.env`. `RALLY_ENV` is left out there, and that means `local`. Follow [OPERATIONS.md §3](OPERATIONS.md#3-local-run-rally-on-your-computer).

To try online payments locally, put your SSLCommerz **sandbox** store ID and password into `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD` in `.env`. Keep `SSLCOMMERZ_LIVE=false`. SSLCommerz can only send the browser back to your laptop's own address, so the background payment confirmation (the IPN) won't reach you locally. The return through the browser is enough to finish the payment.

## 4. Dev: set up once

About an hour. Everything here has a free plan. Keep every value you create in your password manager, under "Rally dev".

You'll fill in the settings listed in [`ops/env/dev.env.example`](../ops/env/dev.env.example). That file only names them; never type real values into it.

### 4.1 Database (its own server)

1. Create a **free PostgreSQL** server just for dev, at [Aiven](https://aiven.io) (PostgreSQL 17, free plan) or [Neon](https://neon.tech) (free plan). Name it `rally-dev`.
2. Find its **host** and **database name** in the connection details. On Neon, turn **connection pooling off** first: each Rally service sets its own schema, which the pooler doesn't keep.
3. On your computer, let the helper make every password and key:

   ```bash
   node tools/prepare-env.mjs dev --db-host <host> --db-name <database>
   ```

   It writes a private folder, `~/rally-dev-secrets`, outside the repository. It never prints a secret, and running it again keeps the same ones.
4. Open `1-database.sql` from that folder, paste all of it into the SQL console and run it. This creates one schema and one login for each service.
5. `2-render.env` holds the ten `DATABASE_URL_*` values and the four signing keys, ready to paste into Render (§4.3).

### 4.2 Signing keys (fresh for dev)

The helper in §4.1 already made them. They are what Rally signs its sign-in tokens with, so each environment gets its own. Save the whole `~/rally-dev-secrets` folder in your password manager, then delete it from your computer once dev works.

### 4.3 API on Render

1. In [Render](https://render.com): **New → Blueprint**, pick the `rally` repository. Render reads [`render.yaml`](../render.yaml) and offers two things:
   - `rally-api-dev`, the API, from the `main` branch
   - `rally-redis-dev`, its job queue
2. Render asks for each secret. Fill them in:
   - the ten `DATABASE_URL_*` strings from §4.1
   - the four signing keys from §4.2
   - `API_PUBLIC_URL`: the API's own address, e.g. `https://rally-api-dev.onrender.com`. It's shown at the top of the service page once created; you can come back and fill it in then.
   - `WEB_ADMIN_URL`, `PORTAL_URL`, and `CORS_ORIGINS` (both of those, separated by a comma): fill these in after §4.4
   - `SMTP_URL` and `MAIL_FROM` from §4.5
   - the `S3_*` values from §4.6
   - `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD` from §4.7
3. Open `rally-api-dev` → **Settings → Deploy Hook** and copy the address. That's `RENDER_DEPLOY_HOOK` for §4.8.

`RALLY_ENV=dev`, `NODE_ENV=production`, `SSLCOMMERZ_LIVE=false` and `TRUST_PROXY_HOPS=1` are already set by the blueprint. (`TRUST_PROXY_HOPS=1` makes the gateway read the caller's real IP from Render's proxy, for rate limits and sign-in lockout.) Don't change them.

### 4.4 Admin and portal on Vercel

In [Vercel](https://vercel.com/new), choose **Create an empty project** twice. Rename each one under **Settings → General**, and set its folder under **Settings → Build and Deployment → Root Directory**:

| Project name | Root directory |
|---|---|
| `rally-admin-dev` | `apps/admin` |
| `rally-portal-dev` | `apps/portal` |

Don't connect them to Git: the workflow sends the websites to Vercel after CI passes. There are no settings to add in Vercel either, because the workflow passes in the addresses from §4.8. The admin website hands every `/v1` request on to the API, so the browser sees one address and people stay signed in.

Copy each project's **Project ID** (Settings → General) and your **Team ID** (team Settings → General) for §4.8. Put the two website addresses into Render: `WEB_ADMIN_URL` (admin), `PORTAL_URL` (portal) and `CORS_ORIGINS` (both).

### 4.5 Email (Brevo)

1. Create a free [Brevo](https://brevo.com) account and add a sender address you own.
2. Under **SMTP & API**, make an SMTP key. Then:
   - `SMTP_URL` = `smtp://<login>:<key>@smtp-relay.brevo.com:2525?requireTLS=true`. Write the `@` inside the login as `%40`. Port 2525 matters: Render's free plan blocks the usual email ports (25, 465 and 587)
   - `MAIL_FROM` = `Rally Dev <your sender address>`
   - Or let the helper build both: copy the key, then run `node tools/mail-setting.mjs <login> <sender address>` and paste the result into Render

Dev sends **real** emails. Sign up and invite only addresses you control or people you're showing Rally to.

### 4.6 Files (Neon Object Storage)

Event documents are stored in the same Neon project as the database, so there is no extra account. The browser sends each file straight to the bucket with a link that works for 5 minutes, and opens it with one that works for 10. Nothing in the bucket is public.

1. In Neon, open the `rally-dev` project → **Object storage → Create bucket**. Name it `rally-dev` and keep it **Private**.
2. Go to **Settings → Credentials → Create credential**. Name it `rally-api-dev-files`, tick `storage:read` and `storage:write` only, and let it expire after 1 year.
3. Neon shows the secret once. Click **Copy snippet**, or **Download .env** if copying doesn't work, and leave the window open.
4. Run `node tools/files-setting.mjs rally-dev`. It checks the key and puts five settings on your clipboard: `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`.
5. In Render, paste them with **Add variable → Import from .env**, then save and deploy. Delete the downloaded file, if there is one.

To test it, open an event, add a small PDF under **Documents**, open it, then remove it.

**The dev key stops working on 15 December 2027.** Make a new one the same way before then, or uploads will fail.

Any other S3-compatible store works too, such as Cloudflare R2. Leave out `S3_REGION` for R2, and add a CORS rule that allows `PUT` and `GET` from the admin's address with the header `content-type`. Buckets made in Neon already allow this. Locally, MinIO needs nothing.

### 4.7 Payments (SSLCommerz sandbox)

1. Register a free sandbox store at [developer.sslcommerz.com](https://developer.sslcommerz.com/registration/).
2. The email you get has a **Store ID** and **Store Password**. These are `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD`.
3. In the sandbox, pay with SSLCommerz's test cards and test mobile wallets. No real money moves.

### 4.8 GitHub: let the workflow deploy dev

In GitHub: the `rally` repo → **Settings → Environments → New environment** → name it `dev`. Add these:

| Kind | Name | Value |
|---|---|---|
| Secret | `RENDER_DEPLOY_HOOK` | from §4.3 |
| Secret | `VERCEL_TOKEN` | Vercel → Account Settings → Tokens → create one |
| Variable | `API_URL` | the dev API address |
| Variable | `ADMIN_URL` | the dev admin address |
| Variable | `PORTAL_URL` | the dev portal address |
| Variable | `VERCEL_ORG_ID` | your Vercel Team ID |
| Variable | `VERCEL_PROJECT_ID_ADMIN` | `rally-admin-dev`'s Project ID |
| Variable | `VERCEL_PROJECT_ID_PORTAL` | `rally-portal-dev`'s Project ID |

Under **Deployment branches**, allow only `main`.

### 4.9 First deploy and check

1. GitHub → **Actions → Deploy → Run workflow**. Pick branch `main` and environment `dev`.
2. When it's green, open `<dev API>/health`. It should say `"environment":"dev"`.
3. Open the dev admin, sign up as a new agency, and confirm from the email.

## 5. Dev: everyday use

- **New code reaches dev by itself** a few minutes after a merge to `main`. Watch it under **Actions → Deploy**.
- **The first visit after a quiet spell takes 30–60 seconds**, because Render's free plan puts the API to sleep after 15 idle minutes. The admin shows a waiting screen that counts the seconds and opens by itself. Open `<dev API>/health` a minute before a demo to wake it.
- **Demo data:** sign up an agency on dev and fill it in through the screens, exactly as a customer would. Keep one demo agency (e.g. "Alpha Events") with a booked event, a quote and some enquiries for showing.
- **Start dev data over:** in the database console, drop the service schemas, run `10-service-schemas.sql` again (same passwords), then redeploy. Every table is rebuilt empty. Do this only on the dev server; check the host name first.
- **Who can see it:** dev is on the internet. Use made-up client names and phone numbers in demos, never real ones.

### Release dev from your own computer

A private repository gets 2,000 free GitHub Actions minutes a month. When they run out, every check fails within seconds with "The job was not started", and nothing reaches dev until the next month. This script does the same release from your Mac:

1. **Once:** fill in `~/rally-dev-secrets/release.env`. Only you can read that file, and it is never committed.
   - `RENDER_DEPLOY_HOOK`: Render → `rally-api-dev` → Settings → Deploy Hook. Anyone with this link can start a deploy, so keep it private.
   - `VERCEL_TOKEN`: Vercel → Account Settings → Tokens → Create. Choose the team that holds Rally, and an expiry date.
2. Start Docker, and make sure your folder has the same code as `main`.
3. Try it. This runs every check and releases nothing: `node tools/release-dev.mjs --dry-run`
4. Release: `node tools/release-dev.mjs`. It downloads Vercel's command-line tool the first time.

It stops at the first problem, refuses anything that isn't dev, and uploads a fresh copy of `main`, never your folder. It can't run GitHub's secret scan, dependency audit or CodeQL; those run again when the minutes return. If you regenerate the deploy hook, update the `RENDER_DEPLOY_HOOK` secret in GitHub too (§4.8).

### Keep dev awake during the day

A small Cloudflare Worker, `ops/keep-awake/worker.js`, opens the health pages of Rally and TaskFlow every 10 minutes from 9 am to 7 pm Bangladesh time, so neither falls asleep. Outside those hours the waiting screen shows as before.

**Don't run it all day.** Render gives the workspace 750 free hours a month, shared by both servers, and switches them all off until the next month when they run out. Ten hours a day uses about 620. Neon gives each database 100 compute hours, about 400 real hours at the smallest size; ten hours a day uses about 310.

Set it up once, on Cloudflare's free plan (no card):

1. [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → create a Worker named `keep-awake` and deploy the sample.
2. **Edit code**: replace everything with `ops/keep-awake/worker.js`, then deploy.
3. **Settings → Trigger events → Add → Cron trigger**: `*/10 3-12 * * *`. Cloudflare counts in UTC, so 3 to 12 is 9 am to 7 pm in Bangladesh.

- **Change the hours:** edit the cron trigger, and `wrangler.toml` to match. Keep it to 10 hours.
- **Stop it:** delete the cron trigger.
- **Check it:** the Worker's logs show one line per server. A failed run names the server that didn't answer.
- **Check the hours left:** Render → Billing shows the free hours used this month.

### The public demo

<https://rally-admin-dev.vercel.app/demo> opens a made-up agency, "Nodi Events", with no sign-up. Share this link.

- **Visitors can only look.** Every change is refused, including AI help and invitations, and no email is sent.
- **Each visitor has their own session** and sees only their own device under My account.
- **It remakes itself.** When the newest demo agency is a week old, the API makes another one and points visitors to it. It checks when it starts and every 6 hours. This keeps the dates ahead and the trial running.
- **Nothing to set up.** It's on in dev. `PUBLIC_DEMO=off` switches it off. Locally it's off; `PUBLIC_DEMO=on` switches it on. Live never has one.
- **If the link keeps saying "being prepared"**, look for `public demo could not be filled` in Render's logs. It says which step failed.

The data is in `services/bundle/src/demo.ts`.

## 6. Live: when you are ready

Live is set up exactly like dev, with these differences. Make a fresh value for everything; nothing is copied from dev.

| Step | Difference from dev |
|---|---|
| Database | A **paid** PostgreSQL plan with daily backups and point-in-time restore. A separate server from dev, not just a separate database |
| Keys | A new set (§4.2 again) |
| Render | **New → Blueprint**, same repo, **Blueprint path `ops/render/live.yaml`**. It creates `rally-api-live` and `rally-redis-live` on the `live` branch, on paid plans that don't sleep |
| Vercel | Two more projects, `rally-admin-live` and `rally-portal-live`. Use your own domain, e.g. `app.your-domain` and `go.your-domain` |
| Email | Brevo with your **verified domain** (SPF and DKIM records), so mail doesn't land in spam |
| Files | A separate bucket, `rally-live` |
| Payments | Your **live** SSLCommerz merchant store, after SSLCommerz approves your business documents. The blueprint already sets `SSLCOMMERZ_LIVE=true` |
| GitHub | An environment named `live`, with the same secrets and variables as §4.8 holding live values. Turn on **Required reviewers** (yourself) and allow only the `live` branch |
| Branch | Create it once: `git push origin main:live`. Then protect it under Settings → Branches |

## 7. Releasing to live

When dev has what you want and you've clicked through it:

```bash
git fetch origin && git push origin origin/main:live
```

1. CI runs on `live`.
2. The deploy waits for **your approval** in GitHub (Actions → the run → **Review deployments**).
3. Then it deploys live and checks it, as for dev.

Write down what went out in the release notes or the TaskFlow board.

**Hotfix:** fix it on `main` as usual (pull request, CI, dev), then release again. Don't commit straight to `live`.

## 8. Looking after all three

### Database changes

Each service applies its own new migrations when it starts, so a deploy updates the database by itself. To keep a rollback safe:

- **Add before you remove.** In one release, add the new column or table and start using it. Remove the old one in a **later** release. The previous version keeps working if you roll back.
- Never edit a migration that has already reached dev. Add a new one.
- Before a release with a migration, check that live's last backup is recent.

### Rolling back

| Part | How |
|---|---|
| API | Render → `rally-api-<env>` → **Events** → the previous deploy → **Rollback** |
| Admin, portal | Vercel → the project → **Deployments** → the previous one → **Promote to Production** |
| Database | Usually nothing, thanks to "add before you remove". For a bad data change on live, restore the backup into a **new** server, compare, and copy back only what's needed |

### Secrets

- Change a secret in one place only: Render or Vercel for that environment. Then update your password manager.
- **Rotate** (replace) live secrets once a year, and at once if one may have leaked or someone with access leaves:
  - database passwords: `ALTER ROLE … PASSWORD …`, then update the `DATABASE_URL_*`
  - signing keys: a new set from §4.2. Everyone has to sign in again
  - SMTP, file storage and SSLCommerz keys: in each provider's dashboard
- A secret never goes in code, a commit, a chat message or a ticket. CI's secret scan (gitleaks) checks every commit.

### Keeping an eye on them

- **Health:** `<api>/health` (process up) and `/ready` (database and Redis reachable) for each environment. Monitoring and alerts: [setup/monitoring.md](setup/monitoring.md). Set `DD_ENV` to the environment's name, so dev and live show apart.
- **Logs:** Render → service → **Logs**. Each line's `env` field says `dev` or `live`.
- **Payments:** in the SSLCommerz merchant panel, compare a week's transactions with Rally's ledger (Finance → Ledger, method "Online (SSLCommerz)"). A payment marked `review` means money arrived for an invoice that changed meanwhile (paid by hand or voided). Refund it from the SSLCommerz panel.

### Updates and costs

- Dependency updates arrive as pull requests and follow the normal path: CI, then dev, then a release.
- Free plans have limits: Render's free API sleeps, Aiven and Neon have small storage, Brevo sends 300 emails a day. That's fine for dev. Live needs paid plans, roughly US$25–40 a month to start (Render starter API and Key Value, a small managed Postgres). Vercel, R2 and Brevo stay free at low volume.

## 9. Troubleshooting

| What you see | Cause and fix |
|---|---|
| API won't start: `Wrong settings for this environment` | The log names the setting. Usually `SSLCOMMERZ_LIVE=true` on dev, or a `DATABASE_TLS` override. Fix it in Render → Environment |
| API won't start: `Invalid environment` | A required setting is missing or misspelled. The log names it, never its value |
| Deploy says "has no RENDER_DEPLOY_HOOK or API_URL yet. Skipping" | That environment isn't set up in GitHub (§4.8). Expected until you set it up |
| Deploy fails at "Wait for the new API version" | The API didn't start. Render → service → **Logs** shows why. Roll back if live is affected |
| Deploy fails at "Right branch for this environment" | Someone ran it by hand with the wrong branch. Dev deploys `main` only; live deploys `live` only |
| "Pay online" button doesn't show | `SSLCOMMERZ_STORE_ID` or `SSLCOMMERZ_STORE_PASSWORD` is empty for that environment |
| Client pays but the invoice stays unpaid | `API_PUBLIC_URL` is wrong, so SSLCommerz can't reach Rally. It must be the API's public `https://` address |
| The Vercel step says "The commit author doesn't have access to this team" | Connect the GitHub account that writes the code to the Vercel account: Account Settings → Authentication → GitHub → Connect. Then run the Deploy workflow again |
| The Vercel step says the token's contents are invalid | The token's name was saved instead of the token. Save the long key as `VERCEL_TOKEN` again |
| `pnpm seed:demo` says "Refusing to seed: this is the live environment" | Working as intended. Point `RALLY_API_URL` at local or dev |
| Emails don't arrive from dev | Check Brevo's log. A new Brevo account may need its sender confirmed first |
