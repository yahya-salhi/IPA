# Ticket 08 — Slice 5 Decision Record & Implementation Plan

**Status:** Decisions S5-D1 through S5-D4 Approved & Documented — **READ-ONLY Planning Artifact**  
**Implementation Authorization:** **NOT GRANTED** (Slice 5A and Slice 5B remain NOT GRANTED / NOT YET IMPLEMENTED / NOT YET VERIFIED; wait for separate explicit human authorization for Slice 5A, then separate human acceptance of Slice 5A before starting Slice 5B)  
**Date:** 2026-12-14  
**Branch Baseline:** `feature/ticket-08-pedagogical-plan-approval` (`eba9aad` — Slices 0, 1, 1B Hardening Pillars 1–4, Slice 2, Slice 3, Slice 4A, and Slice 4B complete & accepted)  
**Upstream Authority:** `.scratch/pedagogical-ai-copilot/spec4.md` · `.scratch/pedagogical-ai-copilot/issues/08-pedagogical-plan-approval.md` · `docs/adr/ticket-08-pedagogical-plan-adrs.md` (ADR-01..ADR-10, especially ADR-10 Decisions 1, 2, 3, and 4 / C1) · `context/03-code-standards.md` · `context/04-library-docs.md` · `context/06-ui-tokens.md` · `context/07-ui-rules.md` · `context/08-ui-registry.md`

---

## 1. Inspected Authoritative Sources

All paths, routes, contracts, error codes, and UI rules below were verified directly against the current repository at commit `eba9aad`:

- **Product, Ticket & Architecture:**
  - `.scratch/pedagogical-ai-copilot/issues/08-pedagogical-plan-approval.md` (AC1–AC6)
  - `docs/adr/ticket-08-pedagogical-plan-adrs.md` (ADR-10 Decision 1 §1.1–§1.5, Decision 2 §2.1–§2.10, Decision 3 §3.2 Layer 4, Decision 4 C1 §4.1–§4.4)
  - `context/03-code-standards.md` (§§2, 4, 7, 8, 11, 12, 15)
  - `context/04-library-docs.md` (§9 TanStack Query v5)
  - `context/06-ui-tokens.md`, `context/07-ui-rules.md` (§§1–6, 9–12), `context/08-ui-registry.md`, `context/09-progress-tracker.md`
- **Frozen Shared Contracts (`packages/contracts/src/` — read-only, zero changes in Slice 5):**
  - `packages/contracts/src/pedagogical-plan.ts` (`PedagogicalPlanContent`, `PlanGenerationInputs`, `PedagogicalPlanValidationReport`, `AiRunProvenanceSummary`, `CurriculumVersionHierarchyResponse`, `TemplatePlanningBaseline`, `SessionTemplateSummary`, `SessionTemplateDetailResponse`, `SessionTemplateVersionSummary`, `SessionTemplateVersionDetail`, `SessionTemplateVersionHistoryResponse`, all 16 request/response schemas, `LAYER_B_ACKNOWLEDGEABLE_WARNING_CODES`, `SESSION_TEMPLATE_CODE_REGEX`)
  - `packages/contracts/src/curriculum.ts` (`curriculumReReviewFlagSchema` with `targetType: "session_template"`, `sessionTemplateId`, `resolutionTrigger: "template_re_review_acknowledged"`)
  - `packages/contracts/src/ai-runs.ts` (`aiRunSummarySchema` with `sessionTemplateId`, `aiRunListQuerySchema` with `sessionTemplateId`, `aiRunDetailSchema`, `aiStatusResponseSchema`, `createAiRunResponseSchema`)
  - `packages/contracts/src/retrieval.ts` (`sourceIndexStatusResponseSchema`)
  - `packages/contracts/src/error.ts` (`ERROR_CODES`, `errorEnvelopeSchema`)
- **Mounted Backend Routes (`services/api/src/` — read-only, zero changes in Slice 5):**
  - `services/api/src/routes/session-template-routes.ts` (16 Formateur routes under `/api/session-templates`)
  - `services/api/src/routes/curriculum-routes.ts` (`GET /api/curriculum/versions/:versionId/hierarchy`, `GET /api/curriculum/subjects/:subjectId/re-review-flags`, `POST /api/curriculum/re-review-flags/:flagId/resolve`)
  - `services/api/src/routes/ai-routes.ts` (`GET /api/ai/status`, `GET /api/ai/runs`, `GET /api/ai/runs/:runId`, `POST /api/ai/runs/:runId/retry`, `GET /api/ai/subjects/:subjectId/retrieval/status`)
  - `services/api/src/services/session-template-service.ts` (authoritative error codes & HTTP statuses: `400 VALIDATION_FAILED`, `401 UNAUTHENTICATED`, `403 RESOURCE_NOT_ACCESSIBLE`, `409 CONFLICT`, `409 CURRICULUM_NOT_APPROVED`, `409 SOURCE_INDEX_NOT_READY`, `422 VALIDATION_FAILED`, `500 INTERNAL_ERROR`, `503 AI_DISABLED`)
- **Existing Frontend Baseline (`apps/web/`):**
  - `apps/web/src/routes.tsx` (`/formateur/sessions` currently renders `StubPage`)
  - `apps/web/src/api/api-client.ts` (`ApiError`, `apiFetch`)
  - `apps/web/src/layout/nav-items.ts` (`Planificateur de Séances` → `/formateur/sessions`)
  - `apps/web/src/styles/globals.css` (Tailwind CSS v4 `@theme` tokens)
  - `apps/web/src/features/curriculum/curriculum-api.ts`, `curriculum-keys.ts`, `ReReviewFlagsPanel.tsx`
  - `apps/web/src/features/ai-runs/ai-runs-api.ts`, `ai-runs-keys.ts`, `AiRunsPage.tsx`, `AiStatusBadges.tsx`
  - `apps/web/src/features/subjects/subject-api.ts`, `subject-keys.ts`
  - `apps/web/package.json` (React 19, Vite 8, React Router v7, TanStack Query v5, React Hook Form + `@hookform/resolvers` + Zod v4, Tailwind CSS v4, `lucide-react`, Vitest 5 + `@testing-library/react` + `@testing-library/user-event` + `jsdom`)

---

## 2. Approved Decision Record (S5-D1 through S5-D4)

| ID | Topic | Approved Choice | Refinements & Constraints | Status |
|---|---|---|---|---|
| **S5-D1** | **Cross-feature alignment** | **Option A — Two surgical alignments** | (1) In `ReReviewFlagsPanel.tsx`, partition `targetType === "session_template"` out of `openStructural` so template re-review flags are never labeled as official structural reviews, and link each flag directly to `/formateur/sessions/${flag.sessionTemplateId}` (with inline template-acknowledgement label). (2) In `ai-runs-api.ts` & `AiRunsPage.tsx`, forward optional `sessionTemplateId` in `fetchAiRuns`, label `pedagogical_plan_generation` clearly in French, and link runs carrying `sessionTemplateId` to `/formateur/sessions/${run.sessionTemplateId}`. Preserve all existing behavior for `source_grounding_check`, structural flags, and amendment flags untouched. | Human-approved (2026-12-14) |
| **S5-D2** | **Sub-slice delivery cadence** | **Option A — Two independently reviewed, tested & committed sub-slices (`5A → gate → 5B`)** | **5A:** Typed API clients (`session-templates.ts`, `fetchCurriculumVersionHierarchy`, `fetchSubjectRetrievalStatus`, `sessionTemplateId` forwarding), pure helpers (`plan-view-model.ts`, `plan-client-diff.ts`), **Séance Planner** (`/formateur/sessions`, `SessionPlannerPage`, `SessionTemplateList`, `CreateSessionTemplateDialog`, shared `EditSessionTemplateDialog`, `TemplateReReviewBanner`), S5-D1 alignments, and 5A unit/RTL tests. **5B:** **Pedagogical Plan Studio** (`/formateur/sessions/:sessionId`, `SessionPlanStudioPage`, `PedagogicalPlanEditor`, `PlanValidationPanel`, `PlanAiProvenanceDrawer`, `PlanVersionSidebar`, `PlanVersionCompareDialog`, `GeneratePlanDialog`, `ApprovePlanDialog`, `RejectPlanDialog`, `ArchivePlanDialog`, `PlanVersionHistoryPanel`), 5B RTL tests, and `/imprint` into `context/08-ui-registry.md`. **Hard gate:** Do not start 5B until 5A has been explicitly accepted. | Human-approved (2026-12-14) |
| **S5-D3** | **Studio tab bar, URL version state & template metadata editing** | **Option A — 3-tab strip + URL `?versionId=` sync + shared metadata modal** | (1) Render the 3-tab strip from `07-ui-rules.md` §1: **« Plan pédagogique & Cours »** active; **« Atelier TP »** and **« Centre d'Évaluation »** genuinely non-interactive (`disabled` / `aria-disabled="true"`, non-navigable, zero click/focus-navigation transition) explaining availability in Tickets 10–11; **zero** stub routes (`/tp`, `/assessment` are not registered). (2) Synchronize selected `versionId` via URL `?versionId=` query parameter supporting browser Back/Forward navigation (`useSearchParams`, pushing history entries on explicit user version selection and using `replace: true` only for initial/fallback normalization). (3) Ignore invalid or inaccessible `versionId` query values and apply deterministic fallback order: **current `approved` → latest open (`in_review` / `draft`, `versionNumber DESC`) → latest version (`versionNumber DESC`) → empty/create state**. (4) Expose template metadata editing (`PATCH /api/session-templates/:sessionId`) from both Planner and Studio via one shared compact `EditSessionTemplateDialog` modal. (5) Disable metadata editing in the UI when `curriculumVersionStatus === "superseded"`, while keeping server-side authorization and validation authoritative. | Human-approved (2026-12-14) |
| **S5-D4** | **Planning artifact & authorization gate** | **Option A — Dedicated read-only `docs/plans/ticket-08-slice-5-plan.md`** | Document approved S5-D1..S5-D4, exact file map, component contracts, token/accessibility rules, and RTL test matrix; perform read-only consistency audit; stop and await separate explicit authorization for Slice 5A. | Human-approved (2026-12-14) |

---

## 3. Mandatory Scope & Architectural Constraints

1. **Preserve locked ADR-10 Decisions 2 & 4 (C1):** All route paths, API client signatures, 4-state AI-draft visual grammar, Layer A/Layer B separation, manual-authoring parity, async `202` polling, Kill Switch degradation, and pure client-side comparison rules are binding.
2. **Zero backend, database, migration, or frozen contract changes:** `services/api/`, `services/ai-engine/`, `database/migrations/`, and `packages/contracts/` remain 100% untouched throughout Slice 5.
3. **Zero Learner UI or Learner DTOs:** No `/apprenant/*` routes, no learner components, and no learner-type imports (`LearnerRetrievedChunk`, etc.) anywhere in `apps/web`.
4. **Strict Layer A / Layer B separation:**
   - Layer A (`aiRunProvenance`) is read-only historical metadata (`null` for `manual` versions) displayed strictly in `PlanAiProvenanceDrawer` with the mandatory French disclaimer. `NO_MODEL_CITATIONS_PROVIDED` renders prominently in Layer A only and **never** enters Layer B findings or the approval acknowledgement checklist.
   - Layer B (`validationReport`) is the live current-revision validation state displayed in `PlanValidationPanel` and driving `ApprovePlanDialog` checkboxes dynamically from `warnings[]` + `postEditDrift[]` where `requiresInstructorReview === true`.
5. **Advisory client validation vs. authoritative server validation:** RHF + Zod (`@ipa/contracts`) gives immediate French Tier 1 feedback; server-side Tier 1/2/3 validation, objective classification (`official_requirement` / `officially_derived` / `instructor_defined`), drift detection, optimistic concurrency (`expectedRevisionId`), and Gate 4 approval remain sole authority.
6. **Client-side empty manual editor shell:** Opening « Nouveau plan manuel » creates strictly local client state; zero database row is persisted until the Formateur submits a complete `PedagogicalPlanContent v1.0` to `POST /api/session-templates/:sessionId/versions`.
7. **Zero Ticket 09–11 functionality:** No lesson/demo authoring, no TP feasibility/safety workbench, no formative assessment authoring, no stub routes for `/tp` or `/assessment`.
8. **Code standards (`03-code-standards.md`):** Strict TypeScript (zero `any`, zero unsafe `as` casts), **one exported React component per file** (named exports only), TanStack Query v5 **object syntax only**, token-only Tailwind CSS v4 classes (zero hardcoded hex or raw Tailwind palette classes like `bg-blue-600`), no new npm dependencies.

---

## 4. Exact File Map & Sub-Slice Partitioning

### 4.1 Slice 5A — API Layer, Pure Helpers, Séance Planner & S5-D1 Alignments

| Action | File Path | Responsibility |
|---|---|---|
| **Create** | `apps/web/src/api/session-templates.ts` | Typed REST client for all 16 `/api/session-templates` endpoints + `sessionTemplateKeys` TanStack Query v5 factory (per ADR-10 §2.1 & §2.10). Every request/response validated with `@ipa/contracts`. |
| **Modify** | `apps/web/src/features/curriculum/curriculum-api.ts` | Add `fetchCurriculumVersionHierarchy(versionId)` (`GET /api/curriculum/versions/:versionId/hierarchy` → `curriculumVersionHierarchyResponseSchema`) and `resolveReReviewFlag(flagId, resolutionNote)` alias/reuse for template re-review acknowledgement (same `POST /api/curriculum/re-review-flags/:flagId/resolve` endpoint). |
| **Modify** | `apps/web/src/features/curriculum/curriculum-keys.ts` | Add `hierarchy: (versionId: string) => [...curriculumKeys.all, "hierarchy", versionId] as const`. |
| **Modify** | `apps/web/src/features/ai-runs/ai-runs-api.ts` | Forward optional `query.sessionTemplateId` in `fetchAiRuns`; add `fetchSubjectRetrievalStatus(subjectId)` (`GET /api/ai/subjects/:subjectId/retrieval/status` → `sourceIndexStatusResponseSchema`). |
| **Modify** | `apps/web/src/features/ai-runs/ai-runs-keys.ts` | Add `retrievalStatus: (subjectId: string) => [...aiRunsKeys.all, "retrieval-status", subjectId] as const`. |
| **Modify** | `apps/web/src/features/curriculum/ReReviewFlagsPanel.tsx` | **S5-D1 (1):** Partition open flags into 3 distinct groups — structural (`module \| sequence \| seance`), `session_template` (showing template key, summary, and direct link to `/formateur/sessions/${flag.sessionTemplateId}` + optional inline template acknowledgement using `template_re_review_acknowledged` wording), and `amendment` (unchanged). |
| **Modify** | `apps/web/src/features/ai-runs/AiRunsPage.tsx` | **S5-D1 (2):** Display clear French workflow label for `pedagogical_plan_generation` alongside `source_grounding_check`, and render a direct link to `/formateur/sessions/${run.sessionTemplateId}` when `run.sessionTemplateId` is present. Preserve all existing Ticket 06 diagnostic run behavior untouched. |
| **Create** | `apps/web/src/features/sessions/plan-view-model.ts` | Pure TypeScript helpers (zero React): 4-state AI-draft visual grammar resolver (`resolvePlanVisualState`), deterministic version-list partitioner & sorter (`partitionPlanVersions`: pinned current approved → open `in_review`/`draft` DESC → historical `superseded`/`rejected`/`archived` DESC), URL `?versionId=` fallback resolver (`resolveSelectedVersionId`), Tier 3 required-warning code grouper (`groupRequiredWarningAcknowledgements` — strictly Layer B `warnings[]` + `postEditDrift[]` where `requiresInstructorReview === true`, never Layer A), French label maps (statuses, delivery types, phases, resource categories/levels, assessment methods, objective classifications, retrieval bucket statuses, document categories, Layer B warning codes, audit actions), activity duration total calculator, and French date/duration formatters. |
| **Create** | `apps/web/src/features/sessions/plan-client-diff.ts` | Pure client-side side-by-side comparison helper (`computeClientPlanComparison(left, right)`) comparing two `SessionTemplateVersionDetail` payloads across all canonical `PedagogicalPlanContent v1.0` sections (scalar framing fields, prerequisites, learning objectives + classifications, competency codes, pedagogical methods, timed activities + total duration, resources, safety instructions, assessment approach) with deterministic `added | removed | modified | unchanged` markers. Zero mutations, zero cross-template assumptions. |
| **Create** | `apps/web/src/features/sessions/SessionPlannerPage.tsx` | `/formateur/sessions` top-level Formateur page: breadcrumb, header, subject selector, curriculum version selector (showing `approved` and read-only `superseded` versions; clear guidance when no approved version exists), pending `session_template` re-review banner, sequence-grouped official `seances` reference vs. `session_templates` listing, « Créer une séance » CTA (disabled when curriculum version is `superseded` or missing), and shared `EditSessionTemplateDialog`. |
| **Create** | `apps/web/src/features/sessions/SessionTemplateList.tsx` | Sequence-grouped display clearly separating official extracted `seances` (read-only baseline reference with quick « Créer un modèle depuis cette séance » trigger when curriculum is `approved`) from persisted `session_templates` cards/rows with neutral lifecycle badges, active-run indicator, version counts, « Modifier » metadata button, and « Ouvrir le Studio » link to `/formateur/sessions/${template.id}`. |
| **Create** | `apps/web/src/features/sessions/CreateSessionTemplateDialog.tsx` | Accessible modal dialog (`role="dialog"`, `aria-modal="true"`, Escape to close) using RHF + `createSessionTemplateRequestSchema` for on-demand template creation under a selected approved `sequenceId` and optional `sourceSeanceId`. Enforces restricted ASCII `code` validation client-side (`^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$`) and surfaces actionable French feedback on `409 CONFLICT` (duplicate code) and `409 CURRICULUM_NOT_APPROVED`. |
| **Create** | `apps/web/src/features/sessions/EditSessionTemplateDialog.tsx` | Shared compact modal dialog (reused in Planner 5A and Studio 5B per S5-D3) using RHF + `updateSessionTemplateRequestSchema` for `{ code?, title?, description?, plannedMinutes?, deliveryType? }`. Displays read-only pinned context (`curriculumVersionNumber`, `sequenceCode`, `sourceSeanceId` note) to reinforce immutability; never submits immutable pinning fields; handles `409 CONFLICT` & `409 CURRICULUM_NOT_APPROVED`. |
| **Create** | `apps/web/src/features/sessions/TemplateReReviewBanner.tsx` | Non-destructive explanatory banner displayed when `session_template` re-review flags are pending after curriculum supersession; supports explicit acknowledgement via `POST /api/curriculum/re-review-flags/:flagId/resolve` with mandatory `resolutionNote` (`1..2000` trimmed chars), invalidating template & curriculum re-review caches. |
| **Modify** | `apps/web/src/routes.tsx` | Replace `/formateur/sessions` `StubPage` with lazy-loaded `SessionPlannerPage` (wrapped in `<Suspense>` fallback); route `/formateur/sessions/:sessionId` added in 5B (or placeholder guard — see §5 note: register `/formateur/sessions/:sessionId` in 5B when `SessionPlanStudioPage` lands, so 5A ships zero dead stubs). |
| **Create** | `apps/web/test/plan-helpers.unit.test.ts` | Pure unit tests for `plan-view-model.ts` (4-state precedence, version ordering, `?versionId=` fallback order, Layer B warning grouping excluding Layer A) and `plan-client-diff.ts` (all canonical sections). |
| **Create** | `apps/web/test/session-planner.test.tsx` | RTL suite for `/formateur/sessions` Planner, `CreateSessionTemplateDialog`, `EditSessionTemplateDialog`, `TemplateReReviewBanner`, and S5-D1 regressions in `ReReviewFlagsPanel` & `AiRunsPage`. |

### 4.2 Slice 5B — Pedagogical Plan Studio, Editor, Validation, Provenance, Comparison & Registry Imprint

| Action | File Path | Responsibility |
|---|---|---|
| **Create** | `apps/web/src/features/sessions/SessionPlanStudioPage.tsx` | `/formateur/sessions/:sessionId` two-column responsive Studio workspace: breadcrumb (`Accueil › Planificateur de Séances › {code}`), template header + metadata edit button (disabled when `superseded`), 3-tab strip (`Plan pédagogique & Cours` active; `Atelier TP` & `Centre d'Évaluation` disabled with `aria-disabled="true"` and Ticket 10–11 note), `?versionId=` URL synchronization with Back/Forward & invalid/inaccessible fallback, active-run polling banner (`GET /api/ai/runs/:runId` while `queued \| running`), pending template re-review banner, main column (`PedagogicalPlanEditor` or blank manual shell), right review rail (`PlanValidationPanel`, `PlanAiProvenanceDrawer` trigger/card, `PlanVersionSidebar`, `PlanVersionHistoryPanel`), and action dialogs (`GeneratePlanDialog`, `ApprovePlanDialog`, `RejectPlanDialog`, `ArchivePlanDialog`, `PlanVersionCompareDialog`, `EditSessionTemplateDialog`). |
| **Create** | `apps/web/src/features/sessions/PedagogicalPlanEditor.tsx` | Structured RHF + `pedagogicalPlanContentSchema` editor/viewer covering all canonical `PedagogicalPlanContent v1.0` sections separately: (1) Framing (`title`, `description`, `learnerLevel`, `plannedMinutes`, `deliveryType`, `prerequisites`), (2) `learningObjectives` with authoritative `baseline:objective:*` picker from `planningBaseline.officialObjectives` (preserving exact verbatim `officialText` and never synthesizing keys client-side) + backend-authoritative classification badges (`Exigence officielle`, `Dérivé du PDM`, `Défini par le formateur`), (3) `competencyCodes` picker from `planningBaseline.officialCompetencies`, (4) `pedagogicalMethods`, (5) timed `activities` (with live sum vs. `plannedMinutes` helper), (6) `resources`, (7) `safetyInstructions`, (8) `assessmentApproach` (methods, `planningBaseline.officialEvaluationCriteria` picker, observable evidence, `requiresEvaluationGuideReview`). Enforces 4-state AI-draft visual grammar wrapper, clone lineage banner (`creationMode === "manual" && parentVersionId !== null`), client-side blank shell submission (`POST .../versions`), optimistic-concurrency `PATCH .../versions/:versionId` preserving unsaved edits on `409 CONFLICT` with explicit reload/review prompt, and strict read-only mode on `in_review`, `approved`, `rejected`, `archived`, and `superseded`-curriculum versions. |
| **Create** | `apps/web/src/features/sessions/PlanValidationPanel.tsx` | Layer B panel rendering `PedagogicalPlanValidationReport v1.0`: 3-way duration reconciliation (activity sum vs. `plannedMinutes`, official module/sequence/PDM baseline context, optional `sourceSeancePlannedMinutes`), Tier 1 submission errors (distinct from Tier 2), Tier 2 blocking issues with field/entity paths & remediation guidance (hard-disabling Approval CTA with adjacent reason), Tier 3 dynamic review warnings (`warnings[]` + `postEditDrift[]`, exact affected sections/objectives), `requiresEvaluationGuideReview` notice, stale `ruleVersion` / `validatedRevisionId` indicator, and explicit **« Réévaluer »** CTA calling `POST .../revalidate` with `expectedRevisionId`. |
| **Create** | `apps/web/src/features/sessions/PlanAiProvenanceDrawer.tsx` | Layer A read-only provenance drawer/panel rendered **exclusively** when `aiRunProvenance !== null` (and surfacing explicit integrity errors when the API fails closed for an `ai_assisted` version). Displays execution metadata (`provider`, `model`, `runtimeVersion`, `isMock` badge, `promptVersion`, `schemaVersion`, `retryEpoch`, `status`, `completedAt`), ADR-03 per-bucket retrieval statuses (`pdm`, `guide_pedagogique`, `guide_evaluation`, `instructor_enrichment`), verified `retrieved_chunk` citations with distinct `origin` + `documentCategory` badges (`PDM`, `Guide Pédagogique`, `Guide d'Évaluation`, `Enrichissement Formateur`), verified `structured_baseline` citations in a separate section, immutable `historicalWarnings` prominently rendering **« Aucune citation explicite fournie par le modèle. »** when `NO_MODEL_CITATIONS_PROVIDED` is present, model-reported `uncertaintiesOrGaps` labeled as unverified observations, and the mandatory disclaimer: *« Cette provenance décrit exclusivement la génération IA initiale. Elle ne représente pas l'état de validation actuel du plan. »* |
| **Create** | `apps/web/src/features/sessions/PlanVersionSidebar.tsx` | Ordered version list (pinned current `approved` → open `in_review`/`draft` `DESC` → collapsible historical `superseded`/`rejected`/`archived` `DESC`), neutral lifecycle + origin + lineage badges, non-blocking housekeeping hint when `>= 5` open candidates accumulate (ADR-08 §3.3), « Nouveau plan manuel », « Générer par IA », « Cloner cette version » (`POST .../clone` with `expectedSourceRevisionId`), and « Comparer deux versions » triggers. |
| **Create** | `apps/web/src/features/sessions/PlanVersionCompareDialog.tsx` | Pure client-side side-by-side comparison modal comparing any two versions of the **same** `session_template`: loads full `SessionTemplateVersionDetail` on demand via TanStack Query (`sessionTemplateKeys.version(sessionId, id)`), uses `computeClientPlanComparison`, shows section-by-section differences across all canonical fields, and keeps each version's Layer A provenance, Layer B report, and canonical content visually distinct without mutating either version. Stacks cleanly on narrow screens. |
| **Create** | `apps/web/src/features/sessions/GeneratePlanDialog.tsx` | Template-scoped async generation dialog (`POST /api/session-templates/:sessionId/generate-plan` with stable client `Idempotency-Key` generated via `crypto.randomUUID()` per submission attempt): RHF + `planGenerationInputsSchema` (`targetLearnerLevel`, `localConstraints`, `planningNotes`, `includeEnrichment` toggle defaulting to `true`), optional `parentVersionId` lineage selector (when regenerating from an existing version — preserving existing approved content per AC5), Kill Switch OFF / `SOURCE_INDEX_NOT_READY` / active-run / `superseded` curriculum gating with actionable French recovery messages (keeping manual workflows 100% enabled), `400 VALIDATION_FAILED` secret-scan / field error display, and terminal-failure **« Relancer »** button (`POST /api/ai/runs/:runId/retry`). Never exposes `mockScenario` controls in the production UI. |
| **Create** | `apps/web/src/features/sessions/ApprovePlanDialog.tsx` | Confirmation dialog for `POST .../approve`: derives required warning codes dynamically from current Layer B `validationReport` (`warnings[]` + `postEditDrift[]` where `requiresInstructorReview === true`), groups by code showing every affected section/objective, renders **unchecked-by-default** checkboxes (zero checkboxes when zero reviewable Layer B findings exist; never includes Layer A `NO_MODEL_CITATIONS_PROVIDED`), optional `approvalNote` (`<= 2000` chars), disabled submit until all required codes are checked, and on `409 CONFLICT` / stale report reloads the latest version & Layer B report and requires fresh review (never silently retrying with a new `revisionId`). |
| **Create** | `apps/web/src/features/sessions/RejectPlanDialog.tsx` | Confirmation dialog for irreversible `POST .../reject`: mandatory trimmed `rejectionReason` (`1..2000` chars), submits `{ expectedRevisionId, rejectionReason }`, works even after curriculum supersession for retiring open drafts/`in_review` versions. |
| **Create** | `apps/web/src/features/sessions/ArchivePlanDialog.tsx` | Confirmation dialog for irreversible `POST .../archive`: optional `archiveNote` (`<= 2000` chars), submits `{ expectedRevisionId, archiveNote? }`, works even after curriculum supersession for retiring open drafts/`in_review` versions. |
| **Create** | `apps/web/src/features/sessions/PlanVersionHistoryPanel.tsx` | Read-only audit timeline panel loading `GET /api/session-templates/:sessionId/versions/:versionId/history` on demand, rendering chronological `plan_*` events with French labels, timestamps, safe metadata summaries, and link to `/formateur/ai-runs` for `aiRunId` when `ai_assisted`. |
| **Modify** | `apps/web/src/routes.tsx` | Register lazy-loaded `/formateur/sessions/:sessionId` → `SessionPlanStudioPage` under `/formateur` (`FormateurLayout` + `requireFormateurSession`). |
| **Create** | `apps/web/test/session-plan-studio.test.tsx` | Comprehensive RTL suite covering all ADR-10 §3.2 Layer 4 Studio requirements. |
| **Modify** | `context/08-ui-registry.md` | Post-implementation `/imprint` registering every newly built Slice 5 component (after 5B implementation is verified — never before). |

> **One-component-per-file check:** Every `.tsx` file above exports **strictly one** top-level named React component per `03-code-standards.md` §7. Small internal presentation helpers stay non-exported inside their owning component file (or pure TS data helpers in `plan-view-model.ts` / `plan-client-diff.ts`).

---

## 5. Typed API Client & TanStack Query v5 Invalidation Matrix

### 5.1 Query Keys (`apps/web/src/api/session-templates.ts`)

Matches ADR-10 §2.10 verbatim (object syntax only):

```ts
export const sessionTemplateKeys = {
  all: ["session-templates"] as const,
  list: (filters: SessionTemplateListQuery = {}) => ["session-templates", filters] as const,
  detail: (sessionId: string) => ["session-template", sessionId] as const,
  versions: (sessionId: string) => ["session-template-versions", sessionId] as const,
  version: (sessionId: string, versionId: string) =>
    ["session-template-version", sessionId, versionId] as const,
  versionHistory: (sessionId: string, versionId: string) =>
    ["session-template-version-history", sessionId, versionId] as const,
};
```

Additional keys on existing factories:
- `curriculumKeys.hierarchy(versionId)` → `["curriculum", "hierarchy", versionId]`
- `aiRunsKeys.retrievalStatus(subjectId)` → `["ai-runs", "retrieval-status", subjectId]`

### 5.2 Endpoint Mapping & Precise Cache Invalidation

| Client Function | HTTP Method & Path | Response Schema | Invalidation Scope on Success |
|---|---|---|---|
| `fetchSessionTemplates(filters?)` | `GET /api/session-templates` | `sessionTemplateListResponseSchema` | — (read) |
| `fetchSessionTemplateDetail(sessionId)` | `GET /api/session-templates/:sessionId` | `sessionTemplateDetailResponseSchema` | — (read; embeds `planningBaseline`, `template`, `currentApprovedVersion`, `versions`, `activeRun`) |
| `createSessionTemplate(input)` | `POST /api/session-templates` | `sessionTemplateResponseSchema` | `sessionTemplateKeys.all` |
| `updateSessionTemplate(sessionId, input)` | `PATCH /api/session-templates/:sessionId` | `sessionTemplateResponseSchema` | `sessionTemplateKeys.all` + `sessionTemplateKeys.detail(sessionId)` |
| `fetchPlanVersions(sessionId)` | `GET /api/session-templates/:sessionId/versions` | `sessionTemplateVersionListResponseSchema` | — (read) |
| `fetchPlanVersionDetail(sessionId, versionId)` | `GET /api/session-templates/:sessionId/versions/:versionId` | `sessionTemplateVersionResponseSchema` | — (read) |
| `createManualPlanVersion(sessionId, input)` | `POST /api/session-templates/:sessionId/versions` | `sessionTemplateVersionResponseSchema` | `detail(sessionId)` + `versions(sessionId)` + `all` (list counts) |
| `updatePlanVersionDraft(sessionId, versionId, input)` | `PATCH /api/session-templates/:sessionId/versions/:versionId` | `sessionTemplateVersionResponseSchema` | `detail(sessionId)` + `versions(sessionId)` + `version(sessionId, versionId)` + `versionHistory(sessionId, versionId)` |
| `clonePlanVersion(sessionId, versionId, input)` | `POST /api/session-templates/:sessionId/versions/:versionId/clone` | `sessionTemplateVersionResponseSchema` | `detail(sessionId)` + `versions(sessionId)` + `all` |
| `submitPlanVersionForReview(sessionId, versionId, input)` | `POST /api/session-templates/:sessionId/versions/:versionId/submit-review` | `sessionTemplateVersionResponseSchema` | `detail(sessionId)` + `versions(sessionId)` + `version(sessionId, versionId)` + `versionHistory(sessionId, versionId)` |
| `revalidatePlanVersion(sessionId, versionId, input)` | `POST /api/session-templates/:sessionId/versions/:versionId/revalidate` | `sessionTemplateVersionResponseSchema` | `detail(sessionId)` + `versions(sessionId)` + `version(sessionId, versionId)` + `versionHistory(sessionId, versionId)` |
| `approvePlanVersion(sessionId, versionId, input)` | `POST /api/session-templates/:sessionId/versions/:versionId/approve` | `sessionTemplateVersionResponseSchema` | `all` + `detail(sessionId)` + `versions(sessionId)` + `version(sessionId, versionId)` + `versionHistory(sessionId, versionId)` (+ prior approved version detail if cached) |
| `rejectPlanVersion(sessionId, versionId, input)` | `POST /api/session-templates/:sessionId/versions/:versionId/reject` | `sessionTemplateVersionResponseSchema` | `all` + `detail(sessionId)` + `versions(sessionId)` + `version(sessionId, versionId)` + `versionHistory(sessionId, versionId)` |
| `archivePlanVersion(sessionId, versionId, input)` | `POST /api/session-templates/:sessionId/versions/:versionId/archive` | `sessionTemplateVersionResponseSchema` | `all` + `detail(sessionId)` + `versions(sessionId)` + `version(sessionId, versionId)` + `versionHistory(sessionId, versionId)` |
| `generatePedagogicalPlan(sessionId, input, idempotencyKey)` | `POST /api/session-templates/:sessionId/generate-plan` | `createAiRunResponseSchema` (`202`) | `detail(sessionId)` + `aiRunsKeys.detail(runId)` + `aiRunsKeys.all`; when polled run hits terminal state (`succeeded \| needs_review \| failed`), invalidate `detail(sessionId)` + `versions(sessionId)` + `all` **without** clobbering unsaved local editor drafts |
| `fetchPlanVersionHistory(sessionId, versionId)` | `GET /api/session-templates/:sessionId/versions/:versionId/history` | `sessionTemplateVersionHistoryResponseSchema` | — (read) |
| `fetchCurriculumVersionHierarchy(versionId)` | `GET /api/curriculum/versions/:versionId/hierarchy` | `curriculumVersionHierarchyResponseSchema` | — (read; returns `200` for `approved` & read-only `superseded`, `409 CURRICULUM_NOT_APPROVED` for `draft`) |
| `resolveReReviewFlag(flagId, resolutionNote)` | `POST /api/curriculum/re-review-flags/:flagId/resolve` | `resolveReReviewFlagResponseSchema` | `sessionTemplateKeys.all` + `sessionTemplateKeys.detail(sessionId)` (when known) + `curriculumKeys.subject(subjectId)` |

### 5.3 Server Error Envelope Handling Matrix

| HTTP / Code | Trigger Context | Required UI Recovery Behavior |
|---|---|---|
| `401 UNAUTHENTICATED` | Any protected call | Clear French session-expired message + link to `/login` (route loader redirects on navigation). |
| `403 RESOURCE_NOT_ACCESSIBLE` | Missing/unowned template, version, or hierarchy ID | Safe `role="alert"` red banner with zero existence leakage + back link to `/formateur/sessions`. |
| `400 VALIDATION_FAILED` | Tier 1 manual submit/PATCH, invalid ASCII code, secret detected in `planInputs` | Map `details[].field` back to RHF fields when matched; surface remaining/unknown fields in root `role="alert"` banner; never echo secrets. |
| `409 CONFLICT` | Duplicate template `code`; stale `expectedRevisionId` on PATCH/submit/revalidate/approve/reject/archive/clone; active run already in flight; cross-template idempotency key | **On PATCH:** keep unsaved local edits visible, explain server change, offer explicit « Recharger la version serveur » button (never silently overwrite). **On Approve/Submit/Revalidate:** reload latest version & Layer B report and require fresh review/acknowledgement (never silently retry with new `revisionId`). |
| `409 CURRICULUM_NOT_APPROVED` | Attempting mutation/generation on a `superseded` curriculum version or fetching hierarchy for `draft` | Actionable French alert explaining the pinned curriculum version is no longer active (`superseded` or `draft`); keep historical versions read-only and retirement (`reject`/`archive`) available for open drafts. |
| `409 SOURCE_INDEX_NOT_READY` | Generating AI plan when subject index is not `indexed` | Actionable French recovery notice pointing to source indexing / Curriculum Studio while keeping manual authoring/cloning/editing/approval 100% operational. |
| `422 VALIDATION_FAILED` | `approve` with Tier 2 blockers or missing/unknown/duplicate `acknowledgedWarningCodes` | Surface blocking/missing warning details inside `ApprovePlanDialog` / `PlanValidationPanel` and refresh Layer B report. |
| `503 AI_DISABLED` | Kill Switch OFF (env or DB toggle) on `generate-plan` or `retry` | Disable only AI generation/retry with explicit disablement reasons (`DISABLE_REASON_LABELS`) + link to `/formateur/settings`; keep manual workflows 100% enabled. |
| `500 INTERNAL_ERROR` | Layer A fail-closed provenance integrity error on `ai_assisted` version or unexpected failure | Surface explicit API integrity error (`role="alert"`) — never silently hide `PlanAiProvenanceDrawer` or substitute an empty provenance object. |

---

## 6. Design Tokens, Visual Grammar & Accessibility Requirements

1. **Strict Token Hygiene (`06-ui-tokens.md`, `07-ui-rules.md` §§11–12):**
   - Zero raw hex values and zero raw Tailwind palette classes (`bg-blue-600`, `text-purple-500`, `bg-white` — use `bg-surface` / `bg-primary-cobalt` / `text-primary-cobalt-fg` / `bg-synthesis-purple-light`, etc., matching `SubjectListPage` & `CurriculumStudioPage`).
   - Accent restraint (§11): at most one semantic accent per card/panel; no `status-green*` on lifecycle badges (`status-green*` is reserved for Ticket 15 Support Board); no decorative AI sparkles/gradients/neon glows.
2. **Strict 4-State AI-Draft Visual Grammar Precedence (`07-ui-rules.md` §6 & ADR-10 §2.3):**
   1. `status === "approved"` → Solid `border-border bg-surface`, settled appearance, **zero** dashed border, **zero** AI tag. Screen-reader text announces approved status.
   2. `status === "rejected" || status === "archived"` → Solid `border-border bg-surface-secondary/40`, muted neutral badge (`Rejeté` / `Archivé`) + reason/note, **never** presented as an active AI proposal.
   3. `creationMode === "manual"` & `status ∈ {"draft", "in_review"}` → Solid `border-border bg-surface` from birth, **zero** AI tag. If `parentVersionId !== null`, displays explicit lineage banner: *« Copie manuelle créée depuis v{K}. La provenance IA d'origine reste consultable sur la version source. »* with direct link to `?versionId=${parentVersionId}`.
   4. `creationMode === "ai_assisted"` & `status ∈ {"draft", "in_review"}` → Dashed Nebula Purple wrapper `border border-dashed border-synthesis-purple-border bg-synthesis-purple-light/40` + mono tag:
      - `hasFormateurEdits === false` → **`[Proposition IA — À valider]`**
      - `hasFormateurEdits === true` → **`[Proposition IA — Modifiée]`**
3. **Neutral Lifecycle Badges (matching `08-ui-registry.md`):**
   - `approved` (current): `border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt` (« Approuvé (actif) »)
   - `approved` (`supersededById !== null`): `border-border bg-surface-secondary text-text-muted` (« Approuvé (remplacé) »)
   - `in_review`: `border-status-yellow-border bg-status-yellow-light text-status-yellow-fg` (« En révision »)
   - `draft`: `border-border bg-surface-secondary text-text-secondary` (« Brouillon »)
   - `rejected`: `border-status-red-border bg-status-red-light text-status-red-fg` (« Rejeté »)
   - `archived`: `border-border bg-surface-secondary text-text-muted` (« Archivé »)
4. **Objective Classification & Document Category Badges:**
   - `official_requirement` → `border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt font-mono` (« Exigence officielle »)
   - `officially_derived` → `border-border bg-surface-secondary text-text-primary font-mono` (« Dérivé du PDM »)
   - `instructor_defined` → `border-status-yellow-border bg-status-yellow-light text-status-yellow-fg font-mono` (« Défini par le formateur »)
   - Curriculum Anchor Badges (`[PDM: ...]`, competency codes, evaluation criteria codes) follow `07-ui-rules.md` §5 (`font-mono text-xs`).
5. **Accessibility & Responsiveness (ADR-10 §2.10):**
   - All modals (`CreateSessionTemplateDialog`, `EditSessionTemplateDialog`, `GeneratePlanDialog`, `ApprovePlanDialog`, `RejectPlanDialog`, `ArchivePlanDialog`, `PlanVersionCompareDialog`) carry `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, Escape-key dismiss, and explicit cancel/close buttons with visible `focus:ring-2 focus:ring-primary-cobalt`.
   - Disabled TP / Assessment tabs in `SessionPlanStudioPage` use `aria-disabled="true"` + `disabled` on `<button type="button">` (non-interactive, non-navigable, clear French explanation of Tickets 10–11).
   - AI-draft vs. manual vs. approved states always include explicit visible + screen-reader text (never relying on border style or color alone).
   - Error banners use `role="alert"`; async progress/polling banners use `role="status"` / `aria-live="polite"`.
   - Two-column Studio (`grid-cols-1 gap-6 xl:grid-cols-12` — main `xl:col-span-8`, review rail `xl:col-span-4`) and side-by-side comparison (`grid-cols-1 gap-4 lg:grid-cols-2`) stack cleanly on narrow viewports.
6. **UI Registry Imprint (`/imprint`):** Update `context/08-ui-registry.md` strictly **after** Slice 5B implementation & verification, documenting every newly created component, file path, and exact token classes.

---

## 7. Deterministic Offline Test Matrix (ADR-10 §3.2 Layer 4)

All tests run offline via Vitest + React Testing Library + `jsdom` (`npm run test -w @ipa/web`) with `fetch` mocked strictly against `@ipa/contracts`-conforming JSON fixtures — zero live backend, zero DB, zero GPU.

### 7.1 Slice 5A Test Suites

1. **`apps/web/test/plan-helpers.unit.test.ts` (Pure Unit Tests):**
   - `resolvePlanVisualState`: verifies exact 4-state precedence across all combinations of `(status, creationMode, hasFormateurEdits, parentVersionId)` — including proving `approved` and `rejected`/`archived` never show dashed purple AI styling even when `creationMode === "ai_assisted"`.
   - `partitionPlanVersions`: verifies pinning of current `approved` first, open `in_review`/`draft` ordered `versionNumber DESC`, historical (`superseded` approved, `rejected`, `archived`) ordered `versionNumber DESC`, and `>= 5` open-candidate housekeeping flag.
   - `resolveSelectedVersionId`: verifies exact `?versionId=` matching, ignoring invalid/unknown/inaccessible `versionId`, and fallback priority (`approved` → latest open → latest version → `null`).
   - `groupRequiredWarningAcknowledgements`: verifies dynamic extraction strictly from Layer B `warnings[]` + `postEditDrift[]` where `requiresInstructorReview === true`, grouping multi-section/multi-objective findings per code, and proving Layer A-only codes (`NO_MODEL_CITATIONS_PROVIDED`) are never included.
   - `computeClientPlanComparison`: verifies added/removed/modified/unchanged diffing across all canonical `PedagogicalPlanContent v1.0` sections (framing, prerequisites, objectives + classification changes, competencies, methods, timed activities + duration deltas, resources, safety, assessment).
2. **`apps/web/test/session-planner.test.tsx` (RTL Suite):**
   - Loads subjects, curriculum versions, and `GET /api/curriculum/versions/:versionId/hierarchy`, separating official `seances` baseline references from persisted `session_templates` grouped by sequence.
   - Creates a new session template on demand (`POST /api/session-templates`) both standalone under a sequence and pre-linked from an official `sourceSeanceId`; validates restricted ASCII `code` client-side and renders actionable French alerts on `409 CONFLICT` (duplicate code) and `409 CURRICULUM_NOT_APPROVED`.
   - Edits template metadata via shared `EditSessionTemplateDialog` (`PATCH /api/session-templates/:sessionId`, sending editable subset only — zero pinning fields); disables create/edit actions when viewing a read-only `superseded` curriculum version.
   - Renders `TemplateReReviewBanner` for pending `session_template` flags and acknowledges via `POST /api/curriculum/re-review-flags/:flagId/resolve` with mandatory `resolutionNote`.
   - Loading, empty (no approved curriculum / no templates), and `403 RESOURCE_NOT_ACCESSIBLE` error states.
   - **S5-D1 regressions:** `ReReviewFlagsPanel` separates `session_template` flags from `openStructural` and links to `/formateur/sessions/:sessionId` without altering structural or amendment flag flows; `AiRunsPage` renders French label & session link for `pedagogical_plan_generation` while keeping `source_grounding_check` unchanged.

### 7.2 Slice 5B Test Suites

3. **`apps/web/test/session-plan-studio.test.tsx` (RTL Suite):**
   - **Studio shell, 3-tab strip & URL `?versionId=` sync:** Renders `Plan pédagogique & Cours` active and `Atelier TP` / `Centre d'Évaluation` disabled (`aria-disabled="true"`) with Ticket 10–11 note; verifies clicking versions updates `?versionId=` and browser Back/Forward restores prior selection; verifies invalid/inaccessible `?versionId=` falls back cleanly (`approved` → latest open → latest version).
   - **4-state AI-draft visual grammar & clone lineage:** Verifies `[Proposition IA — À valider]` (`hasFormateurEdits: false`), `[Proposition IA — Modifiée]` (`hasFormateurEdits: true`), solid manual draft (`creationMode: "manual"`, zero AI tag) + clone lineage copy with link to source `vK`, settled solid `approved` (zero dashed border, zero AI tag), and read-only `rejected`/`archived` badges with reason/note.
   - **Layer A vs. Layer B separation:** Verifies `PlanAiProvenanceDrawer` renders only when `aiRunProvenance !== null`, shows bucket statuses, distinct `retrieved_chunk` vs. `structured_baseline` citations, origin/category badges, mandatory disclaimer, and prominent `« Aucune citation explicite fournie par le modèle. »` for `NO_MODEL_CITATIONS_PROVIDED` — while proving `NO_MODEL_CITATIONS_PROVIDED` never appears in `PlanValidationPanel` or `ApprovePlanDialog`. Verifies API `500` provenance integrity error surfaces explicitly (never hidden).
   - **Layer B validation, 3-way duration & `Réévaluer`:** Verifies Tier 1 submission errors vs. Tier 2 blockers (approval CTA hard-disabled with adjacent reason), Tier 3 warnings (`POST_EDIT_CITATION_DRIFT`, `OBJECTIVE_CLASSIFICATION_DOWNGRADED`, etc.), 3-way duration reconciliation, and explicit `POST .../revalidate` sending `expectedRevisionId`.
   - **Tier 3 acknowledgement & `409 CONFLICT` reload:** Verifies unchecked-by-default per-code checkboxes in `ApprovePlanDialog`, zero checkboxes when zero reviewable Layer B warnings exist, exact `POST .../approve` payload `{ expectedRevisionId, acknowledgedWarningCodes, approvalNote }`, and `409 CONFLICT` reloading latest version without silent retry.
   - **Manual authoring, official objective picker & optimistic concurrency:** Verifies opening « Nouveau plan manuel » issues **zero** `POST .../versions` until valid form submission; picking a `baseline:objective:*` objective preserves exact `officialText` and backend key (never synthesized client-side); `PATCH .../versions/:versionId` sends `expectedRevisionId` and preserves unsaved local edits on `409 CONFLICT` with explicit reload CTA; locks all inputs read-only on `in_review`/`approved`/`rejected`/`archived`/`superseded`.
   - **Async AI generation, polling, Kill Switch OFF & `SOURCE_INDEX_NOT_READY`:** Verifies `POST /api/session-templates/:sessionId/generate-plan` sends `Idempotency-Key` + `PlanGenerationInputs` (+ optional `parentVersionId` preserving existing approved version), polls `GET /api/ai/runs/:runId` while active and stops on terminal state, offers **« Relancer »** (`POST /api/ai/runs/:runId/retry`) on `failed`, and proves Kill Switch OFF (`effectiveEnabled: false`) and unindexed status disable **only** AI generation while manual creation, cloning, draft editing, revalidation, and approval stay enabled.
   - **Version ordering, housekeeping hint, pure client-side comparison, reject/archive & history:** Verifies pinned ordering, `>= 5` open-drafts hint, `PlanVersionCompareDialog` loading details on demand and rendering differences without mutating either version, `RejectPlanDialog` (mandatory reason) & `ArchivePlanDialog` working even on `superseded` curriculum versions, `EditSessionTemplateDialog` disabled on `superseded`, and `PlanVersionHistoryPanel` displaying `plan_*` audit events.

---

## 8. Verification & Acceptance Gate Checklists

### Slice 5A Gate (before requesting 5A acceptance & 5B authorization)
- `npm run build` passes (`@ipa/contracts`, `@ipa/web`, `@ipa/api`).
- `npm run lint` passes (0 errors, 0 warnings).
- `npm run test -w @ipa/web` passes (all existing Ticket 03–06 web tests + new `plan-helpers.unit.test.ts` + `session-planner.test.tsx`).
- Two-axis `/code-review` (Standards + Spec) clean with zero blocking issues.
- Zero changes outside `apps/web/` (and zero modifications to `services/api/`, `services/ai-engine/`, `database/migrations/`, `packages/contracts/`).
- Independent atomic commit on `feature/ticket-08-pedagogical-plan-approval`, followed by explicit human acceptance before Slice 5B starts.

### Slice 5B Gate (before requesting 5B / Slice 5 acceptance)
- `npm run build` and `npm run lint` pass cleanly (0 errors, 0 warnings).
- `npm run test -w @ipa/web` passes (all existing Ticket 03–06 suites + 5A suites + `session-plan-studio.test.tsx`).
- Token & accessibility hygiene audit confirms zero raw hex / raw Tailwind palette classes and full WCAG keyboard/dialog/ARIA compliance.
- `context/08-ui-registry.md` updated via `/imprint` with all newly built Slice 5 components.
- Two-axis `/code-review` (Standards + Spec) clean with zero blocking issues.
- Independent atomic commit on `feature/ticket-08-pedagogical-plan-approval`, followed by explicit human acceptance before updating `context/09-progress-tracker.md` and starting Slice 6.
