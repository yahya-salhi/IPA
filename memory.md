# Memory — Ticket 08 ADRs 01–10 Accepted & Closed (Ready for Implementation)

Last updated: 2026-12-04 15:43

## What was built

- **Completed & committed full Ticket 08 ADR set (`3c2ab1c`)** on `feature/ticket-08-pedagogical-plan-approval`:
  - `docs/adr/ticket-08-pedagogical-plan-adrs.md` (5,126 lines): **ADR-01 through ADR-10** all **Accepted — Closed** (2026-11-26 through 2026-12-04), including Readiness Audit conditions **C1** (ADR-10 D4), **C2 Decisions 1–6 + C2 Conflicts 1–3** (ADR-10 D5–D10), and **C3 Decisions 1–2** (ADR-10 D11–D12).
- **Pre-Ticket-08 baseline on `main` / `origin/main` (`8575671`):**
  - Phase 1 & Phase 2 complete (Tickets 03–07 ✅; Gate 1 & Gate 2 PASSED).
  - Ticket 07 grounded retrieval & pgvector `0.8.0` (`b81e011`) and Multi-Provider AI Architecture + OpenRouter Gateway (`8575671`) merged and pushed to `origin/main`.
- **No Ticket 08 application/migration/CI code has been written yet** — architectural design is finalized and ready for implementation planning and execution.

## Decisions made

- **Core Ticket 08 Plan Architecture (ADR-01..ADR-09, ADR-10 D1–D3 — all Accepted & Closed):**
  - **ADR-01:** Independent, curriculum-version-pinned `session_templates` (`subject_id`, `curriculum_version_id`, `sequence_id`, optional `source_seance_id`), created on demand; never silently repinned on curriculum supersession.
  - **ADR-02:** Hybrid versioning on `session_template_versions` — in-place draft editing with `revision_id` optimistic concurrency (`409 CONFLICT` on stale revision), new `version_number` per successful AI run or post-approval revision, 5 review states (`draft`, `in_review`, `approved`, `rejected`, `archived`), single active AI plan run per template, full manual-authoring parity when AI Kill Switch is OFF.
  - **ADR-03:** Role-partitioned Formateur retrieval in Node worker (`pdm`, `guide_pedagogique`, `guide_evaluation`, session-scoped `instructor_defined` enrichment with `includeEnrichment` default `true`), fail closed `409 SOURCE_INDEX_NOT_READY` on unindexed subject, immutable per-epoch retrieved-chunk content snapshot, live authorization revalidation at enqueue/claim/commit.
  - **ADR-04:** Versioned `PedagogicalPlanContent v1.0`, `PedagogicalPlanOutput v1.0`, and `PlanGenerationInputs v1.0` with strict Zod / Pydantic v2 parity, server-owned authority fields, and two shallow citation reference kinds (`retrieved_chunk`, `structured_baseline`).
  - **ADR-05:** Dedicated Python `POST /workflows/plan` (provider-independent via `ProviderRegistry` + `ModelCapability.STRUCTURED_GENERATION`) with Node-owned orchestration, two-phase durable one-repair-per-epoch claiming, `FOR SHARE`-corrected lock ordering, and transient-only retry allowlist.
  - **ADR-06:** Three-tier deterministic canonical validator in shared TS (`Tier 1` non-fixable integrity failures, `Tier 2` fixable blocking draft issues, `Tier 3` review warnings), strict 1-to-1 documentary-role alignment, verbatim/PDM-derived/instructor-defined objective classification, `POST_EDIT_CITATION_DRIFT` (Tier 3), and dual approval gate with `validated_revision_id` binding.
  - **ADR-07:** Migration `0013` composite hierarchical FKs, narrow lifecycle triggers, additive nullable `session_template_id` on `curriculum_re_review_flags` (`resolution_trigger = 'template_re_review_acknowledged'`), Formateur subject-scoped auth.
  - **ADR-08:** Fresh grounded regeneration (zero prior-plan prompt recycling, optional same-template `parent_version_id`), clean manual cloning (`creation_mode = 'manual'`), template-serialized monotonic `version_number` allocation, strict cross-curriculum-version non-cloning.
  - **ADR-09:** Ten explicit Ticket 08 `audit_events` actions with reconstructable top-level `{ field, before, after }` diffs, epoch-scoped `ai_run_outputs` + unmodified `ai_run_sources` + read-only `aiRunProvenance` projection, and DB-level append-only immutability triggers (`BEFORE UPDATE OR DELETE`) on `ai_run_outputs` and `ai_run_sources`.
  - **ADR-10 D1–D3:** Formateur-only `/api/session-templates` router + `packages/contracts/src/pedagogical-plan.ts`; two-route UI (`/formateur/sessions`, `/formateur/sessions/:sessionId`) with `07-ui-rules.md` §6 AI-draft visual grammar; 4-layer mandatory offline CI test pyramid (`MockProvider` only) + separate non-CI local Ollama smoke evaluation.
- **Readiness Audit Conditions C1–C3 (ADR-10 D4–D12 — all Architectural Decisions Closed):**
  - **C1 (D4):** `GET /api/curriculum/versions/:versionId/hierarchy` + template-scoped `planningBaseline` embedded on `GET /api/session-templates/:sessionId`.
  - **C2 (D5–D10 + Conflicts 1–3):** Dedicated one-shot `migrate` service (`service_completed_successfully`); 3-role PG17 topology (Owner + `ipa_api` + `ipa_worker`); declarative `NOLOGIN` grants in Migration `0013` + idempotent `provision-roles`; 33-table deny-by-default privilege matrix (`ipa_lock_helper_owner`, `source_index_manifests` column-level `ipa_api` grants + update guard, NULL-safe `acldefault` audit, PG17 `pg_default_acl` clean state); zero `ipa_learner_reader` membership on `ipa_api`/`ipa_worker` (dedicated test-only `ipa_t8_learner_test`); 4-connection PG17 harness (`ownerDb`, `apiDb`, `workerDb`, `learnerTestDb`) preserving Ticket 03–07 tests untouched; controlled restore reconciliation cutover (`MIGRATION_TARGET_DB`, `ALLOW_CONNECTIONS` state machine + two-step rename); strict role-specific env contract (`MIGRATION_DATABASE_URL`, `API_DATABASE_URL`, `WORKER_DATABASE_URL`, migration-only runtime password vars) with zero cross-role fallback and `current_user` fail-fast verification.
  - **C3 (D11–D12):** Hybrid CI — `.github/workflows/ci.yml` (4 sequential `needs:` fail-fast jobs `layer1`→`layer4`, `contents: read`, SHA-pinned Actions, `npm ci` + `uv sync --frozen`, `pgvector/pgvector:0.8.0-pg17` + `redis:7-alpine`) + matching offline local runner `infra/scripts/run-ci.ps1` invoking shared `npm run ci:layer1`..`ci:layer4` with upfront `docker image inspect` / dependency checks.

## Problems solved

- **Closed all 3 C2 PostgreSQL 17 security/privilege conflicts in ADR-10 (2026-12-04):**
  - Conflict 1 (`ipa_internal` `SECURITY DEFINER` helpers owned by zero-table `ipa_lock_helper_owner` with locked `search_path`).
  - Conflict 2 (`source_index_manifests` least-privilege column grants + update guard trigger for `ipa_api`).
  - Conflict 3 (NULL-safe `acldefault` catalog + effective-privilege agreement checks, `pg_default_acl` clean state, Phase 1/2A/2B `SET LOCAL ROLE`, and controlled non-atomic restore cutover with explicit recovery).
- **Retained prior test/runtime notes:** Test PG port is `55439` (`services/api/test/test-env.ts` & `global-setup.ts`); running `ai-run-infrastructure.test.ts` and `grounded-retrieval-e2e.test.ts` in parallel races on singleton `ai_runtime_settings` (pass `--no-file-parallelism` until Layer 2/3 runner separation lands).

## Current state

- **Current branch:** `feature/ticket-08-pedagogical-plan-approval` at `3c2ab1c` (1 commit ahead of `main` / `origin/main` at `8575671`).
- **Committed on branch:** `docs/adr/ticket-08-pedagogical-plan-adrs.md` (`3c2ab1c`).
- **Baseline green (on `8575671` / `98c5861`):** Python `ruff` / `mypy` / `pytest` (94/94), monorepo `lint` & `build`, API PG17 suites (21/21 with `--no-file-parallelism`).
- **Ticket status:** Phase 1 & Phase 2 complete (Tickets 03–07 ✅; Gate 1 & Gate 2 PASSED). **Ticket 08 — Pedagogical plan & approval** architectural design is 100% closed; implementation + 7 mandatory PG17 empirical gates are next.

## Next session starts with

1. Run `/remember restore`.
2. Read the required context files per `AGENTS.md` (`spec4.md`, `context/01..09`, `.scratch/pedagogical-ai-copilot/issues/08-pedagogical-plan-approval.md`) and consult `docs/adr/ticket-08-pedagogical-plan-adrs.md` as the accepted architectural specification.
3. Produce and confirm the ordered Ticket 08 implementation plan covering:
   - C2 PG17 role/env/harness/restore foundation + Migration `0013` + 7 mandatory PG17 empirical gates,
   - C3 4-layer CI workflow (`.github/workflows/ci.yml`) & offline local runner (`infra/scripts/run-ci.ps1` + `ci:layer1`..`ci:layer4`),
   - C1 read APIs + Ticket 08 contracts, pure domain validator, repositories/services, Python `POST /workflows/plan`, worker orchestration, Formateur `/api/session-templates` routes, and React Pedagogical Plan Studio (`/formateur/sessions`, `/formateur/sessions/:sessionId`).

## Open questions

- **Readiness Audit C4 (Ticket 02 local model selection):** Centre server access & local Ollama model selection remain pending (strictly non-CI; does not block Ticket 08 implementation or 4-layer offline CI).
- **Local dev / Compose refresh:** Rebuild Docker Compose `ai-engine`, `api`, `worker`, and new `migrate` service once C2 + Ticket 08 changes land.
- **Unresolved pilot items (Tickets 01–02):** Confirm official module duration, first 3 séances, Guide d'Évaluation criteria (`docs/pilot/guide-evaluation-criteria.md`), INPDP compliance check, and real Formateur display name.
