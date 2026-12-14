# Setting up monitoring: Datadog, Sentry, Crashlytics and uptime (beginner guide)

This guide sets up every monitoring account Rally uses, step by step. The design behind it is in [TDD §23](../TDD.md#23-observability-nfr-14-nfr-16). These services change their screens often, so a button may have a slightly different name. Look for the closest match.

**You don't need any of this to write code or run tests.** Locally and in CI, `TELEMETRY_BACKEND=none` and empty client tokens switch monitoring off. You need it to watch the live demo and to show the dashboards in the portfolio.

| | |
|---|---|
| Time needed | About 2 hours for everything. Datadog alone takes about 30 minutes. |
| Cost | Free, except Datadog APM, logs and RUM. Use Datadog's 14-day trial or the GitHub Student Developer Pack, then switch to Grafana Cloud Free or turn it off (part G). |
| You'll need | An email address, the Rally API URL (your Render URL), the admin and portal URLs (Vercel), and for part I–J a Google account and the app's package name and bundle ID. |

> **Keep keys private.** Datadog API and application keys, the Sentry auth token and heartbeat URLs are secrets. Paste them only into Render, Vercel, GitHub secrets or a password manager, never into code, chat or screenshots. RUM client tokens and Sentry DSNs are public by design: they can only send data.

---

## What you'll create
```mermaid
flowchart TD
  dd["Datadog organisation<br/>(trial or student pack)"] --> key["API key<br/>→ Render"]
  dd --> rumw["2 Browser RUM apps<br/>admin, portal → Vercel"]
  dd --> rumm["1 Kotlin Multiplatform RUM app<br/>→ mobile build"]
  dd --> appkey["Application key<br/>→ your machine only"]
  appkey --> ops["Dashboards, monitors, SLOs<br/>from ops/datadog/"]
  sentry["Sentry organisation"] --> sp["3 projects<br/>api, admin, portal"]
  fb["Firebase project"] --> crash["Crashlytics<br/>Android and iOS apps"]
  bs["Better Stack"] --> up["Monitors, heartbeats,<br/>status page"]
  graf["Grafana Cloud stack<br/>(free fallback)"] -.-> key
```

---

## Part A: choose your Datadog plan and site
1. Decide how you'll pay for Datadog:
   - **GitHub Student Developer Pack:** if you're a student, claim the Datadog offer from the pack. It's free while you're a student. Student accounts are always created on the **US5** site.
   - **Free trial:** sign up at datadoghq.com. The trial lasts 14 days. After it, only free infrastructure monitoring remains (5 hosts, 1-day retention), which Rally doesn't use.
2. When you sign up, Datadog asks for a **site** (region), such as US1, US5 or EU1. Pick the one closest to you, or US5 for the student offer. You can't move an organisation to another site later.
3. Note your site's domain from the URL you land on, for example `us5.datadoghq.com`. This is `DD_SITE`.
4. Skip the "install the Agent" step. Rally's API sends data without an Agent (part B).

## Part B: send API traces, metrics and logs to Datadog
1. In Datadog, open **Organization Settings → API Keys → New Key**. Name it `rally-api-render`.
2. Copy the key and save it in your password manager.
3. In Render, open the **rally-api** service → **Environment** and add:

   | Key | Value |
   |---|---|
   | `TELEMETRY_BACKEND` | `datadog` |
   | `DD_API_KEY` | the key from step 1 |
   | `DD_SITE` | your site domain, for example `us5.datadoghq.com` |
   | `DD_ENV` | `dev` or `live` (leave it out to use `RALLY_ENV`) |
   | `OTEL_SERVICE_NAME` | `rally-api` |
   | `TRACE_SAMPLE_RATE` | `1` for the demo |

4. Save. Render redeploys the API.
5. Open the admin and click around for a minute. Then in Datadog:
   - **APM → Services** shows `rally-api` with requests and latency.
   - **Logs → Explorer**, search `service:rally-api`. Each log line has a `trace_id`; click one and choose **View trace**.
   - **Metrics → Explorer**, search `rally.queue.depth`.

The API uses Datadog's direct OTLP intake. Datadog marks it as **Preview**, so check Datadog's "OpenTelemetry → Agentless" docs if anything stops arriving.

## Part C (optional): Render log stream to Datadog
Use this only if you want Render's own platform logs (builds, restarts) in Datadog too, or if the OTLP log intake stops working.
1. Check that your Render plan offers **Log Streams**.
2. In Render, open **Integrations → Observability** (or **Log Streams**) and add a stream.
3. Use Datadog's HTTPS log endpoint for your site (Render's Datadog guide lists them; the old TCP syslog endpoint is deprecated) and your Datadog API key as the token.
4. In Datadog **Logs → Explorer**, search `source:render`.

## Part D: real-user monitoring for the admin and portal
1. In Datadog, open **Digital Experience → Real User Monitoring → New Application**.
2. Choose **JS / Browser**, name it `rally-admin`, and create it.
3. Datadog shows an **application ID** and a **client token**. Copy both.
4. Turn on **Session Replay** for the admin only, at a low sample rate. Rally sets the privacy level to mask what users type.
5. Repeat for a second application named `rally-portal`. Leave Session Replay **off** for the portal.
6. In Vercel, add the values to each project (**Settings → Environment Variables**, Production):

   | Project | Keys |
   |---|---|
   | rally-admin | `VITE_DD_RUM_APPLICATION_ID`, `VITE_DD_RUM_CLIENT_TOKEN`, `VITE_DD_SITE` |
   | rally-portal | `NEXT_PUBLIC_DD_RUM_APPLICATION_ID`, `NEXT_PUBLIC_DD_RUM_CLIENT_TOKEN`, `NEXT_PUBLIC_DD_SITE` |

7. Redeploy both projects (push to `main`; `cd.yml` deploys).
8. Check: open the admin, then **RUM → Sessions** in Datadog. Open the portal, accept analytics cookies, and check a portal session appears. Without accepting, nothing should be sent.

If an ad blocker hides your own sessions, test in a private window without extensions.

## Part E: real-user monitoring for the app
1. In Datadog RUM, create another application and choose **Kotlin Multiplatform**. Name it `rally-app`.
2. Copy the application ID and client token.
3. Add them as GitHub Actions secrets `DD_MOBILE_APPLICATION_ID` and `DD_MOBILE_CLIENT_TOKEN`. For local builds, put them in `mobile/local.properties` (ignored by git).
4. Build and run the app, open a few screens, then check **RUM → Sessions** for `rally-app`.

The app's Datadog crash reporting stays off. Crashes go to Crashlytics (parts I–J).

## Part F: dashboards, monitors and SLOs
1. In Datadog, open **Organization Settings → Application Keys → New Key**. Name it `rally-ops`.
2. Keep it on your own machine only (password manager). Never add it to Render, Vercel or GitHub.
3. From the repo, run:
   ```bash
   node ops/datadog/apply.mjs --check
   DD_API_KEY=... DD_APP_KEY=... DD_SITE=us5.datadoghq.com node ops/datadog/apply.mjs --dry-run
   DD_API_KEY=... DD_APP_KEY=... DD_SITE=us5.datadoghq.com node ops/datadog/apply.mjs --env demo --notify @your-email@example.com
   ```
   The first line checks the files without keys. The second shows what would change. The third creates 8 dashboards, 14 monitors and 5 SLOs (TDD §23.8). Run it again after changing the JSON: it updates instead of duplicating.
4. Open **Dashboards** and search for `Rally ·`. The **SLO summary** dashboard links everything together. Charts stay empty until the API sends data (part B).
5. In **Monitors → Settings → Notifications**, check your email address receives alerts. Add a Slack or Discord webhook if you use one.

## Part G: the free fallback (Grafana Cloud)
When the Datadog trial ends, or to avoid any bill:
1. Sign up at grafana.com for **Grafana Cloud Free** and create a stack.
2. In the stack's **OpenTelemetry (OTLP)** connection page, create a token. Grafana shows an **OTLP endpoint** and an **instance ID**.
3. In Render, change the API's environment:

   | Key | Value |
   |---|---|
   | `TELEMETRY_BACKEND` | `otlp` |
   | `OTEL_EXPORTER_OTLP_ENDPOINT` | the endpoint Grafana shows |
   | `OTEL_EXPORTER_OTLP_HEADERS` | `Authorization=Basic <base64 of instanceID:token>` (Grafana shows the ready-made value) |

4. Remove the RUM variables in Vercel (or leave them empty) to stop browser RUM.
5. In Grafana, use **Explore** with the Tempo (traces), Loki (logs) and Prometheus (metrics) data sources.

To switch off server telemetry completely, set `TELEMETRY_BACKEND=none`.

## Part H: Sentry for errors
1. Sign up at sentry.io. The free **Developer** plan is enough (one user, 5,000 errors a month).
2. Create three projects: `rally-api` (Node.js), `rally-admin` (React) and `rally-portal` (Next.js).
3. Copy each project's **DSN** (Project Settings → Client Keys):
   - Render, rally-api: `SENTRY_DSN`, `SENTRY_ENVIRONMENT=demo`
   - Vercel, rally-admin: `VITE_SENTRY_DSN`
   - Vercel, rally-portal: `NEXT_PUBLIC_SENTRY_DSN`
4. Create an **auth token** (Settings → Auth Tokens, or an organisation token) with release and source map permissions. Add it as the GitHub Actions secret `SENTRY_AUTH_TOKEN`. `cd.yml` uses it to upload source maps and mark releases with the commit SHA.
5. In **Alerts**, keep the default "new issue" alert and add "issue regressed" (a resolved issue comes back). Both email you.
6. Check: the admin's debug page (in the super-admin console) has a "Throw test error" button. Press it and look for the issue in Sentry, with readable file names and line numbers.

## Part I: Firebase Crashlytics for Android
1. Go to console.firebase.google.com and **create a project** named `rally`. Google Analytics is not needed; turn it off.
2. **Add app → Android**. Enter the app's package name (set in `mobile/androidApp`, for example `app.rally.mobile`). Download **google-services.json**.
3. Don't commit the file. Base64-encode it and save it as the GitHub Actions secret `GOOGLE_SERVICES_JSON`. For local builds, put the file in `mobile/androidApp/` (ignored by git).
4. In the Firebase console, open **Crashlytics** and click **Enable**.
5. The Gradle build already applies the Google services and Crashlytics plugins. Release builds upload the R8 mapping file, so stack traces are readable.
6. Install a debug build, open **Settings → Debug → Test crash**, then reopen the app. The crash appears in Crashlytics within a few minutes.

## Part J: Firebase Crashlytics for iOS (with CrashKiOS)
1. In the same Firebase project, **Add app → iOS**. Enter the bundle ID (set in `mobile/iosApp`). Download **GoogleService-Info.plist**.
2. Store it like the Android file: GitHub secret `GOOGLE_SERVICE_INFO_PLIST` (base64), and a local copy in `mobile/iosApp/` ignored by git.
3. The iOS app adds the Firebase SDK through Swift Package Manager, and the shared Kotlin module uses Touchlab's **CrashKiOS**. At start-up, Crashlytics starts first, then the Kotlin hook `setCrashlyticsUnhandledExceptionHook()` is installed.
4. **Symbols:** Crashlytics needs the dSYM files of the app **and of the Kotlin framework**. The `release.yml` and nightly iOS jobs run Crashlytics' `upload-symbols` tool for both. Without the Kotlin framework's dSYM, Kotlin crashes show only memory addresses.
5. Run a debug build on a Simulator or iPhone, press **Test crash**, reopen the app, and check Crashlytics.
6. A crash that starts in Kotlin shows **two reports**: a non-fatal with the Kotlin stack trace, and the fatal crash. That's expected. Read the Kotlin one.
7. In **Crashlytics → Alerts**, keep the email alerts for new fatal issues, regressions and velocity (a crash affecting many users quickly).

## Part K: Better Stack for uptime, heartbeats and a status page
1. Sign up at betterstack.com and open **Uptime**. The free plan has 10 monitors (3-minute checks), 10 heartbeats and one status page.
2. Create monitors:

   | Monitor | URL | Check |
   |---|---|---|
   | API health | `https://<api>/health` | Status 200 |
   | Admin | `https://<admin>/login` | Status 200 |
   | Demo form | a public form URL of the demo agency | Keyword: the form's title |

3. Create three **heartbeats**: `demo-reset` (daily), `reconcile` (daily) and `fx-rates` (daily), each with a grace period of a few hours. Copy each heartbeat URL into Render as `HEARTBEAT_URL_DEMO_RESET`, `HEARTBEAT_URL_RECONCILE` and `HEARTBEAT_URL_FX`. The jobs call them when they finish.
4. Create a **status page** with the three monitors. Optionally point `status.<your-domain>` at it.
5. Copy the monitor's **badge** link into the README.

**Alternative:** UptimeRobot's free plan has 50 monitors at 5-minute checks and one status page. Use it if you need more monitors.

## Part L: who gets alerts
- Everything emails the owner by default: Datadog monitors, Sentry issues, Crashlytics alerts and Better Stack incidents.
- To get chat alerts, create one Slack or Discord channel and add its webhook in each tool's notification settings.
- Run the **alert drill** from the [test plan §9.6](../TEST-PLAN.md#96-monitoring-nfr-14-nfr-16) once after setup, to prove every alert reaches you.

---

## Where each value goes
| Value | From | Goes to |
|---|---|---|
| `TELEMETRY_BACKEND` | You choose: `datadog`, `otlp` or `none` | Render (rally-api) |
| `DD_API_KEY` | Datadog → API Keys | Render (rally-api) |
| `DD_SITE` | Your Datadog URL, e.g. `us5.datadoghq.com` | Render; Vercel (`VITE_DD_SITE`, `NEXT_PUBLIC_DD_SITE`) |
| `DD_ENV`, `OTEL_SERVICE_NAME`, `TRACE_SAMPLE_RATE`, `LOG_LEVEL` | You choose (`dev`/`live`, `rally-api`, `1`, `info`) | Render (rally-api) |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS` | Grafana Cloud → OTLP connection | Render (rally-api), only with `otlp` |
| `VITE_DD_RUM_APPLICATION_ID`, `VITE_DD_RUM_CLIENT_TOKEN` | Datadog RUM → rally-admin | Vercel (rally-admin) |
| `NEXT_PUBLIC_DD_RUM_APPLICATION_ID`, `NEXT_PUBLIC_DD_RUM_CLIENT_TOKEN` | Datadog RUM → rally-portal | Vercel (rally-portal) |
| `DD_MOBILE_APPLICATION_ID`, `DD_MOBILE_CLIENT_TOKEN` | Datadog RUM → rally-app | GitHub secrets; `mobile/local.properties` |
| `DD_APP_KEY` | Datadog → Application Keys | Your machine only |
| `SENTRY_DSN`, `SENTRY_ENVIRONMENT` | Sentry → rally-api | Render (rally-api) |
| `VITE_SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` | Sentry → rally-admin / rally-portal | Vercel |
| `SENTRY_AUTH_TOKEN` | Sentry → Auth Tokens | GitHub secrets |
| `GOOGLE_SERVICES_JSON` | Firebase → Android app | GitHub secrets (base64); local file not committed |
| `GOOGLE_SERVICE_INFO_PLIST` | Firebase → iOS app | GitHub secrets (base64); local file not committed |
| `HEARTBEAT_URL_DEMO_RESET`, `HEARTBEAT_URL_RECONCILE`, `HEARTBEAT_URL_FX` | Better Stack → Heartbeats | Render (rally-api) |

## Troubleshooting
| Problem | Likely cause and fix |
|---|---|
| Nothing in Datadog APM or Logs; the API log says `403` from the OTLP exporter | `DD_SITE` doesn't match your organisation's site, or the API key is wrong or was revoked. Check the URL you log in at. |
| Traces arrive as `unknown_service` | `OTEL_SERVICE_NAME` is missing in Render. |
| Logs arrive but don't link to traces | The log line has no `trace_id`. Check the request ran inside an OTel context (it's missing for logs written at start-up, which is normal). |
| No RUM sessions from the portal | Analytics cookies weren't accepted, the client token or application ID is wrong, or an ad blocker is on. Try a private window. |
| The Datadog bill is growing | Check **Plan & Usage**. Lower `TRACE_SAMPLE_RATE`, exclude noisy logs, lower the Session Replay rate, or switch to Grafana (part G). |
| Sentry shows minified file names | Source maps weren't uploaded: check `SENTRY_AUTH_TOKEN` in GitHub secrets and the `cd.yml` logs. |
| Crashlytics says a dSYM is missing for iOS | The Kotlin framework's dSYM wasn't uploaded. Re-run the upload step in `release.yml` for that build. |
| A Kotlin crash appears twice in Crashlytics | Expected with CrashKiOS: one non-fatal with the Kotlin stack, one fatal crash. |
| A heartbeat alert fires but the job ran | The job finished after the grace period, or the heartbeat URL in Render is wrong. Check the job's log line `heartbeat sent`. |
