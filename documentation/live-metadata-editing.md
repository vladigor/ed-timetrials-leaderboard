# Live Metadata Editing — Design Notes & Future Reference

**Status:** Deferred (decided not to pursue for now)

This note captures the trade-offs, technical blockers in the current codebase, and recommended authentication design (particularly **Cloudflare Access**) if live editing of race metadata, hubs, or media is revisited in the future.

---

## Why Live Editing Is Deferred

Currently, all editorial forms are restricted to `ENV == "dev"` in [app/main.py](../app/main.py). Opening them up on the live environment (`elitettleaderboard.vladigor.net`) runs into two structural issues beyond authentication:

### 1. Live edits collide with `git pull` deployments

Production deploys via `git pull`, and almost all editorial outputs are **version-controlled files** in the repository:

| Editor | Route(s) | Writes to | Tracked in Git? |
|---|---|---|---|
| Race tags | `/race/{key}/edit-metadata` | SQLite `locations.tags` | No |
| Race location overrides (station/body) | `/race/{key}/edit-metadata` | [race-location-overrides.json](../race-location-overrides.json) | **Yes** |
| Racing hubs | `/hub/new`, `/hub/{slug}/edit` | [hubs-metadata.json](../hubs-metadata.json) + `hubs/` | **Yes** |
| Race maps & links | `/race/{key}/add-media` | [media.json](../media.json) + `maps/` | **Yes** |

Editing git-tracked files directly on the live container would leave a dirty working tree, causing `git pull` merge conflicts on future deploys and leaving live changes out of sync with GitHub and the dev environment.

*(Note: **race tags** live solely in SQLite, so they are the one field that would not conflict with `git pull`.)*

### 2. Production maps are served from GitHub

In `api_race_map` ([app/main.py](../app/main.py)), when `ENV == "prod"`, relative `thumbnail` and `target` paths from `media.json` are rewritten to:

```text
https://raw.githubusercontent.com/vladigor/ed-timetrials-leaderboard/refs/heads/main/<path>
```

Because clicking a map thumbnail (and loading the thumbnail itself) fetches the image directly from GitHub's `main` branch, any map uploaded only to the live server's local `maps/` directory would 404 until committed and pushed to GitHub.

---

## Recommended Authentication Approach: Cloudflare Access

If live editing is pursued later—especially if extended to 1–2 other trusted commanders—**Cloudflare Access** (part of Cloudflare Zero Trust) is a much better fit than managing a shared password in `.env`.

### Why Cloudflare Access fits this setup

- The live site is already exposed via **Cloudflare Tunnel**, so Access sits directly in front of the app with no extra infrastructure.
- The free tier supports up to 50 users (more than enough for a small group of trusted editors).
- Requests to protected edit URLs are blocked at Cloudflare's edge before they ever reach nginx or FastAPI.
- **Per-user identity:** Each trusted commander authenticates with their own email (one-time PIN) or identity provider (e.g., GitHub/Discord).
- **Easy revocation & auditability:** Removing one commander's access does not require rotating a shared password for everyone, and Cloudflare logs who accessed which edit route.
- **No brute-force exposure:** No password form is exposed to the public internet for automated guessing.

### How it would work with this app

1. **Cloudflare Zero Trust dashboard:**
   - Create an Access Application targeting the edit paths on `elitettleaderboard.vladigor.net`:
     - `/race/*/edit-metadata`
     - `/hub/new`
     - `/hub/*/edit`
     - `/race/*/add-media`
   - Add an Allow policy listing only the approved editors' email addresses (using One-Time PIN or an OAuth provider).
2. **UI visibility (optional UX polish):**
   - Keep an env var of allowed commander names (similar to `FAVOURITES_ENABLED_FOR` in [app/config.py](../app/config.py)) checked against `localStorage.getItem('tt_filter_cmdr')` purely to hide the "Edit" links from ordinary visitors so the UI stays uncluttered.
   - Remember that `localStorage` and `window.FEATURE_FLAGS` are **not** security boundaries; they only control whether the link is shown.
3. **Backend hardening (defence in depth):**
   - Even with Cloudflare Access in front, verify the `Cf-Access-Jwt-Assertion` JWT signature against Cloudflare's team certs (or at minimum confirm the app is only reachable through the Cloudflare Tunnel and check an explicit `LIVE_EDITING_ENABLED` env flag) so misconfigured tunnels or local network requests cannot bypass Access.
   - Log the authenticated email (`Cf-Access-Authenticated-User-Email` from the verified JWT claims) alongside edits for an audit trail.
   - Note that the app currently relies on `ENV == "dev"` to gate these routes; that check would be replaced with a dedicated flag (e.g., `ENV == "dev" or LIVE_EDITING_ENABLED`).

---

## Fallback Option: App-Level Password Gate

If Cloudflare Access isn't used and an `.env` password is used instead, keep these guardrails in mind:

- **Fail closed:** If the password env var is empty or unset, editing in `prod` must return `403` (never match an empty string).
- **Strong secret & safe comparison:** Use a high-entropy passphrase and compare with `secrets.compare_digest()`.
- **Per-editor credentials preferred over a shared password:** A small mapping (e.g. `cmdr:secret` or hashed values in `.env`) avoids rotating everyone's password when removing one editor and gives a real audit trail.
- **Rate limiting:** Enforce a per-IP lockout/backoff on failed submissions (e.g. 5 failures per 15 minutes), using the real client IP header (`CF-Connecting-IP` / trusted `X-Forwarded-For`) rather than `127.0.0.1`.
- **CSRF protection:** Requiring the password on every `POST` naturally prevents CSRF. If replaced with a login cookie for convenience, use a signed `HttpOnly; Secure; SameSite=Strict` cookie with a short expiry.
- **File upload safety** (if hub/media uploads are ever enabled live):
  - Validate authentication **before** reading upload bodies or running ImageMagick (`convert` in [app/media_utils.py](../app/media_utils.py)).
  - Add a maximum upload size limit (currently `await upload_file.read()` reads unbounded bytes into memory).
  - Restrict external media link URLs in `add_media_submit` to `http://` and `https://` schemes.

---

## Checklist Before Re-enabling in the Future

Before writing any code to enable live editing, decide on:

1. **Scope:** Which editors should be live? (e.g. SQLite-only race tags only, or also station/body overrides, hubs, and maps?)
2. **Storage & Git strategy:**
   - Move `race-location-overrides.json`, `hubs-metadata.json`, and/or `media.json` into SQLite (or untracked overlay files), **or** keep them dev-only.
   - If live map uploads are wanted, decide whether to serve maps directly from the live server (with backups) instead of `raw.githubusercontent.com`, or automate commits back to GitHub.
3. **Auth mechanism:** Configure Cloudflare Access on the edit paths and verify the Access JWT in FastAPI.
4. **Upload hardening:** Add file-size caps and URL-scheme validation if any upload form is included.
