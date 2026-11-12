# Memory — Ticket 03 closed: Gate 1 passed on the deployed compose stack

Last updated: 2026-11-12 (~15:00)

## What was built

- **Infra round verified + committed `042bfba`** — `docker-compose.yml` (postgres → api → web, healthchecks, `${VAR:?}` env guards), `services/api/Dockerfile` (multi-stage, CMD = migrate → seed → serve as node user), `apps/web/Dockerfile` + `nginx.conf` (SPA + same-origin `/api` proxy, `X-Forwarded-Proto`), `.dockerignore`, `.env.example` (placeholders only), README (deploy/backup/dev/security), `.gitignore` + `storage/`, `infra/scripts/backup-database.ps1` + `restore-database.ps1` (binary `pg_dump -Fc` via `cmd /c` redirection, Windows PowerShell 5.1 compatible). API fixes in the same commit: `migrate.ts` probes repo root 3–4 levels up (tsx vs dist layouts); session cookie `Secure` follows `req.secure` (not `NODE_ENV`).
- **Design mockups committed `db3a57a`** — 5 new + 1 updated PNG in `context/designs/` (the Round D references).
- **Demo loop executed end to end (Gate 1 evidence)** — `compose up` healthy in enforced order; seeded sign-in through nginx (`:8080`) → httpOnly cookie **without** Secure on plain HTTP; `/api/auth/me` 200; subject MAIN-INFO created (201, contract shape) and listed; unauthenticated GET/POST → 401 French `UNAUTHENTICATED` envelope + `request_id`; wrong password → identical 401; backup `storage/backups/ipa_20261112_143240.dump` → `compose down -v` → fresh `up` (0 subjects) → restore → subject back with **identical id and timestamps**, re-listed through the API.
- **Close-out committed `82c3ddc`** — ticket 03 file all 8 criteria checked + status done; first `context/08-ui-registry.md` entries (FormateurLayout, LoginPage, SubjectListPage, SubjectFormPage, StubPage + Shared Vocabulary section with exact token classes); tracker: ticket 03 ✅, **Gate 1 ✅ PASSED (2026-11-12)**, decision register + notes updated.
- **Mockups anchored `d05e7b4`** — all 6 `context/designs/` PNGs reviewed; registry gains a "Design References" section: mockup→ticket map, spec4 conflicts to never build (role tabs, email login, SSO, hybrid cloud, fictional branding), mockup→token color translation (traffic-light chips → neutral/cobalt-light badges; status colors stay reserved for ticket 15; purple reserved for AI-proposal semantics), and recurring patterns with exact classes (wizard stepper, structure tree, KPI cards, right rail, provenance rows). Ticket 04 file points at it as design source.
- **Mockup-styled pages `c45da1e`** — dashboard stub replaced by a real-data landing (`DashboardPage.tsx`: void-indigo welcome banner with CSS `color-mix` glows, 4 KPI cards, actions rapides, honest empty state — no simulated figures) and the login gained the mockup's input treatment (leading icons, password reveal, placeholders, footer line, brand-panel glows + watermark). Registry updated (DashboardPage entry + LoginPage polish + icon-variant input); tracker decision entry added. Deployed on the compose stack (bundle `index-dDMD4ul9.js` live at :8080).
- Earlier the same day (before this session's memory): Round D Formateur shell `c5f24cd` (login split-screen, void-indigo sidebar 8 destinations, subject list/create/edit + archive, French messages in contracts), tracker closure `2fe1b35`.

## Decisions made

- **Cookie `Secure` = actual request scheme** (`req.secure` via trust proxy), not `NODE_ENV` — LAN/compose runs plain HTTP; TLS proxy flips it automatically.
- **Docker deployment model:** api CMD chains idempotent migrate → seed → serve (no init container); startup order by healthchecks; migration runner works from both tsx and compiled layouts.
- **Backup/restore baseline:** centre's Windows PowerShell 5.1; binary dumps moved through `cmd /c` redirection because PS pipelines corrupt binary streams.
- **`apps/learner-web` deliberately skipped** (spec §7.4 — no empty packages); learner entry ships with gated ticket 16.
- **Registry discipline now active:** `context/08-ui-registry.md` has its first entries + Shared Vocabulary — match exact classes before inventing variants.
- Compose stack left **running** at `http://localhost:8080` for the Formateur's visual pass; `down` keeps pgdata, `down -v` wipes.

## Problems solved

- **Build break in `migrate.ts`:** module-level `migrationsDir` typed `string | undefined` didn't stay narrowed inside the hoisted `applyMigrations` (TS ~6.0.3) → replaced with a `resolveMigrationsDir(): string` helper that throws after probing both layouts.
- **PS 5.1 `Join-Path` bug in both backup/restore scripts:** `Join-Path $PSScriptRoot ".." ".."` (pwsh 7 syntax) fails on 5.1 — scripts had never been executed; nested `Join-Path` form fixes it.
- **First `npm test` of the day failed** ("No test files found" + `pg_type_typname_nsp_index` duplicate key): residue of the crashed previous session — two concurrent global setups raced `CREATE TABLE IF NOT EXISTS`. Clean rerun green twice; no code change needed. If it recurs, check orphaned vitest/docker state first.
- **`git commit --amend` once behaved as a plain commit** (extra commit instead of replace) — detected via parent check, fixed with `reset --soft` + amend; always verify the parent after amending.
- **Docker Desktop wedged mid-session** (background web-image build stuck at step 1, `docker version` hanging 45–120 s even after a Desktop restart, second build died with `failed to execute bake: read |0: file already closed`): the reliable recovery on this machine is `wsl --shutdown` (kills the docker-desktop VM) → force-stop `Docker Desktop` + `com.docker.backend` + `com.docker.build` → relaunch Docker Desktop → engine ready in ~30 s. Build cache survives (the rebuild then took ~40 s of actual build). Same machine previously showed Docker Desktop down / slow pulls — expect this again.
- **Local `npm run dev:api` used to crash** ("Invalid environment configuration: DATABASE_URL/SESSION_SECRET undefined") — fixed in `cb2d8fb`: the dev script chains `--env-file-if-exists=../../.env --env-file-if-exists=.env` (services/api/.env's localhost URL wins) and a committed secret-free `docker-compose.override.yml` publishes postgres on `127.0.0.1:55432`. Dev sequence: `docker compose up -d postgres` → `npm run dev:api` → `npm run dev:web` (:5173 proxies /api to :3000). This shell is Windows PowerShell 5.1 — `Set-Content -Encoding utf8NoBOM` fails; use `[System.IO.File]::WriteAllText` with `UTF8Encoding($false)`.

## Current state

- Branch `feature/ticket-03-foundation`, commits: `c5f24cd`, `db3a57a`, `2fe1b35`, `042bfba`, `82c3ddc`; working tree clean after the memory commit; build/lint/format green; API tests 24/24 green.
- **Ticket 03 done, Gate 1 PASSED** — Docker-deployed sign-in, subject creation, 401 rejections, backup→wipe→restore all demonstrated; stack currently running locally.
- Ticket 01 still open 4/6 (duration, first 3 séances, Guide d'Évaluation → close at ticket-04 document upload; INPDP with administration). Ticket 02 waits for server access.
- `.env` exists locally with real values (never print or commit them); `SEED_FORMATEUR_NAME` is still the "Formateur IPA" placeholder pending ticket-01 name sign-off.

## Next session starts with

1. Run `/remember restore`, then read the tracker Current Position (`context/09-progress-tracker.md`) + ticket 04 file.
2. **Ticket 04 — Import & approve curriculum**: read spec4 §12/§13 + ticket 04 acceptance criteria, then build the screens from the registry's "Design References" section (wizard stepper, plan tree, right rail — our tokens, transcribed mockups). Document parsing lives in the Python engine (nothing lands on the Node side); uploads/approvals are Formateur-only. Ticket 01's P-1–P-3 items close when the official documents (PDM, Guide Pédagogique, Guide d'Évaluation) are uploaded.
3. Before the centre demo: the Formateur's own visual pass at `http://localhost:8080` — the dashboard is now a mockup-styled real-data landing and the login has the mockup's input treatment; `docker compose up -d` if stopped.

## Open questions

- INPDP declaration + retention beyond 12 months — confirm with centre administration (ticket-01 item, still open).
- Official documents (PDM, Guide Pédagogique, Guide d'Évaluation) availability — gates P-1/P-2/P-3 and ticket-01 closure.
- Ticket 02 execution waits for centre server access.
- Real Formateur name for the seeded account (SEED_FORMATEUR_NAME placeholder) before the pilot.
