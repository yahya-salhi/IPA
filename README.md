# IPA — Assistant Pédagogique Intelligent

Local-first, French-first teaching platform for vocational training centres. The
Formateur reviews and approves AI-drafted curriculum, plans and séance packs;
learners only ever see approved, explicitly unlocked material. Deployed on the
centre's own Windows Server/LAN — no cloud services.

This repository currently contains ticket 03 (local foundation): sign-in,
subject creation, Docker Compose deployment and demonstrated backup/restore.
Product and engineering source of truth: `.scratch/pedagogical-ai-copilot/spec4.md`.

---

## Repository layout

```
apps/web            Formateur web app (React 19 + Vite, Tailwind v4, self-hosted Inter)
services/api        Application API (Node + Express 5, jose sessions, Drizzle ORM)
packages/contracts  Zod schemas + French validation messages shared by API and UI
packages/config     Shared tsconfig / ESLint / Prettier
database/migrations Plain SQL migrations, applied in order by services/api
infra/scripts       Backup / restore PowerShell scripts
context/            Project docs: standards, UI tokens & rules, registry, tracker
docs/pilot/         Ticket 01–02 pilot records
```

## Requirements

- **Docker Desktop** (deployment and API tests both use Docker)
- **Node.js 22 + npm 10** (development and building images only — the deployed
  stack itself runs entirely in containers)

## Deploy with Docker Compose (the demo path)

1. **Configure** — copy `.env.example` to `.env` and fill in real values:
   generate `SESSION_SECRET` with
   `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"`,
   set a strong `SEED_FORMATEUR_PASSWORD` (min 12 chars) and keep
   `DATABASE_URL` in sync with the `POSTGRES_*` values.

2. **Start** — from the repository root:

   ```
   docker compose up -d --build
   ```

   Startup order is enforced: postgres passes `pg_isready` → api runs its
   idempotent migrations + seed, then serves, gated on `/api/health` →
   web nginx starts and proxies `/api` to it.

3. **Open** — `http://localhost:8080` (or `http://<server-ip>:8080` on the LAN)
   and sign in with the seeded Formateur credentials from `.env`.

Everything persists in the `pgdata` named volume; `docker compose down` keeps
it, `docker compose down -v` wipes it (fresh databases re-migrate and re-seed
on the next `up`).

## Backup & restore (PowerShell)

```
powershell -File infra/scripts/backup-database.ps1
# -> storage/backups/ipa_<timestamp>.dump

powershell -File infra/scripts/restore-database.ps1 -DumpFile storage/backups/ipa_<timestamp>.dump
```

Backups are binary `pg_dump -Fc` archives produced through `cmd /c` redirection
(PowerShell pipelines re-encode streams as text and corrupt them). Restore
stops the api service, runs `pg_restore --clean --if-exists`, and restarts it.
Keep copies of `storage/backups/` outside the server as well — never commit
them (git-ignored).

## Development

The compose stack is also the local development database: the
`docker-compose.override.yml` publishes postgres on the host's loopback only
(`127.0.0.1:55432` — never exposed on the LAN).

1. **Configure once** — copy `services/api/.env.example` to `services/api/.env`
   and set `DATABASE_URL` with the same credentials as the root `.env`
   (password included; the file is git-ignored).
2. **Start** — the postgres container must be running:

   ```
   docker compose up -d postgres
   npm run dev:api          # Express on :3000 (tsx watch, hot reload)
   npm run dev:web          # Vite on :5173, /api proxied to :3000
   ```

   `dev:api` loads the root `.env` first, then `services/api/.env` (its
   `DATABASE_URL` wins), and validates everything fail-fast at startup.

3. **Checks** (no dev database needed — the test suite spins up its own
   disposable postgres container):

   ```
   npm test                 # API suite
   npm run lint             # ESLint
   npm run format           # Prettier
   ```


## Security notes

- Secrets live only in `.env` (git-ignored); nothing secret is baked into
  images or committed.
- Sessions: httpOnly `ipa_session` cookie, signed JWT (12 h), `Secure` set
  automatically when the request arrives over HTTPS (behind a TLS proxy).
- Passwords hashed with bcrypt; login responses are identical for unknown
  usernames and wrong passwords (no enumeration).
- Every API error returns the standard envelope
  `{ error: { code, message, request_id, details } }` with French messages.
- The compose stack serves plain HTTP on the LAN; put TLS in front before
  exposing beyond the centre's network.
