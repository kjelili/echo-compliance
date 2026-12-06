# Echo Compliance

## About

Echo Compliance is a privacy-first, local-first construction compliance workspace. Teams can capture site updates, generate structured reports, track actions, and export evidence-ready summaries while keeping data on their own devices by default.

The app is designed for user data ownership:
- no mandatory backend or hosted database
- optional sync to a user-selected file in Google Drive or OneDrive synced folders
- encrypted backup/import support with passphrase protection

Echo Compliance is a local-first web app for fast construction-site reporting where users own their data by default:
- voice or text updates
- AI-structured daily logs
- photo attachments
- searchable history
- PDF export
- copyable email summary
- one-click daily brief sharing
- one-click daily site digest sharing
- action board with owner/due/status tracking
- hard reminder escalation for overdue actions
- shift handover and toolbox talk drafts
- recurring risk insights and quick filters
- compliance pulse score with 48-hour SLA forecast and evidence gap radar
- local device storage (no required backend/database)
- optional user-owned sync file in Google Drive or OneDrive synced folders
- encrypted backup export/import with passphrase protection
- immutable local audit trail for key data operations
- session PIN lock with configurable idle auto-lock timeout
- sensitive-data warning prompts before copy/export actions
- local storage health metrics (usage, quota, record counts)

## Project Structure
- `packages/core/` - the compliance engine (pure, dependency-free; shared by everything below)
- `frontend/` - React UI (local-first, default)
- `backend/` - Express API (optional server deployment mode)
- `skill/` - Echo Compliance as an agent skill (Claude Code, Codex, Cursor, …)
- `docs/` - requirements and implementation process
- `remotion-demo/` - demo video composition

## Agent Skill
`skill/echo-compliance/` is a self-contained `SKILL.md` skill with a zero-dependency Node CLI that
keeps a local JSON ledger (same format as the web app's backup, so data moves both ways).

- Try it: `node skill/echo-compliance/scripts/echo.mjs --help`
- Test: `npm test -w skill`
- Package for a marketplace: `npm run package -w skill` → `skill/dist/echo-compliance-skill.zip`
- Listing copy: `skill/LISTING.md`

The skill bundles a generated copy of `packages/core` (`scripts/lib/core.mjs`). After changing the
core, run `npm run build -w skill`; `npm test -w skill` fails if the copy is stale.

## Quick Start
1. Install dependencies:
   - `npm run install:all`
2. Start frontend:
   - `npm run dev -w frontend`
3. Open:
   - frontend: `http://localhost:5173`

### Local-first mode (default)
- App features run in-browser and persist to local device storage.
- No backend/API/database is required to create logs, actions, insights, and exports.

### Optional cloud-backed file sync (user-owned)
- Use the **Data Ownership** panel in the app.
- Click **Connect Drive File** and choose a JSON file in your local Google Drive or OneDrive synced folder.
- Use **Sync Now** to persist the latest state to your chosen file.
- Use **Export Backup** / **Import Backup** for manual portability.

## Verification Steps
0. All tests (core, backend, skill):
   - `npm test`
1. Backend tests:
   - `npm run test -w backend`
2. Frontend build:
   - `npm run build -w frontend`
3. Backend syntax check:
   - `npm run build -w backend`
4. Full project build:
   - `npm run build`
5. Detailed verification log:
   - `docs/04-build-verification.md`

## Remotion Demo Video
1. Open studio:
   - `npm run dev -w remotion-demo`
2. Render MP4:
   - `npm run render -w remotion-demo`
3. Output file:
   - `remotion-demo/out/demo.mp4`

## Vercel Deployment
1. Ensure `vercel.json` exists in project root (included).
2. Import repo/folder into Vercel.
3. Build settings:
   - Build Command: `npm run build -w frontend`
   - Output Directory: `frontend/dist`
4. Deploy.

### Notes for Vercel runtime (optional backend mode)
- API routes are served via `api/[...all].js`.
- Configure Redis for durable storage (without it, Vercel storage is ephemeral `/tmp` and data is lost):
  - `REDIS_URL` (recommended) e.g. `rediss://default:<password>@<host>:<port>`
  - or `REDIS_PASSWORD` + `REDIS_ENDPOINT` (`host:port`) (+ optional `REDIS_USERNAME`)
- Set `ECHO_API_KEY` to require `Authorization: Bearer <key>` on all API routes. Without it, anyone
  with the URL can read and change every log.
- `CORS_ORIGINS` (comma-separated) to allow cross-origin browser clients; same-origin only by default.
- Uploads: images only (JPEG/PNG/WebP/HEIC), 10 MB each, 6 per log; served as downloads from `/api/uploads`.
- Optional frontend API override env var: `VITE_API_BASE` (defaults to `/api` in production and `http://localhost:4000/api` in local dev).

## Notes
- The built-in summarizer is deterministic, rule-based and local-first (word-boundary keyword rules
  with negation handling, so "no incidents" or "drainage" don't raise false alarms). The agent skill
  lets the user's own agent supply the structure instead, validated by the same engine.
- The app can operate fully without any external database.
- Backend + Redis remain available for teams that prefer server-managed deployments.

## GitHub About (Suggested)
- Description: `Privacy-first, local-first construction compliance app with AI-structured logs, action tracking, encrypted backups, and user-owned data sync.`
- Topics: `local-first`, `privacy-first`, `construction`, `compliance`, `react`, `vite`, `offline-first`, `data-ownership`, `safety`, `reporting`
