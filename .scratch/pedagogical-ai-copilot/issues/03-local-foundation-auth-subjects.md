# 03 — Local foundation: sign-in, subject creation, operable deployment

**What to build:** On the centre's Windows Server/LAN, a Formateur signs in with an application-managed account and creates a subject with target audience and planned hours. Behind this first vertical slice sits the operable foundation: monorepo layout, Docker Compose deployment, database migrations, an authenticated API with authorization middleware, a French-first React shell, a consistent error envelope, health endpoints, secrets-safe logging, and demonstrated backup/restore. The identity model supports future cohorts, roles and instructors without redesign, without prematurely building multi-tenant permissions.

**Blocked by:** 01 — Confirm pilot scope and privacy/retention rules.

**Status:** ready-for-agent

- [ ] The application deploys via Docker Compose on the local server; services have health/readiness checks and a defined startup order.
- [ ] A Formateur authenticates with secure password hashing and session/token handling; unauthorized users are rejected on protected APIs.
- [ ] The Formateur can create and edit a subject with target audience and planned hours.
- [ ] The React shell shows French-first navigation with the workflow areas stubbed; desktop-first, responsive.
- [ ] API failures return a consistent error envelope that explains what failed and how to recover, without exposing internal paths or credentials.
- [ ] `.env.example` contains placeholders only; no secrets in Git, prompts, logs or frontend bundles.
- [ ] Backup and restore scripts exist and a restore has been demonstrated, not only a backup.
- [ ] Identity and scope derive from server-side session claims and database membership, never from client-provided role flags or IDs.
