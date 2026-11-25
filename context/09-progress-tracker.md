# Progress Tracker

Update this file after every completed feature. Any AI agent reading this should immediately know what is done, what is in progress, and what is next.

---

## Current Position

- **✅ Done:** documentation sprint — spec4 adopted; 19 tickets written; context files 01–07 rewritten + **08 audit closed**; `AGENTS.md` rewritten; this tracker rebuilt · ticket **03 — Local foundation** (closed 2026-11-12, **Gate 1 PASSED**) · ticket **04 — Import & approve curriculum** (signed off 2026-11-24 — all 11 acceptance criteria verified on `58bcaa5`) · ticket **05 — Amendments & version progression** (closed 2026-11-25 — all 10 acceptance criteria verified: 135/135 API, 16/16 web, 9/9 Python tests + live 9-step headless Chromium Docker Compose acceptance)
- **🔄 In progress:** ticket **01 — Pilot scope & privacy sign-off** — 4/6 criteria met (duration, first 3 séances and Guide d'Évaluation criteria wait for official documents; completion path: `docs/pilot/pilot-scope-signoff.md` §5) · ticket **02 — Hardware gate** — prep complete (5/5 docs in `docs/pilot/hardware-gate/`); execution waits for **server access**
- **⬜ Next:** ticket **06 — AI run infrastructure** (mock-first behind provider interface, next in strict Phase 2 sequence `06 → 07`) → ticket **07 — Grounded retrieval & index** (blocked by 06; completes Gate 2) ∥ ticket **02 execution** (server access)
- **⛔ Blocked:** — (nothing)
- **📌 Phase 2 planning decisions (2026-11-18):** mock-first / config-only model name; strict ticket order 04 → 05 → 06 → 07; two-layer content model (spec4 §3.5) with independent enrichment lifecycle, compatibility pinning and provenance-preserving retrieval. Written into spec4 §3.5 / §10.5 / §18 + tickets 04 / 05 / 07 — **tickets 04 & 05 implemented and signed off; 06 → 07 remain**.

*Last updated: 2026-11-25*

---

## Status Vocabulary & Tracking Rules

Tickets: ✅ Done · 🔄 In progress · ⬜ Not started · ⛔ Blocked
Gates: ⬜ Not reached · 🔄 In progress · ✅ Passed (date + evidence required)

- A ticket stays **one line** until work starts. When it moves to 🔄, expand it with a **Steps** checklist derived from its acceptance criteria in implementation order, and keep it updated live.
- The Current Position block must always match the detail below — update both together.

---

## Phase 1 — Scope, Hardware & Foundation (tickets 01–03)

**Goal:** operating assumptions confirmed; capacity measured and model chosen from evidence; an operable monorepo with auth. *(02 ∥ 03 run in parallel after 01.)*

- 🔄 **01 · Pilot scope & privacy sign-off**
  - ✅ Scope document created & partially signed off — module Maintenance informatique, one operational cohort (D-01 confirmed), Formateur-first AI (D-02 confirmed); duration & first 3 séances pending official documents (`docs/pilot/pilot-scope-signoff.md`)
  - ✅ D-01, D-02, D-05, D-06 recorded per spec §18 (D-05 partial · D-06 approach confirmed, values pending) — see Decision Register
  - ✅ Privacy/retention policy **approved by the responsible authority (in practice)** — `docs/pilot/privacy-retention-policy.md` v1.0; its values are the ticket-18 configuration source, never hard-coded
  - ✅ Learner notice drafted and approved — `docs/pilot/learner-notice.md`
  - ⬜ Confirm duration (300 h ?) against the PDM and designate the first 3 séances — at ticket-04 document upload (P-1, P-2)
  - ⬜ Extract Guide d'Évaluation criteria → `docs/pilot/guide-evaluation-criteria.md` for ticket-15 threshold configuration (P-3)
  - ⬜ INPDP verification with the centre's administration before go-live (open item, policy §10)
- 🔄 **02 · Hardware gate & model selection** *(prep complete — execution waits for server access; parallel with 03)*
  - ✅ Benchmark plan approved — Q4_K_M target quantization, Ollama primary / vLLM escalation, latency & quality thresholds per workflow, cloud adapter out-of-scope per privacy policy §9 (`docs/pilot/hardware-gate/benchmark-plan.md`)
  - ✅ Candidate shortlist approved — Tier S/M/L inference candidates + embedding-model candidates, licence pre-screen; pruned after the hardware report (`candidate-shortlist.md`)
  - ✅ Benchmark task set spec approved — synthetic French mini-PDM, generation schemas, French-quality prompts, §6.3 tutor scenarios (`benchmark-task-set.md`; actual fixtures written at execution)
  - ✅ Hardware report template ready — to fill **on the pilot server itself** (`hardware-report.md`)
  - ✅ Decision skeleton ready — evidence table + gate checklist; selection without rows is invalid (`model-selection.md`)
  - ⬜ Fill hardware report on the centre's server (needs server access)
  - ⬜ Prune shortlist to the fitted tier(s); run benchmarks per plan §5–§6 (needs server access)
  - ⬜ Verify licences at benchmark time; record evidence rows
  - ⬜ Record the decision in `model-selection.md` → unlocks ticket 06
- ✅ **03 · Local foundation** *(closed 2026-11-12 — Gate 1 passed; steps below kept as the record)*
  - ✅ Workspaces scaffold — root `package.json`, `packages/config` (tsconfig/ESLint/prettier), `packages/contracts` (zod) — `3bab4e8`
  - ✅ API foundation — `env.ts`, DB client + schema, migration 0001 (identity/subjects/audit + append-only trigger), idempotent seed — `e63b54a`
  - ✅ HTTP layer — error envelope, request context, jose sessions (12 h cookie), validation boundary, auth/subjects/health routes — `beeedf4`
  - ✅ Test suite — disposable docker postgres, fixtures through real endpoints, 24/24 green — `4faf3e9`
  - ✅ **Round D — apps/web Formateur shell** — React 19 + Vite 8, Router v7 loaders guard routes from server-side session claims, TanStack Query, RHF + contracts schemas, Tailwind v4 tokens (context/06), self-hosted Inter, login split-screen + void-indigo sidebar (8 approved destinations), subject list/create/edit + archive toggle, stub pages elsewhere; French validation messages moved into `packages/contracts` — `c5f24cd`
  - ✅ `apps/learner-web` stub — **deliberately skipped**: spec §7.4 says *"Do not create empty packages/services solely to match this diagram"*; the learner entry is built with its gated ticket (16)
  - ✅ Infra — `services/api/Dockerfile` (multi-stage: manifests → `npm ci` → tsc → slim runtime with hoisted node_modules + `database/migrations`; CMD chains idempotent migrate+seed then serve) · `apps/web/Dockerfile` + `nginx.conf` (static SPA, same-origin `/api` proxy, `X-Forwarded-Proto`) · root `docker-compose.yml` (postgres healthcheck `pg_isready` → api `/api/health` → web; `pgdata` volume; `${VAR:?}` guards) · byte-safe `infra/scripts/backup-database.ps1` + `restore-database.ps1` (cmd /c redirect for binary `-Fc` dumps; Windows PowerShell 5.1 compatible) · `.env.example` placeholders · `.dockerignore` · README · `.gitignore` `storage/` — API fixes in the round: `migrate.ts` resolves `database/migrations` from both src/ and dist/ layouts; session cookie `Secure` follows `req.secure` (LAN/HTTP sign-in works, HTTPS flips it automatically) — `042bfba`
  - ✅ Demo loop on Docker (Gate 1 evidence, 2026-11-12) — `compose up` healthy in the enforced order · seeded sign-in through the nginx proxy (`/api/auth/login` → httpOnly `ipa_session` cookie **without** `Secure` on the LAN's plain HTTP; `/api/auth/me` from claims) · subject MAIN-INFO created (201, contract shape) and listed · unauthenticated GET/POST → 401 French `UNAUTHENTICATED` envelope with `request_id` · wrong password → identical 401 · backup `storage/backups/ipa_20261112_143240.dump` → `compose down -v` → fresh `up` (0 subjects verified) → restore → subject returned through the API with **identical id and timestamps**
  - ✅ Close-out — first `context/08-ui-registry.md` entries (FormateurLayout, LoginPage, SubjectListPage, SubjectFormPage, StubPage + shared vocabulary), ticket 03 checkboxes closed, Decision Register entries

**🚦 Gate 1 — ✅ PASSED (2026-11-12)**
Criteria: Formateur signs in through the real UI and creates a subject on Docker-deployed services; unauthorized access rejected; restore demonstrated.
Evidence: scripted browser-identical flow through the nginx proxy on the deployed compose stack (sign-in with seeded credentials → subject create/list → 401 rejections → backup → volume wipe → restore → subject survives with identical id); 24/24 API tests green; build/lint/format green. The stack was left running at `http://localhost:8080` — the Formateur's own visual pass through the UI is recommended before the centre demo.

---

## Phase 2 — Curriculum Baseline & AI Infrastructure (tickets 04–07)

**Goal:** approved versioned curriculum baseline; async run infrastructure; authorized retrieval. *(06 runs parallel with 04–05 — revised 2026-11-18: one ticket at a time, strict 04 → 05 → 06 → 07, 06 mock-first.)*
**Adopted 2026-11-18:** two-layer content model, independent enrichment lifecycle, version-compatibility pinning, provenance-preserving retrieval (spec4 §3.5 / §10.5 / D-11–D-14); ticket 04 parses synchronously with bounds, no OCR, hard-blocked approval.

- ✅ **04 · Import & approve curriculum** *(closed 2026-11-24 — all 11 acceptance criteria signed off; Gate 2 remains open until 05–07 complete)*
  - ✅ Implementation steps 1–4 (branch `feature/ticket-04-import-approve-curriculum`): curriculum contracts + pure validators (9 unit tests), migration 0002 + versioned draft/approval service (4 integration tests), Python AI-engine parsers (6 pytest tests), and the Formateur-only source upload API with SHA-256, generated storage keys outside the web root and `source_document_uploaded` audit event (4 API tests). Extraction/review API added (Python `/parse` adapter with hard timeout, deterministic proposal builder with provenance, corrections kept separate from extracted originals, documented issue resolution, source replacement as a new version; 5 API tests). Phase 1–2.1 safety & concurrency hardening (`b7dc66e`): subject `created_by` access checks, revision + `validated_revision_id` + `stale_revision` binding (migration 0006), `FOR UPDATE` locking, canonical `computeSourceSetHashFromRecords`, approval-time recomputation + rejection audit, early PDF `MAX_PAGES` abort.
  - ✅ Option A + Curriculum Studio UI wiring (2026-11-23, `fedbe5f`): read-only `GET /api/curriculum/subjects/:subjectId/versions`, modular `@ipa/contracts`-validated 4-step Studio UI (`SourceUploadStep`, `ExtractionStep`, `CurriculumReviewStep`, `ApprovalStep`, `HoursReconciliationCard`, `CurriculumIssuesPanel`, `InlineCorrectionField`, `ProvenanceBadge`), explicit D-15 distinctions (`approvedTotalsHours` vs `subjects.planned_hours`), Journey A links, frontend Vitest + Testing Library suite.
  - ✅ Multi-document module identification & reconciliation (2026-11-23, `6c2062e`, `40658f9`): added `module-identity.ts`, `source-occurrence-extractor.ts`, and `curriculum-reconciliation.ts` reconstructing logical modules across PDM, Guide Pédagogique, and Guide d'Évaluation by normalized official module number; migrations `0007` (`module_number`, nullable `planned_hours`) and `0008` (`subjects.module_number` single-module scoping); upgraded Studio & Subjects UI (`ModuleDetailCard`, `UnassignedOccurrenceCard`, `ReconciliationStatusBadge`, `SourceCoveragePills`, `FormateurCorrectedBadge`); verified against the 3 official ATFP PDFs.
  - ✅ Targeted-module validation audit, semantic fixes & live Docker Compose verification (2026-11-24, `9dda062`, `58bcaa5`): hardened shared boundary page handling, diverted shared-boundary tables to `unmapped_content`, fail-closed `target_module_not_found`, fixed real Module 17 objectives/criteria/competency statements, moved canonical `normalizeModuleNumber` into `@ipa/contracts` (`packages/contracts/src/module-number.ts`), neutral stale-revision copy across Studio steps, rebuilt live Compose containers and verified 121 API / 11 web / 9 Python tests + headless Chromium acceptance on the 3 ATFP PDFs (Module 17 approval + Module `17 -> 18` scope change).

- ✅ **05 · Amendments & version progression** *(closed 2026-11-25 — all 10 acceptance criteria signed off; Gate 2 remains open until 06–07 complete)*
  - ✅ Step 1 — Shared contracts, migrations `0009` + `0010` invariant hardening & Drizzle schema (2026-11-24): added `packages/contracts/src/amendments.ts` + extended `curriculum.ts`; migrations `0009` & `0010` enforce immutable `source_document_versions` metadata + honest backfill + same-document `current_version_id` composite FK, `curriculum_versions` single-approved index + `supersedes_version_id` + immutability trigger + `curriculum_version_sources`, `instructor_amendments` 4-state monotonic lifecycle + same-subject group guard + DB approval gate + deferred superseding trigger, append-only `amendment_version_compatibilities` with one-way revocation, and `curriculum_re_review_flags` with DB-enforced structural vs amendment separation
  - ✅ Steps 2–4 — Domain modules, `DownstreamReReviewMarker` port, backend services/routes & PostgreSQL verification (2026-11-24): added `curriculum-diff.ts`, `amendment-rules.ts`, `ports/downstream-rereview-marker.ts` (real Ticket 05 `structuralFutureSessionMarker` & `amendmentCompatibilityMarker` only — zero fake Ticket 08–12 integrations), `amendment-service.ts`, extended `curriculum-service.ts`, `subject-access.ts`, and `curriculum-routes.ts` (source version history, read-only side-by-side compare, re-review flags & structural resolution, full amendment lifecycle & compatibility confirm/revoke); updated `context/01` & `context/03` audit vocabulary
  - ✅ Steps 5–6 — Frontend UI, verification audit, live Docker Compose acceptance & close-out (2026-11-25): built 3 distinct workspaces in `CurriculumStudioPage` (`Référentiel officiel` with `SourceVersionHistoryPanel` & `ApprovalImpactPreview`, `Enrichissement pédagogique` with `EnrichmentWorkspace` / `AmendmentCard` / `AmendmentFormPanel` using solid borders per `07-ui-rules.md` §6, `Historique & Comparaison` with `VersionHistoryCompareWorkspace` / `VersionDiffView` / `ReReviewFlagsPanel`) + `/formateur/curriculum/:versionId` deep link; audited and hardened async error handling, sibling mutation resets, `@ipa/contracts` Zod form validation, cross-version target filtering, and prior-approved cache invalidation; verified with **135/135 API tests**, **16/16 web tests**, **9/9 Python tests**, build/ESLint/Prettier green, and a **9-step live headless Chromium acceptance run** against rebuilt Docker Compose (`http://localhost:8080`, 0 console errors / 0 uncaught exceptions / 0 HTTP 5xx); imprinted all new UI components into `context/08-ui-registry.md` and closed all 10 checkboxes in Ticket 05
- ⬜ **06 · AI run infrastructure** *(queued next after 05 — mock-first behind provider interface, no hardcoded model name; unblocks 07)*
- ⬜ **07 · Grounded retrieval & index** *(queued after 06 — blocked by 06; completes Gate 2 with mock-provider retrieval proof)*

**🚦 Gate 2 — ⬜ Not reached**
Criteria: approved curriculum version exists; a run retrieves only in-scope, approved chunks; both Phase 2 lines complete.
Evidence: —

---

## Phase 3 — Plan & Artefact Generation (tickets 08–12)

**Goal:** plan → independently reviewable artefacts → publication boundary. *(Runs parallel with Phase 4's 13–14 line.)*

- ⬜ **08 · Pedagogical plan & approval** *(works from curriculum context alone — does not wait for cohort records)*
- ⬜ **09 · Lesson & demo artefacts**
- ⬜ **10 · TP artefacts with feasibility & safety review**
- ⬜ **11 · Formative activities with protected answer keys**
- ⬜ **12 · Publish, unlock & correct the pack** *(blocked by 05, 09, 10, 11)*

**🚦 Gate 3 — ⬜ Not reached**
Criteria: approved artefacts → immutable release → cohort unlock; 05 exercised by correcting an unlocked séance.
Evidence: —

---

## Phase 4 — Delivery, Evidence & Support Board (tickets 13–15)

**Goal:** delivery backbone; evidence with provenance; deterministic, explainable support board.

- ⬜ **13 · Cohorts, deliveries & attendance** *(starts immediately after 04 — never waits for AI infrastructure)*
- ⬜ **14 · Competency evidence & official grades**
- ⬜ **15 · Explainable cohort support board** *(blocked by 06 + 14 — no tutor dependency; lands before 16)*

**🚦 Gate 4 — ⬜ Not reached**
Criteria: statuses computed from recorded evidence with configurable rules; override with reason visible in audit history; no learner-facing surface yet.
Evidence: —

---

## Phase 5 — Learner Gate: Workspace & Tutor (tickets 16–17)

**Goal:** the gated learner surface and the scoped Socratic tutor.

- ⬜ **16 · Learner workspace (gated)** *(blocked by 12 + 14 — the two-track convergence point)*
- ⬜ **17 · Scoped Socratic tutor (gated)** *(blocked by 16)*

**🚦 Gate 5 — ⬜ Not reached**
Criteria: full learner loop (open unlocked séance, submit, feedback, tutor) with zero unauthorized access; named security scenarios green.
Evidence: —

---

## Phase 6 — Lifecycle & Hardening (tickets 18–19)

**Goal:** confirmed policy becomes operating behaviour; pilot proven; go/no-go decided on evidence.

- ⬜ **18 · Retention & deletion per the confirmed policy** *(blocked by 01, 12, 16, 17)*
- ⬜ **19 · Pilot hardening & go/no-go review** *(blocked by 15, 17, 18)*

**🚦 Gate 6 — ⬜ Not reached**
Criteria: documented go/no-go decision (expand / revise / stop) with reasons.
Evidence: —

---

## Documentation Sprint (meta-work, outside ticket flow)

- ✅ `spec4.md` adopted as source of truth
- ✅ 19 tickets rewritten (`.scratch/pedagogical-ai-copilot/issues/`)
- ✅ `01-project-overview.md`, `02-architecture.md`, `03-code-standards.md`, `04-library-docs.md`, `05-build-plan.md`, `06-ui-tokens.md`, `07-ui-rules.md`
- ✅ `AGENTS.md` rewritten (InsForge/Next.js removed; IPA stack, read order, tracker discipline)
- ✅ `09-progress-tracker.md` — rebuilt around the 6 phases / 6 gates
- ✅ `08-ui-registry.md` — audit closed 2026-11-11: no stale Next.js-era entries exist; the registry stays **empty by design** until the first component is built (ticket 03), after which entries follow `07-ui-rules.md` §6 + §11 and `06-ui-tokens.md` token classes

---

## Context File Currency

| File | State |
| --- | --- |
| `.scratch/pedagogical-ai-copilot/spec4.md` | ✅ Current — source of truth |
| `context/01-project-overview.md` | ✅ Current |
| `context/02-architecture.md` | ✅ Current |
| `context/03-code-standards.md` | ✅ Current |
| `context/04-library-docs.md` | ✅ Current |
| `context/05-build-plan.md` | ✅ Current |
| `context/06-ui-tokens.md` | ✅ Current |
| `context/07-ui-rules.md` | ✅ Current |
| `context/08-ui-registry.md` | ✅ Current — updated 2026-11-25 (Ticket 05 3-workspace Curriculum Studio, EnrichmentWorkspace/AmendmentCard/AmendmentFormPanel, VersionHistoryCompareWorkspace/VersionDiffView/ReReviewFlagsPanel, SourceVersionHistoryPanel, ApprovalImpactPreview) |
| `context/09-progress-tracker.md` | ✅ Current (this file) |
| `AGENTS.md` | ✅ Current |

---

## Decision Register (append-only — newest last)

- 2026-11-11 · `spec4.md` adopted as the single source of truth; all other docs derived from it.
- 2026-11-11 · spec4 §7.2 polyglot stack adopted (React+Vite / Express / FastAPI+LangGraph / PostgreSQL+pgvector / Redis+worker / Ollama / Docker Compose) — replaces the old Next.js + SQLite plan.
- 2026-11-11 · Full §7.4 monorepo layout, including `apps/learner-web` and `packages/ui` from day one.
- 2026-11-11 · Drizzle ORM + `postgres.js` on the TypeScript side; document parsing lives in the Python AI engine (`pdfplumber` / `python-docx` / `openpyxl`).
- 2026-11-11 · `bullmq` owns the queue layer for AI runs and ingestion jobs.
- 2026-11-11 · The model is deliberately unnamed until ticket 02's hardware gate; old Qwen/Llama defaults removed everywhere.
- 2026-11-11 · Sequencing: ticket 13 never waits for AI infrastructure; support board (15) before learner workspace (16), with no tutor dependency.
- 2026-11-11 · Visual identity: evolve, not rebrand — semantic color roles and dark sidebar kept; AI-draft visual grammar + accent restraint added to `07-ui-rules.md`.
- 2026-11-11 · Express guards replace Next.js server guards; insecure `SESSION_SECRET` fallback removed.
- 2026-11-11 · Ticket 01 dispositions: D-01 and D-02 **confirmed** (positive choices, beyond §18.2 defaults); D-05 confirmed in part (module Maintenance informatique yes; duration + first 3 séances pending official documents); D-06 approach confirmed, criterion values pending the real Guide d'Évaluation.
- 2026-11-11 · The project lead acts as the centre's **responsible authority in practice** for the pilot; privacy/retention policy v1.0 and learner notice approved on that basis (records: `docs/pilot/`).
- 2026-11-11 · Retention values adopted: submissions / tutor conversations / evidence → cohort end + 12 months; curriculum + packs → until module deletion; audit log 5 years; backup expiry 3 months; access/rectification response 15 days. Configured in ticket 18, never hard-coded.
- 2026-11-11 · Sequencing relaxation: tickets 02 and 03 may start while ticket 01's document-dependent items (P-1–P-3) stay open; ticket 01 closes at ticket-04 document upload. The "no implementation on unconfirmed retention/thresholds" rule is unaffected (retention confirmed; thresholds gated to ticket 15).
- 2026-11-11 · Pilot sign-off records were planned to move to `docs/` once ticket 03 establishes the monorepo — executed the same day (register entry below).
- 2026-11-11 · 08-ui-registry audit closed with an **empty-by-design** outcome — no components exist yet; the registry absorbs 07 §6 (AI-Draft Visual Grammar) + §11 (Accent Restraint) at the first component build (ticket 03).
- 2026-11-11 · Ticket 02 prep complete: benchmark plan (Q4_K_M target · Ollama primary / vLLM escalation · cloud adapter out-of-scope per privacy policy §9, possible later only under explicit institutional approval — never automatic fallback), tiered candidate shortlist + embedding candidates, synthetic-French task set spec, hardware report template, decision skeleton — all in `docs/pilot/hardware-gate/`. Execution (measurements, benchmarks, licence verification) waits for server access; the selected model's name lives only in the decision record and versioned configuration, never hardcoded in code.
- 2026-11-11 · Pilot records moved to **`docs/pilot/`** as part of ticket 03's in-root monorepo setup; earlier register entries and ticket references updated in place during the move. `spec4.md` and `context/` intentionally remain at the repo root.
- 2026-11-12 · Round D visual direction adopted from the `context/designs/` mockups: split-screen login (void-indigo brand panel + single form) and void-indigo sidebar with cobalt active state; brand/SSO/role-tab variants rejected per spec4 — one form, the role comes from server session claims.
- 2026-11-12 · `apps/learner-web` deliberately **not** created in ticket 03 — spec §7.4 forbids empty packages created solely for layout parity; the learner entry is built with its gated ticket (16).
- 2026-11-12 · Session cookie `Secure` follows the actual request scheme (`req.secure` via trust proxy) instead of `NODE_ENV`: the LAN/compose deployment runs plain HTTP, so a hard-coded flag would make browsers silently drop the cookie; a TLS-terminating proxy flips it on automatically.
- 2026-11-12 · Docker deployment model: the api image CMD chains idempotent migrate → seed → serve (no init container); startup order enforced by healthchecks (`pg_isready` → `/api/health`); the migration runner probes the repo root so the same code serves tsx dev and the compiled image layout.
- 2026-11-12 · Backup/restore scripts target the centre's Windows PowerShell 5.1 baseline and move binary `pg_dump -Fc` archives through `cmd /c` redirection — PowerShell pipelines re-encode streams as text and corrupt them.
- 2026-11-12 · Post-Gate-1 polish per the Formateur's request: the dashboard stub became a mockup-styled landing (welcome banner, KPI cards, actions) built on **only real data** — subject count from the API, zeros and stated empty states elsewhere, no simulated figures; the login gained input icons, a password-reveal toggle, placeholders and a footer line, and the brand panels use CSS `color-mix` glows on the theme variables instead of image assets. All of it transcribed through the registry's Design References (our tokens, no traffic-light chips, no rejected variants).
- 2026-11-12 · Local `npm run dev:api` fixed: it never loaded env vars (fail-fast crash on missing `DATABASE_URL`/`SESSION_SECRET`) and the compose postgres was unreachable from the host. The dev script now chains Node's `--env-file-if-exists` (root `.env` first, then `services/api/.env` whose localhost `DATABASE_URL` wins) and a committed, secret-free `docker-compose.override.yml` publishes postgres on **127.0.0.1:55432 only** — the database stays invisible on the LAN.
- 2026-11-13 · Curriculum Studio review-round fixes (ticket 04 visual slice): §6 grammar completed (a Formateur retouch → « Proposition IA — Modifiée », never silently cleared — including on an empty blur), the pre-approval audit grid is computed from real page state with the approve button gated on it, the « Enregistrer » amendment button got a real handler, competency codes were unified to the §5 anchor badge, and an explicit example-data caption was added until the upload/extraction backend lands (its removal is part of that work).
- 2026-11-13 · Dashboard re-transcribed at the project lead's request to match the Curriculum Studio's mockup fidelity: the « Gestion du Programme » mockup (ticket 04–05) replaces the post-Gate-1 welcome-banner landing. The void-indigo hero is retired from this screen (the hero variant stays mapped to the -1 mockup for ticket 08+), the four KPI cards give way to the mockup's Structure / Progression / Actions Rapides / Échéancier / Activités structure, and the real-data-only rule holds — zero progression ring, honest empty states, disabled future views, no simulated figures.
- 2026-11-13 · Shell cleanup round after the layout audit: StubPage rebuilt on the shared page grammar (breadcrumb, header, honest « Espace en préparation » card with icon tile, back link), breadcrumbs added to the subjects pages, the subjects-list empty state moved to the icon-circle pattern, and the studio header given `flex-wrap`. Breadcrumbs now follow one rule everywhere — every crumb except the last links somewhere real (« Accueil » → dashboard) — documented in the registry's Shared Vocabulary.
- 2026-11-17 · At the project lead's request, the Formateur shell and dashboard were re-styled for full fidelity to the `Tableau de bord du formateur IA.png` mockup (after the login page received the same treatment on 11-16): sidebar brand header now uses the logo image + wordmark + baseline with cobalt-pill nav items; topbar became search-pill + bell count badge + theme toggle (inert placeholder) + FR pill (identity only in the sidebar); dashboard hero uses the approved `login-background.png` illustration with a contrast overlay and « CMFPG – Tunisie » caption; KPI cards, module chips, quick-action tiles, activity timeline and the formations donut adopt the mockup's multi-accent look — translated through existing tokens (`status-green/yellow`, `synthesis-purple`, `tutor-cyan`) with no raw hex. This deliberately relaxes §11 accent restraint on this screen; recorded in the registry's DashboardPage entry.
- 2026-11-17 · Nav labels corrected back to the **spec4 / 07 §1 approved list** after a first pass had adopted the mockup's invented wording (Mes Programmes, Studio pédagogique, Gestion des apprenants…): `nav-items.ts` again carries Tableau de bord · Matières · Studio Curriculum · Planificateur de Séances · Cohortes & Apprenants · Progression & Preuves · Exécutions IA, with **Paramètres** rendered from `NAV_BOTTOM` in the sidebar's bottom section. The mockup's *visual* shell is kept (brand block, grouped-item chevrons, tall rows); only the naming follows the spec. Flagged: the DashboardPage file was reworked outside a session with raw-hex classes — pending token remediation (see registry).
- 2026-11-18 · DashboardPage token remediation completed: raw hex, RGBA and raw Tailwind palette colors were replaced with existing utility tokens or token CSS variables while retaining the dashboard's mockup color mapping.
- 2026-11-18 · Phase 2 planning, decision 1: the model name stays out of the repo entirely — `OLLAMA_MODEL` / `EMBEDDING_MODEL` are deployment config filled by ticket 02 after benchmarks, no defaults. Ticket 06 starts mock-first behind the provider interface so 02 no longer blocks development.
- 2026-11-18 · Phase 2 planning, decisions 2–4: spec4's phase list is a coarse roadmap (tickets 04–07 remain the breakdown); Gate 2 = spec4 exit + mock-provider retrieval proof; single-agent order is strict 04 → 05 → 06 → 07 ("parallel" is a multi-agent hint); ticket 04 parses synchronously with size/page/timeout bounds, no OCR, hard-blocked approval with no override.
- 2026-11-18 · Phase 2 planning, decisions 5–7 (spec4 D-11/D-12/D-13): two content layers — immutable Official Curriculum + Instructor Enrichment — with the invariant that enrichment never modifies, overwrites or silently alters official content; "Instructor Enrichment" names the layer and "Formateur amendment" its change record (`instructor_amendments` retained). Independent lifecycle `draft → in_review → approved | rejected`, Formateur-owned, no new role, with `enrichment_approved` / `enrichment_rejected` events. Usage requires both the pinned official version and the item itself approved; later-version reuse needs explicit `enrichment_compatibility_confirmed` (a compatibility field, not a fifth state); approval grants instructional use, not official status.
- 2026-11-18 · Phase 2 planning, decision 8 (spec4 D-14): approved enrichment is indexed with mandatory provenance (`origin`, pinned version, compatibility, approval, learner scope, source/amendment references) preserved through chunking → retrieval → citations. Official-requirement claims ground only in official-origin chunks; instructor-only content stays out of learner scope; being indexed never grants official status.
- 2026-11-23 · Decision D-15 (`spec4.md` §3.4 & §18): `approvedTotalsHours` originates only from explicit official source documents with stored provenance (never copied from `subjects.planned_hours`); official source disagreement produces an `unresolved_conflict`; absence leaves `approvedTotalsHours` absent without blocking approval; discrepancy against `subjects.planned_hours` emits a separate non-blocking `subject_hours_discrepancy` warning; mismatch against module hours remains deterministic and blocking when both are present. Ticket 04 and Gate 2 remain open.
- 2026-11-24 · Targeted-module extraction & normalization strategy (`9dda062`, `58bcaa5`): Strategy A performs synchronous full-document parsing in Python `ai-engine` + full occurrence extraction, then scopes by normalized module number before reconciliation, diverting tables on shared boundary pages to `unmapped_content` (no silent cross-module leakage without `bbox`). Canonical `normalizeModuleNumber` lives in `@ipa/contracts` (`packages/contracts/src/module-number.ts`) and strips leading zeros only on single-segment IDs (`017` -> `17`, `M01` -> `M1`), preserving multi-segment identifiers (`-`, `.`, `/`) verbatim so hierarchical numbering is never merged silently; non-normalizable targets fail closed (`target_module_not_found`). Stale-revision banners use neutral copy covering both source updates and `subjects.module_number` changes since only `stale_revision: boolean` is persisted.
- 2026-11-24 · Ticket 05 Decision 1 — `instructor_amendments` model & versioning (accepted): Logical amendment group (`amendment_group_id` + `version_number`, `UNIQUE(amendment_group_id, version_number)`) with strictly four Spec4 §3.5 lifecycle states (`draft`, `in_review`, `approved`, `rejected` — no 5th `superseded` state). Once a version enters `in_review`, it becomes immutable; revisions create `vN+1` as a new `draft` in the same group, preserving all prior versions and audit history. Explicit `superseded_by_id` marks when a newer approved version replaces an older approved version in the group, backed by a DB partial unique index (`WHERE lifecycle_status = 'approved' AND superseded_by_id IS NULL`) and transactional locking for concurrency safety. Amendments may be authored against `draft` or `approved` official curriculum versions (never `superseded`), with eligibility requiring both the amendment and its pinned/confirmed official version to be `approved`. `origin = 'instructor_defined'` is enforced by DB CHECK and every DTO; `review` metadata (`reviewed_by`, `reviewed_at`) is populated conditionally on review completion; `affected_sessions` stores structured, validated references to stable curriculum identifiers (contract ready for Ticket 08).
- 2026-11-24 · Ticket 05 Decision 2 — Compatibility pinning & revocation (`amendment_version_compatibilities`, accepted): Dedicated relational table `amendment_version_compatibilities` (`id`, `amendment_id`, `curriculum_version_id`, `subject_id`, `confirmed_by`, `confirmed_at`, `note`, `revoked_by`, `revoked_at`, `revocation_reason`) with composite FKs enforcing subject consistency, append-only history (DELETE forbidden; confirmation columns immutable via DB trigger), and a partial unique index (`WHERE revoked_at IS NULL`) allowing at most one active confirmation per `(amendment_id, curriculum_version_id)` while preserving prior revoked records if ever re-confirmed. Only the current approved amendment (`lifecycle_status = 'approved' AND superseded_by_id IS NULL`) can be confirmed against a strictly later `approved` official curriculum version of the same subject; `pinned_curriculum_version_id` stays immutable. Explicit revocation sets `revoked_by`/`revoked_at`/`revocation_reason` (one-way, immutable once revoked) and emits `enrichment_compatibility_revoked`, immediately removing eligibility for new planning/retrieval while preserving historical confirmation & audit records. DTOs project `enrichmentCompatibilityConfirmed` for the requested version plus full `confirmedVersions[]` history; Ticket 07 joins `WHERE revoked_at IS NULL`.
- 2026-11-24 · Ticket 05 Decision 3 — Official version progression & downstream re-review ledger (`curriculum_re_review_flags` + `DownstreamReReviewMarker`, accepted): Approving `vN` atomically supersedes the prior `approved` official curriculum version (`v(N-1) → superseded` first, then `vN → approved` with `supersedes_version_id = v(N-1).id`), computes a deterministic structural diff (added/removed/modified modules, sequences, séances, competencies, criteria, official total hours), and persists selective re-review flags in `curriculum_re_review_flags` (`scope_policy = 'future_sessions_only'`) inside the same locked DB transaction. Enforced at DB level via partial unique index (`UNIQUE (subject_id) WHERE status = 'approved'`), composite same-subject FK on `supersedes_version_id`, and immutability trigger on `approved`/`superseded` versions (allowing only `approved → superseded`). Historical curriculum versions and references are never modified or invalidated. In Ticket 05, changed/removed structural items and active approved amendments lacking compatibility confirmation for `vN` are flagged (amendment flags resolve only via explicit compatibility confirmation for `vN` or a superseding approved amendment pinned to `vN`, preserving flag history). Re-review status stays strictly separate from official and amendment lifecycles. An injected `DownstreamReReviewMarker` port runs in the same transaction so Tickets 08–12 plug in `session_template` and `artifact` re-review marking without premature stub tables or changes to Ticket 05's core approval logic.
- 2026-11-24 · Ticket 05 Decision 4 — Immutable official source document hardening & version history (accepted): `source_document_versions` becomes the authoritative immutable historical record, storing per-version `original_filename`, `mime_type`, `size_bytes`, `sha256`, `uploaded_by`, `created_at`, `storage_key`, and `version_number`. Migration backfills honestly (from exact `audit_events` version matches + latest-version `source_documents` match only — never fabricating legacy replaced metadata) and enforces non-null on all new rows. A PostgreSQL immutability trigger forbids `DELETE` and blocks updates to stored-original identity/upload columns, permitting only extraction-processing columns (`parser_version`, `extraction_status`, `extracted_at`, `updated_at`). `source_documents` remains the logical container (category + `current_version_id` pointer); no `PATCH`/`PUT`/`DELETE` routes exist on official source originals; each version owns an independent disk file (`wx` create-only, failed replacement cleans up only the new file). New `GET /api/curriculum/sources/:sourceId/versions` endpoint (Formateur-owned, subject-scoped, newest first) feeds source version history in Curriculum Studio without altering provenance, extraction invalidation, or `source_set_hash` rules.
- 2026-11-24 · Ticket 05 Decision 5 — Studio UI architecture, side-by-side comparison & deep-link routing (accepted): Three distinct workspaces inside `CurriculumStudioPage` without altering the 8 approved sidebar destinations: (1) `Référentiel officiel` (existing 4-step wizard + immutable source version history + approval superseding impact preview), (2) `Enrichissement pédagogique` (physically/visually separate from the official wizard, persistent `instructor_defined` invariant banner, solid borders per `07-ui-rules.md` §6 — never AI-draft dashed purple, full amendment draft/version/lifecycle/affected-sessions/compatibility confirm+revoke controls, explicit `Utilisable sur vN` / `Confirmation requise` / `Non éligible` badge), and (3) `Historique & Comparaison` (chronological version timeline, persisted re-review flags with navigation to enrichment review, read-only side-by-side diff via `GET /api/curriculum/subjects/:subjectId/compare` covering official hours, modules, sequences, séances, competencies, criteria, and exact source document versions). Deep-link route `/formateur/curriculum/:versionId` registered in `apps/web/src/routes.tsx` with server-enforced Formateur ownership checks. Browser-based acceptance evidence required after implementation.
- 2026-11-24 · Ticket 05 Blueprint Clarifications (tightening Decisions 1–3 & Spec4 D-12/D-13): (1) **Creation vs approval eligibility:** draft amendments may be created against a `draft` or `approved` official version of the same subject (never `superseded`), are never silently repinned on official version change, and **cannot transition to `approved` unless their pinned official curriculum version is currently `approved`** (enforced at both domain and PostgreSQL trigger/lock level). (2) **Compatibility & revocation permanence:** `amendment_version_compatibilities` preserves original confirmation metadata permanently (no delete/edit); revocation is a single one-way transition (`revoked_by`, `revoked_at`, mandatory non-empty `revocation_reason`) that can never be reactivated; reconfirmation inserts a new record while a partial unique index (`WHERE revoked_at IS NULL`) enforces at most one active confirmation per `(amendment_id, curriculum_version_id)`; both confirmation and revocation audit events are preserved. (3) **`DownstreamReReviewMarker` honest scope:** Ticket 05 implements only real `curriculum_re_review_flags` persistence/lifecycle for existing entities (`module`, `sequence`, `seance`, `amendment`) plus the typed `DownstreamReReviewMarker` port contract — zero fake or placeholder Ticket 08–12 `session_template`/`artifact` integrations. (4) **Separate re-review resolution semantics:** official structural flags (`module`/`sequence`/`seance`) and amendment compatibility flags (`amendment`) are strictly decoupled; confirming amendment compatibility resolves only that exact amendment's flag for that exact target curriculum version and never resolves structural flags; every resolution identifies exact target + target version, preserves immutable resolution metadata/audit history, and `future_sessions_only` never mutates historical sessions or deliveries.
- 2026-11-24 · Ticket 05 Final Edge-Case Confirmations (Options 1A + 2A accepted; implementation authorized starting Step 1): (1A) Revoking an active compatibility confirmation `(A, v2)` while `v2` is still the current `approved` official version preserves the prior resolved flag untouched and inserts a fresh `pending_re_review` amendment flag for `(v1 → v2, A)` so the re-review queue stays aligned with `Confirmation requise` (no new flag for already-superseded target versions). (2A) `draft → in_review` (and `in_review → rejected`) are permitted while the pinned official version is `draft`; only `in_review → approved` is strictly blocked until the pinned official version is currently `approved`.
- 2026-11-24 · Ticket 05 Step 1 Invariant Audit & Migration `0010` Hardening: Added append-only migration `0010_ticket_05_invariant_hardening.sql` closing two DB-level gaps found during the Step 1 audit: (1) composite FK `(current_version_id, id) REFERENCES source_document_versions (id, document_id)` preventing `source_documents.current_version_id` from ever referencing another source document's version; (2) trigger guard enforcing same `subject_id` across all rows sharing an `amendment_group_id`. Also kept Ticket 04's `GET /versions/:versionId` and `GET /subjects/:subjectId/versions` DTO shapes strictly free of internal fields (`sourceSetHash` stays internal).
- 2026-11-25 · Ticket 05 Frontend UI Audit & Sign-Off: Audited all Ticket 05 web components against `spec4.md` §3.5, `06-ui-tokens.md`, `07-ui-rules.md` (§6 solid borders for Formateur enrichment, §11 accent restraint), and `03-code-standards.md`. Fixed unhandled rejections on `mutateAsync` error paths (`AmendmentCard`, `AmendmentFormPanel`, `ApprovalStep`), sibling-only mutation error resets in `EnrichmentWorkspace` (avoiding TanStack Query v5 self-reset observer detachment), form key isolation, `@ipa/contracts` Zod validation + cross-version target filtering in `AmendmentFormPanel`, prior-approved version cache invalidation on approval in `CurriculumStudioPage`, and stale `(ticket 05)` UI copy in `CurriculumReviewStep`. Closed Ticket 05 after 135/135 API, 16/16 web, 9/9 Python tests and a 9-step live headless Chromium Docker Compose acceptance pass (0 console errors, 0 uncaught exceptions, 0 HTTP 5xx).
- 2026-11-25 · Subjects UI Alignment & Safe Empty-Subject Delete: Upgraded `/formateur/subjects` (`SubjectListPage`) and `/formateur/subjects/new` (`SubjectFormPage`) to match Curriculum Studio's visual grammar (structured workspace header, 3 KPI summary cards with D-15 Formateur-hours distinction, `Actives` / `Archivées` / `Toutes` tabs defaulting to `Actives`, search bar, surface card form, `bg-surface` tokens, `role="alert"` banners). Added `DELETE /api/subjects/:subjectId` strictly restricted to completely empty subjects (0 `source_documents`, 0 `curriculum_versions`, 0 `instructor_amendments`) with Formateur ownership lock, `409 CONFLICT` on non-empty subjects, and `subject_deleted` audit logging — preserving all PostgreSQL immutability triggers (`0009`/`0010`) and Ticket 18's governed module-deletion boundary.

---

## Notes

- *(free-form observations, pitfalls, environment quirks — newest last)*
- 2026-11-11 · Open compliance item (privacy policy §10): confirm with the centre's administration whether the pilot's processing requires an INPDP declaration/authorization, and whether training results carry a legal retention obligation — both before pilot go-live.
- 2026-11-12 · The compose demo stack was left running (`http://localhost:8080`) for the Formateur's own visual pass; `docker compose down` keeps the `pgdata` volume, `down -v` wipes it (fresh databases re-migrate and re-seed on the next `up`).
- 2026-11-12 · Windows PowerShell 5.1 gotcha hit by the backup scripts: `Join-Path` accepts a single child path — nest calls for multi-level joins (`Join-Path (Join-Path $x "..") ".."`). Fixed in `042bfba` before first real execution.
- 2026-11-12 · Concurrency reminder for the test suite: the first `npm test` run of the day collided with residue of the crashed previous session (two concurrent global setups → `pg_type_typname_nsp_index` duplicate key on `CREATE TABLE IF NOT EXISTS`); a clean rerun was green twice. If that error appears, check for orphaned vitest/docker state before touching code.
- 2026-11-18 · Dashboard mockup fidelity fix: moved the Excellence pédagogique image under the calendar in a fixed 2:1 aspect ratio with `object-contain`, keeping its trophy visible; the lower content is now a 7/5 split between Activité récente and Mes formations. The hero now uses the composed 6:1 background with left anchoring and a token-based right fade; increased the greeting's left inset to `pl-64 sm:pl-72 md:pl-96 lg:pl-112` so the text clears the book illustration. Dashboard colors now use existing utility tokens or token CSS variables instead of hardcoded values.
- 2026-11-18 · FormateurLayout token cleanup: active navigation and notification badge foregrounds now reference existing foreground tokens instead of raw `white` utilities.
- 2026-11-18 · Formateur shell sizing pass: widened the sidebar from 280px to 300px and slightly enlarged the brand mark, wordmark, and navigation rows; updated the main content offset and UI registry to match.
