# Elite Dangerous Time Trials Leaderboard

A web application that displays Elite Dangerous Time Trials leaderboards, pulling live data from the upstream API and caching it in a local SQLite database.

## Tech stack

| Layer | Choice |
|---|---|
| Language | Python 3.11+ |
| Web framework | FastAPI + Jinja2 |
| ASGI server | Uvicorn |
| Database | SQLite via aiosqlite |
| HTTP client | httpx (async) |
| Background scheduler | APScheduler |
| Frontend | Vanilla JS (ES modules) + CSS |

## Features

- **Race index** — card grid of all time trials with filters for active races, commander, and vehicle type. Each card shows the race type badge, entry count, and (if a commander is set) their current position.
- **Race detail page** — ranked results table with a scaled horizontal bar chart (Apache ECharts) showing finish times to scale. Highlights the selected commander's row.
- **Commander page** — ranked table of a commander's results across all races, grouped by vehicle type. Includes percentile ranking per race and a time-improvement column. Sortable by percentile or most recent.
- **Opportunities section** — enter your current star system to find nearby races worth your attention:
  - *Improvement Opportunities* — races you've already competed in, ranked by catchability score based on proximity to the positions above you and how many places a single 10% improvement would gain.
  - *Not Done Yet* — nearby races you haven't entered, sorted by distance. Both tabs support Type and Distance filters.
- **Trophy Case** — gold/silver/bronze medal counts at a glance on the commander page.
- **Alpha testing** — the Alpha tables have a final Tested checkbox column for races you have completed and provided feedback on. Selections persist across filtering, sorting and reloads in this browser only (not per commander), as a JSON array of race keys in the single local-storage entry `tt_alpha_peer_reviews`.
- **Race picker** (`/today`) — a race picker using vehicle, Circuit / Multi-planet classification, personal race history, current daylight, median finisher time, and travel distance.
  - Uses the selected profile and the same output and catchability calculation as Improvement Opportunities. New-to-you races appear first, ordered by distance. Completed races follow, ordered by catchability then distance, with first-place results last. Without a profile, personal history filters are unavailable.
  - The index filter bar above the results provides live search, Hide Remote, Hide Horizons, and feature-gated Hide 💔 / Only Powerplay controls, sharing the index's saved filter settings. Sorting defaults to catchability then distance; activity, name, date added and feature-gated favourites sorting apply within the new / completed groups. Daylight remains exclusively in the query builder. Result filters narrow the submitted matches immediately without refetching.
  - Duration bands are <5 minutes, 5–10 minutes inclusive, and >10 minutes. The median counts each finisher's current leaderboard time once; races without finishers cannot match a duration band.
  - Travel limits are strictly <100 or <500 ly; races without coordinates cannot match them. Distances use the last system resolved on this page, if available.
  - Daylight-only excludes unknown daylight on single-planet races and leaves multi-planet races eligible. Submit / Refresh reloads race and daylight data via `/api/race-suggestions` and `/api/daynight-bulk`.
- **Live updates** — the browser polls every 60 s and refreshes automatically when new data is detected. The race page also refreshes on tab focus.
- **SQLite caching** — stores the latest two result rows per commander per race, with incremental updates on change detection.
- **Superseded race filtering** — races marked as superseded or "do not use" in the upstream data are automatically excluded.
- **Cache busting** — static assets include a restart-time version query string to prevent stale browser caches.

## Running locally

```bash
cd timetrials-leaderboard
bash run.sh
```

Then open http://localhost:8090 in your browser.

On startup, the app initializes the local database and begins serving cached data
without waiting for external APIs. Race/results synchronization and any missing or
stale bulk day/night refresh run in the background. The regular polling scheduler
starts after this initial refresh finishes, avoiding overlapping imports. On a
first run with an empty database, races appear as the background import completes.

### Offline mode

To run without making any outbound API calls (serves from the local SQLite cache only):

```bash
OFFLINE=1 bash run.sh
```

The status indicator in the UI will show "Offline — local data" instead of the live polling dot.

## Running as a systemd service

```bash
cp tt-leaderboard.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now tt-leaderboard
```

Run the service as a non-root account with write access to this checkout and its
runtime data. The supplied unit uses `User=elite` and `Group=elite`; on a dev
checkout, use its owner's account instead. Check the installed unit with
`systemctl show tt-leaderboard -p User -p Group` (blank values for this system
service mean root), and set these values using `sudo systemctl edit tt-leaderboard`.
Reload systemd and restart the appropriate environment after changing them.

Metadata saves atomically replace the JSON file with a temporary file created by
the service account. If the service runs as root, saved files become root-owned;
changing file permissions alone will not prevent this. After switching accounts,
correct any existing root-owned metadata files with `chown` to the chosen account.
The account also needs write access to the repository directory, SQLite database
and image upload directories.

To deploy updates:

```bash
git pull && sudo systemctl restart tt-leaderboard
```

### Racing Hubs and location corrections

In the dev environment, use `/hub/new` to create a named hub,
or `/hub/<slug>/edit` to edit it. Supply one or more exact in-game system
names, one per line in display order. The URL short name is generated from the
hub name if omitted and remains fixed when the display name changes.
Each member system has separate published and Alpha race tables. A system can
belong to multiple hubs, and Alpha-only systems are supported. Membership
is explicit, not proximity-based.

Hubs are listed at `/hubs` and stored in `hubs-metadata.json`,
keyed by URL slug. Each entry has `name`, `systems` (an ordered array), `published`,
`blurb`, `poster_path`, `thumbnail_path`, `video_url`, and `updated_at`.
The hub data endpoints are `/api/hubs` and `/api/hubs/<slug>`.
When deploying from an older version, transfer any local changes from
`collections-metadata.json` into `hubs-metadata.json` before starting the new version.
For example, a minimal published hub is:

```json
{
  "my-race-tour": {
    "name": "My Race Tour",
    "systems": ["Sol", "Achenar"],
    "published": true
  }
}
```

The other fields are optional when editing JSON manually. Existing image paths
can be reused, and `video_url`, if supplied, should be a YouTube embed URL.
The former system pages' descriptions and media were retained during conversion;
the old `/system/...`, `/systems` and `/collections` page routes are no longer available.
There are no database schema changes.

Use `/race/<race-key>/edit-metadata` to override its starting station or body.
Blank override fields use the imported values. Race corrections are in `race-location-overrides.json`;
poster images and thumbnails are stored under `hubs/` and served at
`/system-assets/` to preserve existing image URLs. Include the changed
JSON and image files in the deployment so they are available after `git pull`.
When Alpha time trials are enabled, hubs fetch the Alpha list once and show matching races
for the selected profile. Their Tested checkboxes are shared with `/alphas` in
the current browser. The race-type filter applies across all systems and Alpha
tables; the daylight filter applies only to published races. Both reset to
defaults on page load: all race types enabled and daylight-only disabled.

## Environment variables (`.env`)

All configuration is read from `.env` at startup. Copy `.env` to the deployment directory and adjust as needed. Changes require a service restart.

| Variable | Default | Description |
|---|---|---|
| `ENV` | `prod` | Set to `dev` to enable development-only features (e.g. the add-media link). |
| `OFFLINE` | `false` | Set to `1` to disable all outbound API calls and serve from the local SQLite cache only. |
| `XMAS` | `false` | Set to `true` for festive fairy lights. |
| `STARRY_BG` | `false` | Set to `true` for a starry background. |
| `INARA_API_KEY` | — | Inara API key for fetching commander avatar/profile data. |
| `INARA_APP_NAME` | `elitettleaderboard.vladigor.net` | App name reported to the Inara API. |
| `INARA_APP_VERSION` | `1.0` | App version reported to the Inara API. |
| `INARA_CACHE_DURATION_DAYS` | `7` | How long to cache Inara profile data in the database before refreshing. |
| `DAYLIGHT_API_ENABLED` | `true` | Set to `false` to disable the Day/Night Calculator integration entirely. The race page renders without the ambient overlay or daylight badge. |
| `DAYLIGHT_API_BASE_URL` | `https://eddaynight.de` | Base URL of the Day/Night Calculator service. Override to point at a local instance or a different host. |
| `DAYLIGHT_API_TIMEOUT` | `15.0` | Seconds to wait for the upstream Day/Night Calculator before giving up. |
| `DAYLIGHT_CACHE_TTL` | `300` | Seconds to cache a daylight prediction per race key (5 min default). The countdown timer is recalculated on every request; only the upstream fetch is rate-limited by this value. |
| `ALPHA_TIME_TRIALS_ENABLED` | `false` | Set to `true` to make the Alpha time-trials page available to everyone. |
| `ALPHA_TIME_TRIALS_ENABLED_FOR` | — | Comma-separated commander names allowed to access the Alpha time-trials page when the global flag is disabled. |
