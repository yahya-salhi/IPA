# Memory — Ticket 04: Targeted Module Extraction Audit, Semantic Fixes & Live Docker Sync

Last updated: 2026-11-24 12:08

## What was built

- **Multi-document module identification, reconciliation & subject scoping committed (`6c2062e`, `40658f9`)** on branch `feature/ticket-04-import-approve-curriculum`:
  - Migrations `database/migrations/0007_curriculum_module_identity.sql` (`modules.module_number`, `modules.normalized_module_number`, nullable `planned_hours` on `modules`/`sequences`) and `0008_subject_module_number.sql` (`subjects.module_number`).
  - Domain modules `services/api/src/domain/module-identity.ts`, `source-occurrence-extractor.ts`, and `curriculum-reconciliation.ts`; updated `curriculum-extraction.ts`, `curriculum-validation.ts`, `curriculum-service.ts`, `subjects-service.ts`, `curriculum-routes.ts`.
  - Curriculum Studio & Subjects UI upgrades (`ModuleDetailCard.tsx`, `UnassignedOccurrenceCard.tsx`, `CurriculumReviewStep.tsx`, `ProvenanceBadge.tsx`, `SubjectFormPage.tsx`, `SubjectListPage.tsx`, `curriculum-view-model.ts`) plus `context/08-ui-registry.md`, `context/09-progress-tracker.md`, and `context/designs/Tableau de bord Curriculum Studio audité.png`.
- **Deep Validation Audit fixes committed (`9dda062`)**:
  - `services/api/src/domain/curriculum-reconciliation.ts`: fixed shared end-boundary page warning drop (`endPage`), same-start-page spillover (`nextPage >= startPage`), pre-scoping `categoriesWithModules` so `missing_module_source` emits in targeted mode, and fail-closed handling on non-normalizable `targetModuleNumber`.
  - `services/api/src/domain/source-occurrence-extractor.ts`: required `:` on `Objectif` lines (eliminated garbage `"S STANDARDS"` and `"OPÉRATIONNEL DE PREMIER NIVEAU"` objectives), extracted multi-segment evaluation criteria without trailing punctuation (`7.1`, `1.1.1` across PDM/GP/GE), fixed wrapped GP and quoted GE `competencyStatement` parsing, added shared-boundary `endLocation` tracking and table leakage guard (`unmapped_content`), fixed GE `occurrenceCounter` skipping.
  - `services/api/src/services/curriculum-service.ts`: enforced `proposal.targetModuleNumber` vs locked `subjects.module_number` consistency in `createCurriculumDraft` and `approveCurriculumVersion`.
  - Regression tests added in `services/api/test/module-reconciliation.unit.test.ts` and `services/api/test/curriculum-extraction.test.ts`.
- **Final semantic fixes committed (`58bcaa5`)**:
  - Created `packages/contracts/src/module-number.ts` (exported via `packages/contracts/src/index.ts`) as the single canonical `normalizeModuleNumber` / `cleanRawModuleNumber` shared by `packages/contracts/src/subject.ts` and re-exported by `services/api/src/domain/module-identity.ts`.
  - Replaced source-only stale-revision copy in `apps/web/src/features/curriculum/ApprovalStep.tsx`, `CurriculumReviewStep.tsx`, and `ExtractionStep.tsx` with accurate neutral wording.
  - Added normalization/reconciliation tests in `services/api/test/module-reconciliation.unit.test.ts` and stale-banner tests in `apps/web/test/curriculum-studio.test.tsx`.
- **Docker Compose stack rebuilt and verified live**:
  - Rebuilt and recreated `api` (`ipa-api-1`, image `sha256:c54fc57c436e...`, container `4e0441e68578...`) and `web` (`ipa-web-1`, image `sha256:0e7078fb01c7...`, container `884f4421b892...`, bundle `index-sZZKv0u-.js`). Directly verified commit `58bcaa5` runtime behavior inside both containers.

## Decisions made

- **Extraction strategy (Strategy A):** Full-document synchronous parse via Python `ai-engine`, full-document occurrence extraction, then post-extraction scoping by normalized module number before reconciliation. Clean on page-separated curricula (all 3 ATFP PDFs have 0 shared-start pages); tables on shared boundary pages are guarded as `unmapped_content` rather than silently attributed without `bbox` coordinates.
- **Conservative module-number normalization (`packages/contracts/src/module-number.ts`):** Strip leading zeros only on single-segment identifiers (`017` -> `17`, `M01` -> `M1`). Preserve multi-segment identifiers containing `-`, `.`, or `/` verbatim after uppercasing (`1.01` != `1.1`, `A-01` != `A01` != `A-1`, `01-B` != `1-B`), so hierarchical zero-padding is never merged silently; same-title collisions surface `module_title_collision` for Formateur arbitration. Label stripping requires a space or `.` after `mod`/`module`/`compétence` (`MOD01` -> `MOD1`, not `1`).
- **Neutral stale-revision UI copy:** Because `curriculum_versions` persists only `stale_revision: boolean` (no stale reason column), the frontend uses neutral wording covering both source changes and `subjects.module_number` changes rather than guessing a cause.
- **Ticket 04 & Gate 2 intentionally kept open:** Neither was auto-closed pending final Formateur review and dependent Phase 2 tickets (05–07).

## Problems solved

- **Silent drop of blocking issues on shared boundary pages (`4.7a`) & spillover (`4.7c`)**: Fixed in `computeTargetModulePageRanges` using `nextPage >= startPage` and preserving shared end pages when `explicitEnd >= nextOtherStart`.
- **Cross-module table leakage on shared pages (`4.7d`)**: `pdfplumber` emits all page `TEXT` before page `TABLE` elements without vertical coordinates; shared-boundary pages now route tables to `unmapped_content` instead of leaking into the next module.
- **Fail-open full-programme leak on non-normalizable `targetModuleNumber` (e.g. `EL-02-2001`)**: Fixed by failing closed to `target_module_not_found` in `reconcileExtractedSources` and validating against `normalizeModuleNumber` in `@ipa/contracts`.
- **Real Module 17 semantic noise & dropped criteria**: Removed 2 garbage heading objectives (`"S STANDARDS"`, `"OPÉRATIONNEL DE PREMIER NIVEAU"`), recovered PDM criterion `7.1` plus 18 GP/GE sub-criteria (`M17-1.1.1`..`M17-7.1.1`, 32 total with 292 persisted provenance links across PDM/GP/GE), and fixed truncated GP / table-header-polluted GE competency statements.
- **API integration tests port collision with Compose Postgres**: `services/api/test/global-setup.ts` binds `ipa-test-pg` on `127.0.0.1:55432`; stop `postgres` (`docker compose stop postgres`) before running `npm test -w @ipa/api`, then `docker compose start postgres`.
- **Docker Desktop WSL2 parallel-build HTTP 500 wedge**: Building `api` and `web` concurrently wedged `dockerDesktopLinuxEngine`; recovery is `docker desktop restart`, then sequential `docker compose build api`, `docker compose build web`, then `docker compose up -d --build --force-recreate --no-deps api web`. Also note `docker compose up -d --build` without `--force-recreate` can leave containers pinned to older image digests.

## Current state

- **Branch:** `feature/ticket-04-import-approve-curriculum`, **HEAD:** `58bcaa5`, working tree clean (except this `memory.md` update).
- **Automated checks (all verified passing on `58bcaa5`):**
  - `npm run build` (`@ipa/contracts`, `@ipa/web`, `@ipa/api`): PASS
  - `npm run lint` (`eslint .`): PASS (0 errors/warnings)
  - `npm test -w @ipa/api`: **121/121** PASS (11 files, real PostgreSQL 17)
  - `npm test -w @ipa/web`: **11/11** PASS (2 files)
  - `services/ai-engine` `pytest`: **9/9** PASS
- **Real browser acceptance test (headless Chromium on live Compose stack, 3 real ATFP PDFs):** Passed end to end for Module 17 (`150 h`, `6 h` eval, 3/3 coverage, 11 clean objectives, 32 criteria, 6 occurrences, 0 issues, approval + reload) and Module `17 -> 18` scope change (`v2` stale & `409`, `v1` immutable, `v3` extracts Module 18 `120 h`); verified persisted Postgres rows & audit events. (Run against `9dda062`; `58bcaa5` subsequently verified directly inside rebuilt `api` and `web` containers.)
- **Live Compose stack:** All 4 services (`postgres`, `ai-engine`, `api`, `web`) running and healthy at `http://localhost:8080`.
- **Ticket 04 & Gate 2:** Still open (`🔄` / `⬜`).

## Next session starts with

1. Run `/remember restore` and read `context/09-progress-tracker.md` + `.scratch/pedagogical-ai-copilot/issues/04-import-approve-curriculum.md`.
2. Decide with the Formateur whether to update `context/09-progress-tracker.md` / check off Ticket 04 acceptance criteria after a final visual pass at `http://localhost:8080` (testing `58bcaa5` live UI stale banner & Module 17/18 flows).
3. Once Ticket 04 is signed off and merged/ready, begin **Ticket 05 — Amendments & version progression** (including transitioning prior approved versions to `superseded` on new approval, and keeping Gate 2 open until Tickets 05, 06, and 07 complete).

## Open questions

- **Cold-start synchronous extraction timeout:** Strategy A parses all 345 pages across the 3 ATFP PDFs synchronously (~25s warm in Docker, but exceeded `AI_ENGINE_TIMEOUT_MS=30000` once on cold container start; nginx default `proxy_read_timeout` is 60s). Confirm whether timeout tuning belongs in `.env` / nginx now or waits for Ticket 06 async jobs.
- **Vertical `bbox` coordinates in `ai-engine`:** Shared-page tables are safely diverted to `unmapped_content` rather than leaking; decide if non-ATFP PDFs need `y`-ordered block/table coordinates later.
- **PDM vs GP/GE competency statement wording divergence:** Module 17 PDM omits `"et d'installation"` while GP/GE include it; currently `module.competencyStatement` shows PDM verbatim and occurrences show GP/GE verbatim without raising a conflict.
- **Multiple `approved` versions coexist today:** Approving `v4` does not mark `v3` as `superseded` yet — confirm Ticket 05 handles version superseding.
- **Unresolved centre items (Tickets 01–02):** INPDP retention/declaration, real Formateur display name (`SEED_FORMATEUR_NAME`), and centre server access for Ticket 02 model selection.
