# 03 — Local foundation: sign-in, subject creation, operable deployment

**What to build:** On the centre's Windows Server/LAN, a Formateur signs in with an application-managed account and creates a subject with target audience and planned hours. Behind this first vertical slice sits the operable foundation: monorepo layout, Docker Compose deployment, database migrations, an authenticated API with authorization middleware, a French-first React shell, a consistent error envelope, health endpoints, secrets-safe logging, and demonstrated backup/restore. The identity model supports future cohorts, roles and instructors without redesign, without prematurely building multi-tenant permissions.

**Blocked by:** 01 — Confirm pilot scope and privacy/retention rules.

**Status:** done (2026-11-12)

- [x] The application deploys via Docker Compose on the local server; services have health/readiness checks and a defined startup order. — `docker-compose.yml` (postgres `pg_isready` → api `/api/health` → web), images `042bfba`; demo loop executed end to end with all services healthy.
- [x] A Formateur authenticates with secure password hashing and session/token handling; unauthorized users are rejected on protected APIs. — bcrypt + jose HS256 httpOnly cookie (`beeedf4`); 24-test suite (`4faf3e9`); unauthenticated requests rejected with the French `UNAUTHENTICATED` envelope through the nginx proxy during the demo.
- [x] The Formateur can create and edit a subject with target audience and planned hours. — service + routes (`beeedf4`), list/create/edit pages (`c5f24cd`); create exercised on the deployed stack (201, contract shape).
- [x] The React shell shows French-first navigation with the workflow areas stubbed; desktop-first, responsive. — `c5f24cd`: approved 8-destination sidebar, subject pages live, other areas via `StubPage`.
- [x] API failures return a consistent error envelope that explains what failed and how to recover, without exposing internal paths or credentials. — envelope middleware (`beeedf4`), every error response contract-parsed in tests; demo showed `UNAUTHENTICATED` + `request_id` through nginx.
- [x] `.env.example` contains placeholders only; no secrets in Git, prompts, logs or frontend bundles. — `042bfba` (SESSION_SECRET / POSTGRES_* / SEED_FORMATEUR_* placeholders; compose requires real values from `.env`; `storage/` git-ignored).
- [x] Backup and restore scripts exist and a restore has been demonstrated, not only a backup. — `infra/scripts/*.ps1` (`042bfba`); demonstrated: backup → `compose down -v` → fresh `up` → restore → subject returned with identical id and timestamps.
- [x] Identity and scope derive from server-side session claims and database membership, never from client-provided role flags or IDs. — Router v7 loaders guard from `/api/auth/me` claims; `requireRole` + roles table (`beeedf4`, `c5f24cd`).
