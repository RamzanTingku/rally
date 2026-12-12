# Datadog as code

Rally's Datadog dashboards, monitors and SLOs, kept in git so they are reviewed like code. What each one shows, and the metrics they read, are described in [TDD §23.4 and §23.8](../../docs/TDD.md#238-dashboards-slos-and-alerts). Account setup is in [setup/monitoring.md](../../docs/setup/monitoring.md#part-f-dashboards-monitors-and-slos).

| Folder | Contents |
|---|---|
| `dashboards/` | 8 dashboards: API overview, queues and jobs, webhooks and payments, Meta and Google Maps quotas, event day, web experience, mobile app, SLO summary |
| `monitors/` | 14 monitors: API errors and latency, queues, dead-letter jobs, webhook failures, lag and rejections, reconciliation, Meta tokens and rate limits, Maps quota, SLO burn rates |
| `slos/` | 5 SLOs: API availability, API latency, webhooks on time, queue health, offline check-in sync |
| `apply.mjs` | Validates the files and creates or updates them in Datadog |

```bash
node ops/datadog/apply.mjs --check                                   # validate only (no keys, no network)
DD_API_KEY=... DD_APP_KEY=... DD_SITE=us5.datadoghq.com node ops/datadog/apply.mjs --dry-run
DD_API_KEY=... DD_APP_KEY=... DD_SITE=us5.datadoghq.com node ops/datadog/apply.mjs --env demo --notify @your-alert-handle
```

- Running it again updates what exists (matched by name or title), so nothing is duplicated.
- Monitor and SLO names get the environment as a suffix, e.g. `(demo)`, so demo and production can live in one Datadog organisation. Dashboards switch environment with the `env` template variable.
- Placeholders in the JSON: `__ENV__` (from `--env`), `__NOTIFY__` (from `--notify`, e.g. `@you@example.com` or `@slack-rally-alerts`), and `slo-id:<file name>` (replaced by the SLO's Datadog ID).
- Edits made in the Datadog UI are overwritten by the next apply. Change the JSON instead: export a widget from the UI with **Copy → JSON**, paste it in, and run `--check`.
- Keep `DD_APP_KEY` on your own machine. It is never stored in CI or on Render.
