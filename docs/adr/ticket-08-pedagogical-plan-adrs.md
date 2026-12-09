# Ticket 08 — Architectural Decision Records (ADRs)

**Feature:** Ticket 08 — Generate and approve a pedagogical plan for a séance (`.scratch/pedagogical-ai-copilot/issues/08-pedagogical-plan-approval.md`)  
**Source of Truth:** `.scratch/pedagogical-ai-copilot/spec4.md` (especially §3.1, §3.2, §3.4, §3.5, §4.2, §6.5, §8.2–§8.7, §9.1–§9.8, §10.5, §12.2)  
**Document Purpose:** Deliberate, evidence-based architectural decision log recorded sequentially prior to implementation planning and coding.

---

## Status Index

| ADR | Topic | Status | Date |
| --- | --- | --- | --- |
| **ADR-01** | Séance du référentiel vs `session_templates` | **Accepted** (Option A) | 2026-11-26 |
| **ADR-02** | `session_template_versions` versioning & approval lifecycle | **Accepted** (Alternative 3 — Hybrid) | 2026-11-26 |
| **ADR-03** | Curriculum context assembly & retrieval provenance | **Accepted** (Option B) | 2026-11-26 |
| **ADR-04** | `PedagogicalPlanOutput v1.0` contract | **Accepted** (Option B) | 2026-11-26 |
| **ADR-05** | Workflow orchestration (Python AI Engine & Node worker) | **Accepted** (Option A) | 2026-11-26 |
| **ADR-06** | Deterministic domain validation, evidence sufficiency & objective classification | **Accepted** (Decisions 1–6 Closed) | 2026-11-27 |
| **ADR-07** | Approval, authorization & concurrency | **Accepted** (Decisions 1–4 Closed) | 2026-11-27 |
| **ADR-08** | Regeneration & preservation semantics | **Accepted** (Decisions 1–3 Closed) | 2026-11-27 |
| **ADR-09** | Provenance & audit trail | **Accepted** (Decisions 1–3 Closed) | 2026-11-27 |
| **ADR-10** | API, UI & test strategy | **Accepted** (Decisions 1–12 Closed; C2 Conflict 1 Accepted / Closed — Option B Revised; C2 Conflict 2 Accepted / Closed — Option A1; C2 Conflict 3 **Accepted / Closed** — Option A & Restore Option A; Implementation & 7 PG17 Empirical Gates Pending) | 2026-11-27 (D4–D12: 2026-12-02; C2 Conflicts 1–3: 2026-12-04) |

---

# ADR-01 — Séance du référentiel vs `session_templates`

- **Status:** **Accepted**
- **Decision Date:** 2026-11-26
- **Adopted Direction:** **Option A — Independent, Curriculum-Version-Pinned `session_templates`, with optional `source_seance_id`, and `session_template_versions` underneath.**

## 1. Context & Verified Repository Baseline

### Existing implementation (verified in current repository)

- `database/migrations/0002_curriculum.sql:49-82` and `services/api/src/db/schema.ts:212-268`: the official curriculum extraction hierarchy is `curriculum_versions` → `modules` → `sequences` → `seances`, with `ON DELETE CASCADE` downward. `seances` stores only `(id, sequence_id, title, planned_minutes, sort_order, created_at, updated_at)`.
- `services/api/src/services/curriculum-service.ts:378-515`: during Ticket 04 draft review and corrections, `persistNormalizedProposal` deletes normalized `modules` (cascading to `sequences` and `seances`) and reinserts fresh rows from `proposal_json`. Each new `curriculum_version` also allocates new UUIDs for its `modules`, `sequences`, and `seances`.
- `database/migrations/0009_amendments_version_progression.sql:106-184`: `curriculum_versions` enforces `UNIQUE (id, subject_id)`, at most one `status = 'approved'` row per subject, and `curriculum_versions_immutability` protecting approved and superseded curriculum baselines (allowing only the `approved -> superseded` transition).
- `services/api/src/domain/curriculum-diff.ts:73-90, 172-206`: cross-version structural correlation for séances does not use a persistent UUID; it is derived via `canonicalSeanceKey` (`module:<norm>|sequence:<CODE>|seance:<TITLE>[#<idx>]`).
- `packages/contracts/src/curriculum.ts:108-122`: `sequenceProposalSchema.seances` is an array with no `.min(1)` requirement; an approved curriculum sequence may legitimately contain zero extracted `seances` rows.
- `packages/contracts/src/amendments.ts:38-53`: `affectedSessionRefSchema` reserves an optional `sessionTemplateId?: uuid` field (`line 51`).
- `services/api/src/ports/downstream-rereview-marker.ts:28-39`: `DownstreamReReviewMarker` runs inside `approveCurriculumVersion`'s transaction and explicitly anticipates `session_templates` as a Ticket 08 downstream marker target.
- `database/migrations/0009_amendments_version_progression.sql:531-601`: `curriculum_re_review_flags` currently constrains `target_type IN ('module', 'sequence', 'seance', 'amendment')` and binds `(target_id, subject_id)` via `re_review_flags_amendment_same_subject_fk` strictly to `instructor_amendments (id, subject_id)`.

### Explicit specification requirements

- `spec4.md` §3.5 (lines 259–283): structural separation between the Official Curriculum Layer and Formateur planning/enrichment activities; official curriculum records must not be modified or silently altered by planning or enrichment.
- `spec4.md` §4.2 (lines 301–323), §8.2–§8.6 (lines 790–798, 832–853, 867–877, 891, 908–914), and §12.2 (lines 1360–1365): defines `session_templates` (`SEQUENCE ||--o{ SESSION_TEMPLATE`) and `session_template_versions` (`UNIQUE (session_template_id, version_number)`), with future `artifacts.session_template_id` (Tickets 09–12) and `session_deliveries.session_template_version_id` (Ticket 13).
- Ticket 08 (`.scratch/pedagogical-ai-copilot/issues/08-pedagogical-plan-approval.md`): no plan can be generated from an unapproved curriculum version; cohort delivery (`Ticket 13`), learner chatbot (`Ticket 17`), and downstream artefacts (`Tickets 09–11`) are out of scope.

---

## 2. Accepted Decision & Mandatory Boundaries

### 2.1 Three-entity separation

Preserve three distinct domain concepts:

1. **`seances`** — official curriculum extraction records belonging to a specific `curriculum_version` (`modules → sequences → seances`).
   - Draft curriculum extraction records may be rebuilt or replaced during Ticket 04 correction workflows (`persistNormalizedProposal`).
   - Approved curriculum versions are protected according to existing Ticket 04/05 lifecycle rules (`curriculum_versions_immutability`).
   - `seances.id` is **not** a stable cross-version identity, and planning identities must never depend on the persistence of draft extraction UUIDs.
   - The official curriculum extraction layer must never be modified merely to accommodate pedagogical planning.
2. **`session_templates`** — independent planning identities created on demand by an authorized Formateur under an **approved** curriculum version and one of its sequences.
3. **`session_template_versions`** — versioned pedagogical plans belonging to one `session_template`.

### 2.2 Ownership, provenance & relational integrity

Each `session_template` is pinned immutably at creation to:

- `subject_id`
- `curriculum_version_id` (must currently be `status = 'approved'` at creation)
- `sequence_id`
- Optional `source_seance_id` (nullable reference to an extracted official `seances` row)

**Database integrity requirement (subject to final schema design review):**  
Ordinary independent single-column foreign keys are **not** sufficient. The database schema must guarantee hierarchical consistency so `subject_id`, `curriculum_version_id`, `sequence_id`, and optional `source_seance_id` all belong to the exact same subject, approved curriculum version, and sequence hierarchy. The exact enforcement mechanism (composite foreign keys, supporting unique constraints, and/or narrowly justified database triggers) will be finalized after inspecting the existing schema during the schema design review.

### 2.3 Optional `source_seance_id` & duration distinctions

- `source_seance_id` is **optional**. A Formateur can create a `session_template` under an approved `sequence` even when the official curriculum extracted zero `seances` rows.
- When a `session_template` is initialized from an official `seance`, the official reference (`source_seance_id`) and official baseline remain preserved separately from any Formateur planning adaptation; official `seances` rows are never overwritten with planning data.
- Maintain explicit distinction between four separate duration concepts:
  1. **Official planned duration** (extracted official duration on `seances` / `sequences` / `modules`).
  2. **Planning duration** (the séance duration configured on the `session_template` / plan).
  3. **Activity timing** (the individual timed activities inside a `session_template_version` plan).
  4. **Any future subdivision of a séance** (out of scope here; see §4.2).
- This ADR does **not** decide whether transitions or breaks count toward official séance duration (deferred to deterministic validation rules in ADR-04 / ADR-06 unless explicitly defined in `spec4.md`).

### 2.4 On-demand creation lifecycle

- Adopt **explicit, on-demand materialization** by the Formateur.
- Approving a curriculum version (Ticket 04/05) must **not** automatically materialize `session_templates` for all extracted séances; curriculum approval remains decoupled from pedagogical template creation.
- The future Séance Planner may offer explicit Formateur actions to:
  - Initialize a `session_template` from an extracted official `seance`, or
  - Create a new `session_template` directly under an approved `sequence` when no extracted `seance` exists.

### 2.5 Curriculum version supersession lifecycle

A `session_template` must **never** be silently repinned to another curriculum version.

When an approved curriculum version becomes `superseded`:

- **Historical readability preserved:** Existing `session_templates` and their approved `session_template_versions` remain readable and intact with their exact original `curriculum_version_id` provenance (supporting historical auditability and future Ticket 13 deliveries).
- **New generation blocked:** New AI plan generation against a `session_template` whose pinned `curriculum_version_id` is no longer `approved` must be rejected (`CURRICULUM_NOT_APPROVED`). Historical readability and new-generation eligibility are strictly separate concerns.
- **Downstream re-review flagging:** Affected templates are surfaced via the Ticket 05 `DownstreamReReviewMarker` mechanism (`scope_policy = 'future_sessions_only'`), subject to the schema guardrails in §3.

### 2.6 Versioning baseline (detailed policy deferred to ADR-02)

- `session_template_versions` belongs to one `session_template`.
- Pedagogical plans are versioned, approved versions are immutable, and regeneration must never overwrite an approved version.
- Detailed draft editing, revision tracking, multi-draft rules, and version-number allocation belong to **ADR-02**.

---

## 3. Ticket 05 Integration — Preferred Additive Direction (Pending Schema Review)

- **Existing constraint (`0009_amendments_version_progression.sql:538-600`):** `curriculum_re_review_flags.target_id` is bound by `re_review_flags_amendment_same_subject_fk` strictly to `instructor_amendments (id, subject_id)`. This constraint must **not** be casually generalized or weakened.
- **Preferred additive direction (NOT yet implemented or finalized):** Add a dedicated nullable `session_template_id` column with a same-subject composite foreign key `(session_template_id, subject_id) REFERENCES session_templates (id, subject_id)`, alongside targeted updates to `target_type`, `re_review_flags_target_id_shape`, and `re_review_flags_resolution_separation_check`.
- **Mandatory pre-migration verification checklist:** Before finalizing migration SQL, inspect every existing foreign key, CHECK constraint, target-shape constraint, resolution-separation constraint, insert/update path, re-review marker implementation, and Ticket 05 test to guarantee zero regression in existing `module`, `sequence`, `seance`, and `amendment` re-review behavior.

---

## 4. Explicitly Deferred & Unresolved Questions (NOT Approved Requirements)

The following items are **intentionally unresolved** in ADR-01 and must **not** be treated as approved requirements or implemented speculatively in Ticket 08:

1. **Multiple `session_templates` referencing one official `source_seance_id`:**
   - ADR-01 does **not** add a `UNIQUE` constraint or partial unique index on `source_seance_id` at this stage.
   - However, this must **not** be interpreted as an approved domain model for unlimited alternative templates per official séance; the exact domain meaning of multiple templates pointing to the same `source_seance_id` remains **unresolved**.
2. **Séance splitting, alternative approaches, and remedial/supplementary templates:**
   - Splitting one official séance into multiple planned séances, creating alternative pedagogical approaches for the same séance, and creating remedial/supplementary planning templates are **three distinct domain operations**.
   - ADR-01 does **not** authorize implementing any of these operations, nor any speculative tables, flags, duration-accounting rules, or abstractions for them.
3. **Cross-version template reuse / cloning:**
   - Automatic cross-version reuse or silent repinning is forbidden.
   - Explicit Formateur-initiated cloning or migration of a `session_template` (or its approved plan) into a newer approved curriculum version may be evaluated in a future ADR and is **not** in scope now.

---

## 5. Alternatives Considered & Rejected

- **Option B — Attach `session_template_versions` directly to `seances` (rejected):** Fails when an approved official sequence has `0` extracted `seances` rows (`curriculum.ts:108-122`), conflates the Official Curriculum Layer with mutable planning metadata (`spec4.md` §3.5), and conflicts with `spec4.md` §8.3/§8.4/§8.6/§12.2 and Tickets 09–13.
- **Option C — Subject-scoped cross-version `session_templates` (rejected):** Diverges from `spec4.md` §8.3/§8.4 (`SEQUENCE ||--o{ SESSION_TEMPLATE`), mixes multiple curriculum versions under one `session_template_id` (weakening single-curriculum-version parent binding for Tickets 09–12 `artifacts`), and introduces premature cross-version remapping complexity.

---

# ADR-02 — `session_template_versions` Versioning & Approval Lifecycle

- **Status:** **Accepted**
- **Decision Date:** 2026-11-26
- **Adopted Direction:** **Alternative 3 — Hybrid Versioning Model (in-place draft editing with `revision_id` optimistic concurrency + new `session_template_versions` row for every successful AI generation/regeneration and every post-approval revision).**

## 1. Context & Pre-Acceptance Repository Verification

### Existing implementation (verified in current repository)

- **Ticket 04 revision & validation binding (`curriculum_versions`):** `database/migrations/0006_curriculum_revision_integrity.sql:5-21` and `services/api/src/services/curriculum-service.ts:1019-1190, 1522-1543` rotate a UUID `revision_id` on every draft edit, bind deterministic validation to `validated_revision_id`, and require `status = 'draft' AND revision_id = expected AND validated_revision_id = revision_id` inside a locked transaction before approval.
- **Ticket 05 superseding & deferred trigger pattern (`instructor_amendments`):** `database/migrations/0009_amendments_version_progression.sql:264-407` and `services/api/src/services/amendment-service.ts:631-713` keep superseded approved rows at `approved` with one-time `superseded_by_id` linking, a partial unique index for a single active approved row (`WHERE lifecycle_status = 'approved' AND superseded_by_id IS NULL`), and a `DEFERRABLE INITIALLY DEFERRED` constraint trigger verifying the superseding target at commit.
- **Ticket 06 AI run ledger, outputs, and citations:** `database/migrations/0011_ai_run_infrastructure.sql:45-296` enforces immutable `ai_runs` terminal states (`succeeded`, `needs_review`; `failed` transitions only to `queued` with `retry_epoch + 1`), `BEFORE UPDATE` immutability triggers on `ai_run_checkpoints` (`line 155`) and `ai_run_events` (`line 185`), epoch-scoped uniqueness `UNIQUE (run_id, retry_epoch, output_key)` on `ai_run_outputs` (`line 231`), and deduped verified citations in `ai_run_sources` (`lines 193-216`, extended in `0012`). *Verification note:* neither `ai_run_outputs` nor `ai_run_sources` currently carries a `BEFORE UPDATE`/`BEFORE DELETE` DB trigger; they are written once per `(run_id, retry_epoch)` via `ON CONFLICT DO NOTHING` in the worker (`services/api/src/services/ai-worker-service.ts:796-813`). Also, `ai_runs` does not yet have a `session_template_id` column.
- **Append-only audit log (`audit_events`):** `database/migrations/0001_identity_subjects.sql:41-62` and `services/api/src/services/audit-service.ts:1-23` define `audit_events (id, actor_id, action, target_type, target_id, occurred_at, metadata jsonb)` with DB-level `audit_events_append_only` trigger blocking every `UPDATE` and `DELETE`.
- **UI Draft Visual Grammar:** `context/07-ui-rules.md:120-147` requires server-backed distinction between unedited AI drafts (`[Proposition IA — À valider]`), Formateur-edited AI drafts (`[Proposition IA — Modifiée]`), settled approved plans (solid border), and manually authored plans (solid border from birth).

### Explicit specification requirements

- `spec4.md` §4.8 (lines 436–440): generated content begins as `draft`; review states include `in_review`, `approved`, `rejected`, and `archived`; only authorized Formateurs can approve; edits to finalized content create a new draft/version.
- `spec4.md` §6.5 (line 629) & §13.5 (line 1504): record human edits, approvals, rejections, and regeneration links; log approvals, rejections, overrides, and material edits.
- `spec4.md` §8.5 (line 891): `UNIQUE (session_template_id, version_number)` on `session_template_versions`.
- `spec4.md` §9.5 (line 1082) & Ticket 08 AC2: malformed output triggers at most one bounded repair attempt, then a recoverable error preserving the existing draft.
- `spec4.md` §14.3 & §16.1 #18: AI can be disabled without breaking core non-AI workflows (manual plan authoring, editing, and approval remain operational when the AI kill switch is OFF).
- Ticket 08 AC4–AC6: visibly AI-assisted and unapproved until Formateur approval; regeneration never loses unrelated approved content; no generation from an unapproved curriculum version.

### Mechanical-Copy Traps Verified & Explicitly Avoided (Ticket 05 vs Ticket 08)

Inspecting `0009_amendments_version_progression.sql` and `0010_ticket_05_invariant_hardening.sql` revealed four Ticket 05 rules that **must not** be copied mechanically to `session_template_versions`:

1. **Do not copy `instructor_amendments_one_open_per_group_idx` (`0009:270-272`):** Ticket 08 permits multiple coexisting unapproved drafts under one `session_template`.
2. **Do not copy `v_super_version <= OLD.version_number` (`0009:369`):** Because multiple drafts (e.g., `v1` and `v2`) may coexist, a Formateur may approve `v2` first and later approve `v1`. Superseding order is approval-time temporal, not monotonic `version_number`; DB checks must enforce `superseded_by_id <> id`, same `session_template_id`, one-time assignment, and commit-time verification that the target is currently `approved` with `superseded_by_id IS NULL` (preventing cycles).
3. **Do not copy Ticket 05's mandatory `draft -> in_review` gate (`0009:313`):** Ticket 08 permits direct `draft -> approved` for the single-Formateur pilot alongside `draft -> in_review -> approved | rejected`.
4. **Do not copy Ticket 05's allowance of creation against `draft` curriculum versions (`0009:293`):** `session_template_versions` creation, editing, `in_review` submission, AI generation, and approval all require the template's pinned `curriculum_version` to be `status = 'approved'`.

---

## 2. Accepted Decision & Mandatory Semantics

### 2.1 Hybrid versioning model

Adopt **in-place editing of an existing `draft` with optimistic concurrency, combined with a new `session_template_versions` row for every successful AI generation/regeneration and every post-approval revision**:

- `version_number` (`1, 2, 3, …`, `UNIQUE (session_template_id, version_number)`) identifies a **logical plan version** (an AI-generated candidate or a manual/cloned revision).
- `revision_id` (UUID) identifies the **current editable revision** of a `draft`.
- Formateur edits to a `draft` update that `draft` row in place and **do not** create a new logical `version_number`.
- Every successful AI generation or regeneration **inserts a new `session_template_versions` row (`vN+1`)** only after schema validation, server-side citation verification, and deterministic validation succeed (with idempotency scoped to `(ai_run_id, ai_run_retry_epoch)` so worker replays never insert duplicate plan versions).
- A **failed AI run** must never mutate, replace, or delete any existing `draft` or `approved` version.
- Every AI-generated plan candidate retains its exact immutable `ai_run_id` provenance (`creation_mode = 'ai_assisted'`). Manual plans (`creation_mode = 'manual'`, `ai_run_id = NULL`) remain fully supported when the AI kill switch is OFF (`spec4.md` §16.1 #18).
- **Approved plan content is permanently immutable** (content updates and `DELETE` forbidden at the DB layer).
- Approving a newer plan version atomically links the prior current approved plan via `superseded_by_id`, **without changing the older version's `approved` status**, preserving exact historical references for future Tickets 09–13 (`artifacts`, `session_deliveries`).
- Each `session_template` has **at most one current approved plan** (DB partial unique index `WHERE status = 'approved' AND superseded_by_id IS NULL`).
- `rejected` and `archived` versions remain **permanently immutable, read-only historical records** and can never return to `draft` (or `in_review`/`approved`).

### 2.2 Five review states & allowed transitions

Include all five states from `spec4.md` §4.8: `draft`, `in_review`, `approved`, `rejected`, `archived`.

- **Supported approval & review paths (no new roles or multi-level organizational workflows introduced):**
  - `draft -> draft` (in-place Formateur edit; rotates `revision_id`; requires pinned `curriculum_version.status = 'approved'`)
  - `draft -> approved` (single-Formateur direct approval; requires pinned `curriculum_version.status = 'approved'` and exact revision/validation match)
  - `draft -> in_review` (optional pre-approval freeze; freezes content; requires pinned `curriculum_version.status = 'approved'`)
  - `draft -> rejected` and `draft -> archived` (retire an unapproved draft without mutating content; permitted even after curriculum supersession)
  - `in_review -> approved` (requires pinned `curriculum_version.status = 'approved'` and exact revision/validation match)
  - `in_review -> rejected` and `in_review -> archived` (retire an unapproved review candidate without mutating content; permitted even after curriculum supersession)
  - `approved -> approved` **only** for one-time `superseded_by_id` linking inside the atomic approval transaction of another version of the same template.
  - `rejected` and `archived` are **terminal immutable states**; a new attempt must create a new `session_template_versions` row (`vN+1`).
- *Authorization check:* All transitions remain strictly Formateur-only and subject-scoped (`subjects.created_by = session.userId`), consistent with existing Tickets 03–07 authorization rules.

### 2.3 Multiple coexisting drafts & server-side single-active-run guarantee

- **Multiple unapproved drafts may coexist** under one `session_template`.
- Regeneration never overwrites an existing draft and never silently discards Formateur edits; on success it inserts `vN+1` as a new `draft` with `parent_version_id` referencing the version regenerated from, allowing the Formateur to compare, approve, reject, or archive drafts explicitly.
- **At most one active AI plan-generation run per `session_template` at a time:**
  - Must be enforced **server-side and transactionally** (never solely via UI button disabling).
  - *Preferred DB enforcement direction (pending schema review in ADR-05/schema pass):* add a nullable `session_template_id uuid REFERENCES session_templates(id)` column on `ai_runs` plus a partial unique index `WHERE workflow = 'pedagogical_plan_generation' AND status IN ('queued', 'running') AND session_template_id IS NOT NULL`, combined with transactional locking of `session_templates` on run creation and manual retry of failed runs.

### 2.4 Behavior when the pinned curriculum version becomes `superseded`

Once `session_templates.curriculum_version_id` transitions to `superseded`:

- **Blocked (`CURRICULUM_NOT_APPROVED`, enforced in services and DB triggers):**
  - Creating new plan versions (`manual` or `ai_assisted`).
  - Starting or retrying AI plan generation/regeneration.
  - Editing the content of existing `draft` versions.
  - Moving existing `draft` versions into `in_review`.
  - Approving existing `draft` or `in_review` versions.
- **Allowed:**
  - Reading all historical plans and approved historical versions.
  - Rejecting or archiving existing `draft` / `in_review` versions **without modifying their content**.
  - Reading original AI provenance (`ai_runs`, `ai_run_outputs`, `ai_run_sources`) and `audit_events` history.
- Historical records are never deleted, templates are never silently repinned, and approved historical versions remain intact for traceability and future references to past deliveries.

### 2.5 Reconstructable draft-edit audit trail (`audit_events`)

- Draft content edits persist append-only records into the existing DB-enforced `audit_events` table (`0001_identity_subjects.sql:41-62`, `audit-service.ts`).
- A draft-edit audit event **must not** store merely a generic list of touched field names; its `metadata` must capture sufficient data to reconstruct the exact edit history:
  - `actor_id` (column) and DB-generated `occurred_at` (column)
  - `target_type = 'session_template_version'`, `target_id = version.id`
  - `subjectId`, `sessionTemplateId`, `versionNumber`
  - `previousRevisionId` and `newRevisionId`
  - `changedFields` **plus** per-field `before` and `after` values (or an equivalent reconstructable JSON Patch with prior values)

### 2.6 Strict separation: raw AI output vs verified citations vs Formateur-edited plan

Preserve three distinct persisted representations:

1. **Original validated AI output** in `ai_run_outputs` (per `(run_id, retry_epoch)`).
2. **Verified retrieval/source provenance** in `ai_run_sources` (chunk membership, `origin`, `document_category`, `document_version_id`, `amendment_id`, `chunk_content_sha256`).
3. **Current Formateur-editable plan** in `session_template_versions` (with `has_formateur_edits` flag driving `[Proposition IA — À valider]` → `[Proposition IA — Modifiée]` while unapproved).

**Explicit non-claim:** Preserving the original AI output and original `ai_run_sources` IDs does **not** automatically prove that Formateur-edited text remains semantically supported by those original sources. Post-edit citation drift and evidence staleness rules are defined in **ADR-06 Decision 5** (with provenance/audit projection details in **ADR-09**).

### 2.7 Optimistic concurrency & validation binding

- Keep `version_number` and `revision_id` strictly separate.
- Every successful content edit to a `draft` must rotate `revision_id`, recompute deterministic validation synchronously in the same transaction, and bind `validated_revision_id = newRevisionId`.
- Every `PATCH` (edit) and `POST /approve` request must supply `expectedRevisionId`.
- Approval must atomically verify `validated_revision_id = revision_id = expectedRevisionId` (in addition to `curriculum_versions.status = 'approved'` and zero blocking deterministic validation errors).
- Any stale edit or approval request must fail cleanly with `409 CONFLICT` rather than silently overwriting or approving unreviewed changes.

---

## 3. Alternatives Considered & Rejected

- **Alternative 1 — Single mutable draft overwritten in place on regeneration (rejected):** Overwriting an existing draft clobbers unapproved Formateur edits, breaks 1:1 `ai_run_id` provenance per candidate, and introduces write contention between background worker completion and interactive UI editing.
- **Alternative 2 — Pure immutable row-per-edit versioning (rejected):** Causes `version_number` inflation (`v1..v15` for a single 15-minute review pass), adds noise to plan history comparison, and diverges from established Ticket 04 (`curriculum_versions`) and Ticket 05 (`instructor_amendments`) draft-editing ergonomics.

---

## 4. Explicitly Deferred Items (Not Decided in ADR-02)

- Exact audit event action-name additions to `context/01-project-overview.md` and `context/03-code-standards.md` (finalized in **ADR-09**).
- Exact deterministic validation rules and citation-drift handling when a Formateur edits an AI-assisted draft (finalized in **ADR-06** and **ADR-09**).
- Whether `ai_run_outputs` and `ai_run_sources` should gain explicit `BEFORE UPDATE`/`BEFORE DELETE` DB immutability triggers in migration `0013` (evaluated in **ADR-09** / schema review).
- Exact lock-ordering implementation details between `approveCurriculumVersion` and plan approval/worker completion (verified in **ADR-05** & **ADR-07**).

---

# ADR-03 — Curriculum Context Assembly & Grounded Retrieval Scope

- **Status:** **Accepted**
- **Decision Date:** 2026-11-26
- **Adopted Direction:** **Option B — Role-Partitioned Grounded Retrieval + Structured Approved Curriculum Baseline + Session-Scoped Instructor Enrichment (assembled live in the Node worker with complete immutable per-epoch content snapshot and live authorization revalidation at enqueue, claim, and final commit).**

## 1. Context & Pre-Acceptance Repository Verification

### Existing implementation (verified in current repository)

- **Formateur pre-retrieval authorization (`formateur-retrieval-repository.ts:66-291`):** `queryFormateurRetrievalCandidates` enforces live relational joins on `curriculum_versions (status = 'approved')`, `curriculum_version_sources`, `instructor_amendments (lifecycle_status = 'approved' AND superseded_by_id IS NULL)`, `amendment_version_compatibilities (revoked_at IS NULL)`, `sc.is_active = true`, and exact 5-tuple `EmbeddingIdentity` (`IS NOT DISTINCT FROM` on `embedding_model_digest`). `metadata_json` is never consulted for authorization.
- **Current single-pass union & unscoped enrichment (`formateur-retrieval-repository.ts:98-105, 210-257`):** Currently, one `queryFormateurGroundedSources` call unions official chunks and all subject-wide approved compatible enrichment into a single global `topK` ranking (`retrieval-ranking.ts:110-151`), without filtering `enrichmentBranch` by `instructor_amendments.affected_sessions`.
- **Canonical scope-matching helpers already exist (`amendment-rules.ts:270-277`, `retrieval-ranking.ts:157-180`):** `canonicalAffectedSessionKey` and `matchesUnlockedSessionKeys` already resolve `affected_sessions` against canonical module/sequence/séance keys and optional `sessionTemplateId`.
- **Embedding mismatch & unindexed behavior (`formateur-retrieval-service.ts:118-156`):** Throws `409 EMBEDDING_MODEL_MISMATCH` and marks manifest `reembed_required` on 5-tuple drift; when `activeGeneration === 0`, currently returns `status: "source_not_found"` with warning `SOURCE_INDEX_NOT_READY` and `chunks: []`.
- **Generational chunk purge (`source-indexing-service.ts:376-384`):** `executeSourceIndexRebuild` atomically activates a new generation and purges prior generation rows from `source_chunks`. Therefore, `chunkId` + `contentSha256` references alone cannot reconstruct original retrieved chunk text after a subsequent index rebuild.
- **Worker checkpoint & citation verification baseline (`ai-worker-service.ts:1097-1371`, `0011_ai_run_infrastructure.sql:133-157`, `citation-verifier.ts:348-533`):** `ai_run_checkpoints` enforces `UNIQUE (run_id, retry_epoch, checkpoint_key)` and a DB `BEFORE UPDATE` immutability trigger (`ai_run_checkpoints_no_update`). Currently, `ai-worker-service.ts` only runs `verifyModelCitations` (`identity_and_scope_only`) for `source_grounding_check`; Ticket 08 will be the first worker workflow to execute Ticket 07's `verifyRetrievedChunkCitations` and persist full chunk-provenance columns (`origin`, `documentCategory`, `amendmentId`, `location`, `chunkContentSha256`, `verificationScope = 'retrieved_chunk_membership'`) into `ai_run_sources`.
- **Learner retrieval path isolation (`learner-retrieval-repository.ts` / `learner-retrieval-service.ts`):** Physically separate from Formateur retrieval and completely untouched by Ticket 08.

### Explicit specification requirements

- `spec4.md` §3.1 (lines 219–226), §3.5 (lines 259–283), §4.2 (line 322), and Ticket 08 AC1/AC4/AC6: non-interchangeable roles for `Programme d'études` (`pdm`), `Guide Pédagogique` (`guide_pedagogique`), `Guide d'Évaluation` (`guide_evaluation`), and distinct approved compatible `instructor_defined` enrichment (`document_category = NULL`).
- `spec4.md` §3.3 (lines 238–247) & §10.5 (lines 1233–1250): filter authorization before retrieval/generation; never invent official requirements; treat retrieved text as untrusted data; surface `source_not_found` and missing-source warnings explicitly; re-embed on embedding model/dimension drift.
- `spec4.md` §12.3 & `03-code-standards.md` §5–§6: no model or embedding calls inside HTTP request/response cycles; Python AI Engine stays strictly credential-free.

---

## 2. Accepted Architecture (Option B)

### 2.1 Node-assembled Authorized Formateur Plan Context Package

Build the complete **Authorized Formateur Plan Context Package** inside the Node worker (never inside the HTTP `POST` handler and never via DB access from Python):

1. **Structured Approved Curriculum Baseline (loaded live from PostgreSQL):**
   - Verified `subject` (`code`, `name`, `targetAudience`, `moduleNumber`) and verified `curriculum_version` (`id`, `versionNumber`, `status = 'approved'`, `sourceSetHash`).
   - Exact hierarchy: parent `module` (code, title, planned hours, objectives, competency/criteria codes from `proposal_json`), parent `sequence` (code, title, planned hours, objectives, competency codes), optional official `source_seance` (official title, official `planned_minutes`), and target `session_template` (`code`, `title`, `description`, planning `planned_minutes`, `delivery_type`).
   - Authorized curriculum vocabularies for that `curriculum_version_id`: `competencies` (with `code`, `description`, `origin`), `evaluation_criteria` (`code`, `description`), and the exact `curriculum_version_sources` manifest showing which official document categories (`pdm`, `guide_pedagogique`, `guide_evaluation`) exist on this approved curriculum version.
2. **Four Independent Role-Partitioned Retrieval Passes (never merged into one undifferentiated list):**
   - Reuse Ticket 07's `FormateurRetrievalRepository`, hybrid ranking, and exact 5-tuple `EmbeddingIdentity` check (batched into one `POST /embeddings` call for the active query set inside the worker):
     1. **`pdm` (`Programme d'études`, `official_only`, `documentCategories: ['pdm']`):** requirements, competencies, learning objectives, durations.
     2. **`guide_pedagogique` (`official_only`, `documentCategories: ['guide_pedagogique']`):** pedagogical methods, session structure, activities, teaching approaches.
     3. **`guide_evaluation` (`official_only`, `documentCategories: ['guide_evaluation']`):** assessment methods, criteria, evaluation design when relevant.
     4. **`instructor_defined` enrichment (`origin = 'instructor_defined'`, `document_category = NULL`, executed only when `includeEnrichment === true`):** approved, non-superseded, version-compatible `instructor_amendments` **pre-filtered by `affected_sessions`** matching this template's scope (`session_template.id`, `canonical_seance_key`, `canonical_sequence_key`, or parent `canonical_module_key`).
   - Keep role-specific retrieval budgets (`topK` per bucket) and per-bucket evidence statuses (`sufficient` | `source_not_found` | `document_not_provided` | `no_scoped_enrichment` | `excluded_by_request`).
   - Preserve authoritative provenance on every retrieved chunk (`chunkId`, `origin`, `sourceKind`, `visibility`, `documentVersionId`, `documentCategory`, `amendmentId`, `amendmentKind`, `pinnedCurriculumVersionId`, `enrichmentCompatibilityConfirmed`, `pageNumber`, `section`, `location`, `contentSha256`, `embeddingIdentity`).
3. **Reuse across Tickets 09–11:** This role-partitioned Formateur context assembly architecture will be reused by lesson, demo, TP, and formative generation workflows with artefact-specific retrieval queries, without duplicating RAG authorization or provenance logic.

---

## 3. Accepted Decisions on Open Questions

### 3.1 Unindexed Subject — Fail Closed (`409 SOURCE_INDEX_NOT_READY`)

- AI plan generation **fails closed** whenever:
  - No `source_index_manifests` row exists for the subject, or
  - `activeGeneration === 0`, or
  - The manifest is not in a queryable indexed state (`status !== 'indexed'` or missing embedding identity).
- Return a recoverable `409 SOURCE_INDEX_NOT_READY` error guiding the Formateur to run/complete source indexing first.
- **HTTP `POST` enqueue preflight:** Performs fast relational and index-readiness checks only (Formateur ownership, Kill Switch, `curriculum_version.status = 'approved'`, single-active-run guard, and manifest readiness). **Zero embedding or model calls** execute inside the HTTP request.
- **Worker claim recheck:** Re-verifies authorization, `curriculum_version.status = 'approved'`, manifest readiness, and live 5-tuple `EmbeddingIdentity` before running retrieval.
- **Non-AI independence:** Manual Formateur plan authoring, editing, and approval (`creation_mode = 'manual'`) remain fully operational regardless of source index readiness or AI Kill Switch state.

### 3.2 Minimum Official Grounding & Deterministic Sufficiency Boundary

AI generation fails closed whenever adequate official grounding is unavailable, **without** conflating missing retrieved `pdm` chunks with missing official `pdm` information.

Explicitly distinguish three `pdm` states:

- **`PDM_SOURCE_NOT_PROVIDED`:** No `pdm` document version exists in `curriculum_version_sources` for this approved curriculum version.
- **`PDM_RETRIEVAL_NOT_FOUND`:** A `pdm` document version exists in `curriculum_version_sources`, but the `pdm` retrieval bucket returned zero chunks above the relevance threshold.
- **`PDM_STRUCTURED_BASELINE_AVAILABLE`:** The approved `curriculum_version`'s structured baseline (derived from Formateur-approved `proposal_json` + `curriculum_source_links` + normalized `modules`/`sequences`/`competencies`) is complete, provenance-traceable, and sufficient for the target séance.

**Deterministic evidence-sufficiency rule (enforced in Node before invoking the LLM — never delegated to the LLM):**

1. **Structured PDM Baseline Sufficiency predicate (deterministic pure function):** Evaluates `true` (`PDM_STRUCTURED_BASELINE_AVAILABLE`) if and only if ALL of the following hold for the target `session_template` on the approved `curriculum_version`:
   - Parent `module` and parent `sequence` exist in the approved `curriculum_version` with traceable `curriculum_source_links` provenance;
   - At least one approved learning objective is present (on the parent `sequence` or parent `module` in `proposal_json`);
   - At least one approved competency code (`origin = 'official'`) in the `curriculum_version` is mapped to the sequence/module (or resolvable from the approved module's competency set);
   - A positive planning duration (`session_template.planned_minutes > 0`) is defined.
2. **Proceeding vs Failing Closed:**
   - **If `pdm` retrieval is `sufficient`:** Proceed normally. Any missing/empty `guide_pedagogique` or `guide_evaluation` bucket does not abort generation; it emits a `RunWarning` (`requires_instructor_review = true`).
   - **If `pdm` retrieval returns `PDM_RETRIEVAL_NOT_FOUND` (or `PDM_SOURCE_NOT_PROVIDED`), AND `PDM_STRUCTURED_BASELINE_AVAILABLE === true`:**
     - Generation **may proceed** anchored strictly in the approved structured baseline (plus any grounded `guide_pedagogique` / `guide_evaluation` chunks), emitting an explicit `RunWarning` (`requires_instructor_review = true`, forcing final run status to `needs_review` at minimum) stating that official `pdm` retrieval chunks were unavailable and the plan relies on the approved structured baseline.
     - Prompt instructions explicitly forbid inventing any official requirement, competency, objective, duration, or evaluation criterion beyond the provided structured baseline and retrieved chunks.
   - **If `PDM_STRUCTURED_BASELINE_AVAILABLE === false` AND all official retrieval buckets (`pdm`, `guide_pedagogique`, `guide_evaluation`) are empty (`source_not_found` / `document_not_provided`):**
     - **Fail closed** with recoverable error `SOURCE_NOT_FOUND` (zero plan version created; all existing drafts and approved plans preserved). Never generate an ungrounded AI plan.
   - **If `PDM_STRUCTURED_BASELINE_AVAILABLE === false` AND `pdm` retrieval is empty (even if `guide_pedagogique`/`guide_evaluation` returned chunks):**
     - **Fail closed** with recoverable error `SOURCE_NOT_FOUND` because official requirements, competencies, and objectives cannot be grounded in `guide_pedagogique` or `guide_evaluation` alone (`spec4.md` §3.1).

### 3.3 Optional Formateur Planning Inputs

Support optional per-run Formateur planning context on the generation request:

- `targetLearnerLevel` (optional trimmed string, bounded length — e.g., max 200 chars, finalized in ADR-04/ADR-10)
- `localConstraints` (optional trimmed string, bounded length — e.g., max 1,000 chars)
- `planningNotes` (optional trimmed string, bounded length — e.g., max 1,500 chars)

**Mandatory boundaries:**
- Explicitly labeled in the context package and prompt as **Formateur-provided planning context**, never official curriculum evidence.
- May guide pedagogical adaptation (pacing, scaffolding, local constraints) but must **never** override official curriculum requirements, competencies, objectives, or prescribed official durations.
- Validated strictly via Zod at the API edge and Pydantic at the AI Engine edge with explicit length bounds.
- Treated as **untrusted content for prompt-injection defense**: wrapped in data delimiters as planning constraints, never executable instructions capable of altering system policy, documentary role rules, or source authorization.

### 3.4 `includeEnrichment` Toggle

- Support boolean `includeEnrichment` on the generation request, defaulting to `true`.
- **When `false`:**
  - Do **not** execute the enrichment retrieval pass.
  - Do **not** include any `instructor_defined` chunks or amendments in the Python context package.
  - Continue official retrieval passes (`pdm`, `guide_pedagogique`, `guide_evaluation`) and all authorization/provenance checks normally.
  - Record enrichment bucket status as `excluded_by_request`.
- **When `true`:**
  - Pre-resolve in-scope eligible `instructor_amendments` (approved, non-superseded, pinned to `curriculum_version_id` OR active unrevoked compatibility confirmation, AND `affected_sessions` matching target `session_template.id` / `canonical_seance_key` / `canonical_sequence_key` / parent `canonical_module_key`).
  - Pass only those in-scope `amendmentId`s into the enrichment retrieval pass (Formateur-only additive filter on `queryFormateurRetrievalCandidates`).
  - If an in-scope eligible amendment has zero active chunks in `source_chunks` for the active generation, emit `ENRICHMENT_NOT_INDEXED_YET` (`requires_instructor_review = true`) — **never** inject raw unindexed amendment text as synthetic chunks to bypass Ticket 07's chunk-membership citation verifier.

---

## 4. Mandatory Refinements (Snapshot vs Authorization Guarantees)

### 4.1 Refinement A — Complete Immutable Per-Epoch Content Snapshot

Because `executeSourceIndexRebuild` purges previous generation rows from `source_chunks` upon activation, storing only `chunkId` and `contentSha256` in a checkpoint **cannot** reconstruct the original retrieved content after a later index rebuild.

Therefore, Checkpoint #1 (`context_snapshot_assembled`, `checkpoint_order = 1`) persisted in `ai_run_checkpoints` (protected by `UNIQUE (run_id, retry_epoch, checkpoint_key)` and DB trigger `ai_run_checkpoints_no_update`) — or an equivalent proven immutable content-addressed store — **must persist the complete retrieved context snapshot for the epoch**, including:

- Full structured approved curriculum baseline used for the run;
- For every retrieved chunk across all executed buckets: full `content` text, `contentSha256`, `chunkId`, `origin`, `sourceKind`, `visibility`, `documentVersionId`, `documentCategory`, `amendmentId`, `amendmentKind`, `pinnedCurriculumVersionId`, `enrichmentCompatibilityConfirmed`, `pageNumber`, `section`, `location`, and ranking scores;
- Per-bucket evidence statuses (`sufficient` / `source_not_found` / `document_not_provided` / `no_scoped_enrichment` / `excluded_by_request`);
- Exact retrieval identity (`manifestId`, `manifestGeneration`, 5-tuple `embeddingIdentity`);
- Explicit list of all scoped `amendmentId`s included in the snapshot (for final-commit authorization revalidation).
- **C2 Conflict 1 Amendment (Accepted — Closed, 2026-12-04):** To enable independent PostgreSQL-side Stage 5 derivation without trusting caller-supplied amendment/compatibility arrays, Checkpoint #1 (`context_snapshot_assembled`) `state_json` must also record:
  - Run-binding identifiers (`subjectId`, `curriculumVersionId`, `sessionTemplateId`) and boolean `includeEnrichment` (cross-checked against API-written `ai_runs.input_refs_json`);
  - Structured `enrichmentAuthorization`: `{ scopedAmendmentIds: uuid[], compatibilityBindings: Array<{ amendmentId: uuid, compatibilityId: uuid }> }`, where every retrieved enrichment chunk's `amendmentId` in `retrievedChunks` must appear in `scopedAmendmentIds` and every non-pinned amendment must carry its exact active Stage 1 `amendment_version_compatibilities.id`. *(Implementation prerequisite — not yet implemented.)*

### 4.2 Refinement B — Live Enrichment Authorization Revalidation at Final Commit

If an enrichment amendment loses approval, is superseded (`superseded_by_id IS NOT NULL`), or has its compatibility revoked (`amendment_version_compatibilities.revoked_at IS NOT NULL`) after worker claim and before final commit:

- Inside the worker's final fenced commit transaction (before inserting `session_template_versions`), **revalidate live PostgreSQL authorization** for:
  1. The template's pinned `curriculum_versions.status = 'approved'`;
  2. **Every** enrichment amendment included in the run's context snapshot / cited by the output (`ia.lifecycle_status = 'approved' AND ia.superseded_by_id IS NULL` AND either `ia.pinned_curriculum_version_id = cv.id` OR active unrevoked `amendment_version_compatibilities` row for `cv.id`).
- If any used enrichment amendment is no longer authorized (or the curriculum version is no longer approved), **abort plan creation**, mark the run `failed` with a clear recoverable authorization-drift error code (e.g., `STALE_AUTHORIZATION_CONTEXT` / `CURRICULUM_NOT_APPROVED`), log the failure event/audit record, and preserve all existing draft and approved plan versions untouched.
- **C2 Conflict 1 Binding Execution Rule (Accepted — Closed, 2026-12-04):** Stage 5 executes live authorization revalidation and row locking inside `ipa_internal.lock_and_verify_plan_stage5_context(...)` (deriving all domain identifiers and complete amendment/compatibility sets exclusively from fenced `ai_runs` and immutable Checkpoint #1 for `(run_id, retry_epoch)`). Every failure raises a deterministic PostgreSQL exception (`IP501`–`IP507`) forcing immediate Stage 5 transaction `ROLLBACK`; terminal failure recording occurs only in a separate fenced TX 2 after re-verifying active lease ownership.

### 4.3 Refinement C — Strict Separation of Content Snapshot Stability & Authorization Freshness

Explicitly enforce two orthogonal guarantees:

1. **Content snapshot stability (within a `retry_epoch`):** Once Checkpoint #1 is committed, mid-epoch resumes use the exact immutable retrieved content snapshot and `verifyRetrievedChunkCitations` verifies citations against that exact frozen retrieved chunk set — insulating the run from concurrent `source_index_rebuild` chunk-ID rotation. A manual retry (`retry_epoch + 1`) discards the prior epoch's snapshot and performs a fresh live retrieval.
2. **Authorization freshness (at every boundary):** A frozen content snapshot is **never** an authorization grant. Live authorization conditions (Formateur subject ownership, Kill Switch, `curriculum_versions.status = 'approved'`, and live enrichment approval/compatibility/non-revocation) are re-verified at enqueue, at worker claim, and inside the final commit transaction.

---

## 5. Deterministic Failure & Warning Semantics

| Code | Kind | Trigger | Runtime Behavior |
|---|---|---|---|
| `CURRICULUM_NOT_APPROVED` | Blocking error (`409` / run `failed`) | Pinned `curriculum_version.status !== 'approved'` at enqueue, claim, or final commit | Reject enqueue or fail run cleanly; zero plan version created; existing drafts/approved plans preserved. |
| `SOURCE_INDEX_NOT_READY` | Blocking error (`409` / run `failed`) | No manifest, `activeGeneration === 0`, or manifest status not `indexed` | Fail closed at preflight and worker claim; manual plan authoring remains available. |
| `EMBEDDING_MODEL_MISMATCH` | Blocking error (`409` / run `failed`, non-auto-retryable) | Active 5-tuple `EmbeddingIdentity` differs from active manifest | Mark manifest `reembed_required`, fail closed; zero fallback to mismatched vectors. |
| `SOURCE_NOT_FOUND` | Blocking error (run `failed`) | `PDM_STRUCTURED_BASELINE_AVAILABLE === false` AND insufficient official grounding (no `pdm` chunks / all official buckets empty) | Fail closed; never generate an ungrounded plan; existing drafts/approved plans preserved. |
| `STALE_AUTHORIZATION_CONTEXT` *(code name finalized in ADR-05/10)* | Blocking error (run `failed`) | An enrichment amendment used by the run was superseded or had compatibility revoked before final commit | Abort plan version insert; fail run cleanly; existing drafts/approved plans preserved. |
| `PDM_SOURCE_NOT_PROVIDED` | `RunWarning` (`requiresInstructorReview: true`) | No `pdm` document in `curriculum_version_sources`, while `PDM_STRUCTURED_BASELINE_AVAILABLE === true` | Generation may proceed on structured baseline only; run status forced to at least `needs_review`. |
| `PDM_RETRIEVAL_NOT_FOUND` | `RunWarning` (`requiresInstructorReview: true`) | `pdm` exists in `curriculum_version_sources`, retrieval returned 0 relevant chunks, while `PDM_STRUCTURED_BASELINE_AVAILABLE === true` | Generation may proceed on structured baseline only; run status forced to at least `needs_review`. |
| `GUIDE_PEDAGOGIQUE_NOT_AVAILABLE` | `RunWarning` (`requiresInstructorReview: true`) | `guide_pedagogique` missing from `curriculum_version_sources` (`document_not_provided`) OR retrieval returned 0 chunks (`source_not_found`) | Proceed if official grounding is sufficient; model told not to fabricate pedagogical guide citations; forces `needs_review`. |
| `GUIDE_EVALUATION_NOT_AVAILABLE` | `RunWarning` (`requiresInstructorReview: true`) | `guide_evaluation` missing from `curriculum_version_sources` (`document_not_provided`) OR retrieval returned 0 chunks (`source_not_found`) | Proceed if official grounding is sufficient; model told not to fabricate evaluation guide criteria/citations; forces `needs_review`. |
| `ENRICHMENT_NOT_INDEXED_YET` | `RunWarning` (`requiresInstructorReview: true`) | `includeEnrichment === true` and ≥1 in-scope eligible amendment has 0 active chunks in `source_chunks` | Proceed without injecting synthetic unindexed chunks; surface explicit warning advising re-indexing. |

---

## 6. Alternatives Considered & Rejected

- **Option A — Single undifferentiated retrieval query (rejected):** Risks category starvation where dense `pdm` chunks crowd out `guide_pedagogique` and `guide_evaluation`, and pulls subject-wide enrichment amendments meant for unrelated sequences/séances.
- **Option C — Synchronous retrieval snapshot at HTTP `POST` enqueue (rejected):** Violates `03-code-standards.md` §5 (`POST` must return `202` without inline embedding/model calls), couples HTTP availability to embedding latency, and risks stale authorization between enqueue and execution.

---

## 7. Explicitly Deferred Technical Questions (Addressed in Subsequent ADRs)

- Exact `PedagogicalPlanOutput v1.0` Pydantic & Zod schemas, structured citation fields, and exact length bounds for Formateur planning inputs (**ADR-04**).
- Exact LangGraph node graph, checkpoint schema versioning, worker dispatch/retry error classification, and lock ordering during final commit (**ADR-05**).
- Exact deterministic validation checks (duration reconciliation, competency mapping, resource constraints) and post-edit citation-drift handling (**ADR-06**).
- Exact `ERROR_CODES` enum additions (`SOURCE_INDEX_NOT_READY`, `STALE_AUTHORIZATION_CONTEXT`), audit metadata shapes, and optional `BEFORE DELETE` immutability hardening on `ai_run_checkpoints` / `ai_run_outputs` / `ai_run_sources` (**ADR-09** & **ADR-10**).

---

# ADR-04 — `PedagogicalPlanOutput v1.0` Contract & Canonical Plan Schema

- **Status:** **Accepted**
- **Decision Date:** 2026-11-26
- **Adopted Direction:** **Option B — Versioned `PedagogicalPlanContent v1.0` (shared canonical editable plan core) + `PedagogicalPlanOutput v1.0` (AI structured output contract) + `PlanGenerationInputs v1.0` (validated Formateur planning inputs), with strict Pydantic v2 / Zod parity, server-owned authority fields, local referential integrity, and two shallow provider-safe citation reference kinds (`retrieved_chunk` and `structured_baseline`).**

## 1. Context & Pre-Acceptance Repository Verification

### Existing implementation (verified in current repository)

- **Python structured-output adapters (`ollama_adapter.py:146-160`, `openai_adapter.py:161-190`, `gemini_adapter.py:157-184`, `anthropic_adapter.py:145-160`, `openrouter_adapter.py:230-310`):** Every HTTP provider passes `output_model.model_json_schema()` natively (`format`, `response_format.json_schema` with `strict: False`, `responseJsonSchema`, or Anthropic forced `tool_use` `input_schema`), then runs `output_model.model_validate_json(...)` raising `StructuredOutputValidationError` on failure.
- **Ticket 06 workflow & NDJSON contracts (`services/ai-engine/src/ai_engine/workflows/contracts.py:47-142`, `packages/contracts/src/ai-runs.ts:286-356`, `services/api/src/ports/ai-engine-client.ts:33-50`, `services/api/src/services/ai-engine-client-http.ts:292-312`):** `NdjsonStreamFrame` currently pins `frame_schema_version: Literal["1.0"]`, and `NdjsonSourceCitation` requires non-empty `document_version_id: str` (`min_length=1`). `SourceGroundingCheckOutput` enforces `ConfigDict(extra="forbid")`, `schema_version: Literal["1.0"]`, and `source_references` (`min_length=1`).
- **Ticket 07 citation verification & `ai_run_sources` schema (`citation-verifier.ts:304-533`, `0012_grounded_retrieval_index.sql:659-708`):** `verifyRetrievedChunkCitations` verifies exact `chunkId` membership and resolves authoritative `documentVersionId`, `amendmentId`, `origin`, `documentCategory`, `location`, `pageNumber`, `section`, and `contentSha256` from the server's retrieved chunk map. `ai_run_sources` already allows nullable `document_version_id` with `ai_run_sources_source_ref_xor_chk` (`(document_version_id IS NOT NULL AND amendment_id IS NULL) OR (document_version_id IS NULL AND amendment_id IS NOT NULL)`) and `ai_run_sources_chunk_provenance_chk` requiring non-null `location` and 64-hex `chunk_content_sha256` whenever `chunk_id IS NOT NULL`.
- **Not yet implemented (proposed by this ADR):** None of `PedagogicalPlanContent`, `PedagogicalPlanOutput`, `PlanGenerationInputs`, `PlanSourceCitation`, or NDJSON `frame_schema_version = "1.1"` exist in the codebase yet.

### Explicit specification & prior ADR requirements

- `spec4.md` §4.2 (lines 301–323): Session Template plan fields (title, description, module/sequence, planned duration, objectives, competencies, prerequisites, learner level, theoretical/practical/mixed delivery type, pedagogical methods, activities & timing, equipment/materials/software, safety instructions, assessment approach, source references, version/approval status).
- `spec4.md` §9.4 (lines 995–1009): Versioned `PedagogicalPlanOutput` with controlled enums, explicit duration units, competency IDs, source references, warning codes, and `extra="forbid"`.
- `spec4.md` §9.8 (lines 1120–1138) & Ticket 08: Exclude lesson text, demonstration scripts, TP task sheets/exercises, formative quiz items/answer keys, and cohort/delivery records.
- Accepted **ADR-01** (§2.3 duration distinctions), **ADR-02** (§2.1 manual/AI canonical parity), and **ADR-03** (§3.2 `PDM_STRUCTURED_BASELINE_AVAILABLE`, §3.3 Formateur planning inputs, §4.1 complete immutable Checkpoint #1 snapshot).

---

## 2. Accepted Contract Architecture & Scope Boundaries

Adopt three explicitly versioned `1.0` contracts with strict Pydantic v2 (`ConfigDict(extra="forbid")`) and mirrored TypeScript/Zod (`.strict()`) definitions in `packages/contracts`:

1. **`PedagogicalPlanContent v1.0`** — Canonical editable plan body stored on `session_template_versions` and shared identically by AI-assisted (`creation_mode = 'ai_assisted'`) and manual (`creation_mode = 'manual'`) plan workflows.
2. **`PedagogicalPlanOutput v1.0`** — Structured output returned by the Python AI Engine (`Provider.generate_structured`), containing **only** model-proposed pedagogical plan fields, role-typed citation references, and model-reported `uncertainties_or_gaps` — never server-authoritative fields.
3. **`PlanGenerationInputs v1.0`** — Validated optional per-run Formateur planning context passed from API → Worker → AI Engine (`targetLearnerLevel`, `localConstraints`, `planningNotes`, `includeEnrichment`).

**Explicit Ticket 08 exclusion boundary:** None of these contracts contain full lesson body text, demonstration scripts, TP task sheets or detailed practical exercises, formative quiz items or answer keys, equipment inventory IDs, or cohort/delivery records.

---

## 3. Accepted Decisions on Design Questions

### 3.1 `planned_minutes` — Server-Owned During AI Generation, Canonical on Stored Versions

- `planned_minutes: int` (`ge=1`, `le=600`, explicit minutes unit) lives on **`PedagogicalPlanContent v1.0`** so every persisted `session_template_version` is self-contained (preserving the duration applicable when it was created) and supports manual plan authoring.
- During **AI generation**, `planned_minutes` is **omitted from `PedagogicalPlanOutput v1.0`** (server-owned):
  1. Node reads the authoritative planning duration from `session_templates.planned_minutes`.
  2. Node passes that target duration into the AI Engine prompt/context as a fixed constraint.
  3. The model generates `activities[].duration_minutes` to fit the constraint, without authoring `planned_minutes`.
  4. Node injects the authoritative `planned_minutes` when assembling canonical `PedagogicalPlanContent v1.0`.
  5. ADR-06 deterministically reconciles `sum(activities[].duration_minutes)` against `planned_minutes`.
- **Distinction preserved:** Official PDM duration (`seances` / `sequences`), `session_template` planning duration, and individual activity durations remain strictly distinct; an AI output can never override official or template duration.
- **Formateur human edit:** If an authorized Formateur explicitly edits `planned_minutes` on an editable `draft` version, it is treated as an authorized human edit triggering optimistic `revision_id` rotation, synchronous deterministic revalidation, and reconstructable `audit_events` logging (ADR-02 §2.5/§2.7), without mutating official `seances.planned_minutes` or historical versions.

### 3.2 Activity Phase & `transition` Accounting

- Retain `transition` in `PlannedActivity.phase` (`"introduction" | "presentation" | "demonstration" | "guided_practice" | "independent_practice" | "assessment" | "synthesis" | "transition"`) to represent legitimate vocational workshop setup, equipment distribution, workstation changes, safety preparation, and cleanup.
- **Duration rule handed to ADR-06:** Every activity in `activities`, including `transition`, contributes to the planned duration total. Breaks must **not** be silently subtracted from activity totals; break accounting remains explicitly distinct from instructional/transition activities and must never invent a rule contradicting the official duration definition.

### 3.3 Learning Objectives — Single Ordered List with Server-Established 3-Class Provenance

Keep one ordered `learning_objectives` list for consistent Formateur display and editing, while strictly separating model proposals from Node-verified provenance:

- **Canonical stored objective classifications (`PlanObjectiveClassification`, amended per ADR-06 Decision 4):**
  1. `official_requirement` — an official programme objective backed by a verified `structured_baseline` `baseline:objective:*` (`origin = "official"`) reference whose canonical approved `officialText` matches `statement` exactly after trimming and single-space normalization only (zero fuzzy matching, zero `instructor_enrichment` citations). A verified `pdm` retrieved chunk alone does **not** establish `official_requirement`.
  2. `officially_derived` — a pedagogical objective traceably associated with verified official PDM evidence (`pdm` retrieved chunk or official PDM `structured_baseline` ref of kind `objective | module | sequence | seance | competency`, with zero `instructor_enrichment` citations and never auto-promoted from `instructor_defined`). Traceable association does **not** prove machine-verified semantic entailment. `guide_pedagogique`, `guide_evaluation`, `baseline:criterion:*` citations, and uncited `competency_codes` / competency association alone cannot qualify an objective for `officially_derived`.
  3. `instructor_defined` — any Formateur-authored objective without an eligible exact `baseline:objective:*` match, any Formateur-edited wording that no longer matches its linked approved official objective verbatim, any objective carrying an `instructor_enrichment` citation (even alongside official PDM citations), or any AI-proposed objective lacking qualifying official PDM backing.
- **Ownership boundary:**
  - **Python `PedagogicalPlanOutput v1.0` (`ProposedLearningObjective`):** Model supplies `objective_id` (local stable ID e.g. `"obj-1"`), `statement`, `proposed_classification` (`"official_requirement" | "officially_derived" | "instructor_defined"`), `competency_codes`, and `supporting_citation_ids` (references to `source_references[].citation_id`). A model-supplied `proposed_classification` is **never** accepted as proof of official status and is **never** auto-promoted upward.
  - **Node verification & assembly (ADR-06 Decision 4):** Node establishes the authoritative canonical `classification` and `verified_source_refs` on `CanonicalLearningObjective` in `PedagogicalPlanContent v1.0`:
    - `official_requirement` is granted **only** on an exact normalized-text match against a verified `structured_baseline` `baseline:objective:*` (`origin = "official"`) record (with zero `instructor_enrichment` citations and eligible proposal/picker selection);
    - A verified `pdm` retrieved chunk or non-objective official PDM `structured_baseline` reference (`module | sequence | seance | competency`, or non-verbatim `baseline:objective:*`) can qualify **only** for `officially_derived` (subject to ADR-06 Decision 4);
    - `guide_pedagogique`, `guide_evaluation`, `baseline:criterion:*` citations, and competency-code association alone cannot qualify an objective for `officially_derived`; any downgraded objective emits `OBJECTIVE_CLASSIFICATION_DOWNGRADED` (`requiresInstructorReview = true`);
    - Formateur manual additions default to `instructor_defined` and qualify for `official_requirement` only when explicitly linked to an approved `baseline:objective:*` record satisfying exact normalized-text equality and all Decision 4 conditions.

### 3.4 Two Citation Reference Kinds (`retrieved_chunk` & `structured_baseline`)

To support ADR-03's `PDM_STRUCTURED_BASELINE_AVAILABLE` case without forcing fabricated `chunk_id`s, `PlanSourceCitation` supports **two reference kinds** using a **single flat, provider-safe shallow object** (avoiding provider-fragile JSON Schema `oneOf` / discriminated unions):

| Field | Type | Bounds / Rules |
|---|---|---|
| `citation_id` | `str` | Local unique ID within output (e.g. `"cit-1"`, trimmed, 1–40 chars) |
| `ref_kind` | `Literal["retrieved_chunk", "structured_baseline"]` | Required controlled enum |
| `chunk_id` | `str \| None` (default `None`) | Required non-empty UUID when `ref_kind == "retrieved_chunk"`; must be `None` when `ref_kind == "structured_baseline"` |
| `baseline_ref` | `str \| None` (default `None`) | Required opaque server-issued key from Checkpoint #1 (e.g. `"baseline:objective:0"`, `"baseline:competency:C1"`, `"baseline:criterion:CE1"`, `"baseline:sequence:SEQ1"`, `"baseline:module:M17"`) when `ref_kind == "structured_baseline"`; must be `None` when `ref_kind == "retrieved_chunk"` |
| `claim_type` | `Literal["official_requirement", "pedagogical_guidance", "evaluation_guidance", "instructor_enrichment"]` | Required controlled enum |
| `target_section` | `Literal["objectives", "competencies", "methods", "activities", "resources", "safety", "assessment", "general"]` | Required controlled enum |
| `claim` | `str` | Trimmed, 5–400 chars |

- **Post-parse XOR validation:** Enforced via Pydantic `@model_validator(mode="after")` and Zod `.superRefine(...)` — not delegated to provider JSON Schema.
- **Empty list permitted in schema:** `source_references: list[PlanSourceCitation] = Field(default_factory=list)` (no `min_length=1` in Pydantic) so sparse/fallback contexts never force hallucinated IDs; citation sufficiency is validated deterministically in Node (ADR-06).
- **Authoritative provenance strictly server-resolved:** The model **never** authors `document_version_id`, `document_category`, `origin`, `amendment_id`, `location`, `page_number`, `section`, or `content_sha256`. Node resolves every authoritative provenance field from Checkpoint #1's frozen snapshot.
- **Explicit non-claim preserved:** Chunk/baseline membership verification proves the referenced item existed in Checkpoint #1's authorized context — it does **not** prove semantic entailment. Semantic review remains Formateur authority; post-edit citation drift is defined in **ADR-06 Decision 5**.

---

## 4. Model-Generated vs Server-Derived Field Ownership

| Field / Artefact | Model Output (`PedagogicalPlanOutput v1.0`) | Node Verification / Assembly | Persisted Canonical Store |
|---|---|---|---|
| `title`, `description`, `delivery_type`, `learner_level`, `prerequisites` | Proposed by model | Validated by Zod + ADR-06 rules | `session_template_versions` (`PedagogicalPlanContent v1.0`) |
| `planned_minutes` | **Omitted (forbidden)** | Injected from `session_templates.planned_minutes`; checked against activity sum | `PedagogicalPlanContent v1.0` |
| `learning_objectives` (`statement`, `proposed_classification`, `competency_codes`, `supporting_citation_ids`) | Proposed by model | Node verifies & assigns authoritative `classification` (`official_requirement` / `officially_derived` / `instructor_defined`) + resolved refs | `PedagogicalPlanContent v1.0` |
| `competency_codes` | Proposed subset of approved codes | Verified strictly against approved `curriculum_version.competencies` | `PedagogicalPlanContent v1.0` |
| `pedagogical_methods`, `activities`, `resources`, `safety_instructions` | Proposed by model | Local referential integrity (`method_id`, `resource_id`, `order`, competency subset) + duration + feasibility warnings | `PedagogicalPlanContent v1.0` |
| `assessment_approach` (`summary`, `methods`, `evaluation_criteria_codes`, `observable_evidence`) | Proposed by model | `evaluation_criteria_codes` verified strictly against approved `evaluation_criteria` | `PedagogicalPlanContent v1.0` |
| `assessment_approach.requires_evaluation_guide_review` | **Omitted (forbidden)** | **Derived strictly by Node** from ADR-03 `guide_evaluation` bucket status + ADR-06 validation | `PedagogicalPlanContent v1.0` / validation report |
| `source_references` (`retrieved_chunk` / `structured_baseline`) | Proposed `citation_id`, `ref_kind`, `chunk_id`/`baseline_ref`, `claim_type`, `target_section`, `claim` | Node verifies membership & documentary role against Checkpoint #1 and resolves authoritative `document_version_id`, `document_category`, `origin`, `amendment_id`, `location`, `page_number`, `section`, `content_sha256` | Verified chunk citations → `ai_run_sources`; verified baseline refs → `ai_run_outputs` & version provenance |
| `uncertainties_or_gaps` | Model-reported observations (`list[str]`, max 10) | Preserved as model observations only; **never** replaces deterministic Node warnings | `ai_run_outputs` & surfaced read-only in Formateur review UI |
| `status`, `version_number`, `revision_id`, `validated_revision_id`, `validation_report_json`, `approved_by/at`, `rejected_by/at`, `superseded_by_id`, `ai_run_id`, `has_formateur_edits` | **Omitted (forbidden)** | **100% Node-owned** | `session_template_versions` |

---

## 5. Competency, Evaluation Criterion & Local Referential Integrity

### 5.1 Official Competency & Evaluation Criterion Boundaries

- `competency_codes` on the plan is restricted **exclusively** to official/approved codes present in the template's approved `curriculum_version` (`competencies` table). Instructor enrichment must never be mixed into the authoritative official competency list; instructor-defined pedagogical outcomes belong in `learning_objectives` classified as `instructor_defined`.
- `assessment_approach.evaluation_criteria_codes` is restricted **exclusively** to approved `evaluation_criteria.code` entries of the same `curriculum_version`. Never invent official criterion codes; enrichment may inform assessment approaches/observations without masquerading as official Guide d'Évaluation criteria.
- **Cross-reference validation (Node ADR-06):**
  - Every `learning_objectives[].competency_codes[]` entry must belong to the plan's authorized `competency_codes` (and approved curriculum competencies).
  - Every `activities[].competency_codes[]` entry must be a subset of the plan's authorized `competency_codes`.

### 5.2 Activity & Resource Local Referential Integrity

- **`pedagogical_methods`:** Each item carries a unique local `method_id` (`"m-1"`, trimmed, 1–40 chars), `name` (2–120 chars), and `rationale` (5–500 chars). Every `activities[].method_id` must resolve to an existing `pedagogical_methods[].method_id` in the same plan (avoiding brittle free-text method name matching).
- **`resources`:** Each item carries a unique local `resource_id` (`"r-1"`, trimmed, 1–40 chars), `name` (2–150 chars), `category` (`"equipment" | "software" | "material" | "documentation" | "other"`), `requirement_level` (`"mandatory" | "optional" | "alternative"`), `quantity_or_spec` (optional/nullable, max 200 chars), and `constraint_note` (optional/nullable, max 300 chars). Every `activities[].resource_ids[]` entry must resolve to an existing `resources[].resource_id` in the same plan.
- **`activities[].order`:** Positive integer (`ge=1`); ADR-06 verifies unique, deterministic contiguous ordering `1..N`.
- **No Ticket 10 inventory leakage:** Zero `equipment_item_id` or availability booleans; before Ticket 10, deterministic validation emits `RESOURCE_FEASIBILITY_UNVERIFIED` wherever resource feasibility cannot yet be checked against a centre inventory.

---

## 6. Provider Independence & Honest Local-Model Limitations

- **Single canonical semantic contract** across Ollama, OpenAI/vLLM, OpenRouter, Gemini, Anthropic, and MockProvider — zero vendor-specific workflow schemas.
- **Honest enforcement boundary:** Providers differ in how strictly they enforce JSON Schema keywords (e.g., `minLength`, `maxLength`, `additionalProperties`, `minItems`, `minimum`). Therefore:
  1. Provider structured-output mode **guides** generation;
  2. **Python Pydantic v2 validation** is the authoritative AI output structural gate;
  3. **Node Zod + domain validation** verifies the mirrored contract and all server-side invariants;
  4. Provider-specific schema projection must **never** weaken canonical semantic rules.
- **Schema simplicity discipline:** Max 2 nesting levels, flat shallow citation model, explicit enums, zero `dict[str, Any]` or `oneOf` unions.
- **Empirical disclaimer:** We do **not** assume a local 7B–14B quantized model will reliably satisfy `PedagogicalPlanOutput v1.0` without empirical Ticket 02 benchmarking; bounded 1-attempt schema repair and deterministic fallback fixtures exist specifically to measure and handle real model failure rates transparently (`spec4.md` §16.2).

---

## 7. Exact Pydantic v2 / Zod Contract Parity Specification

### 7.1 `PlanGenerationInputs v1.0` (API Request & Engine Context Input)

| Field | TS / Zod (`camelCase` API edge) | Python / Pydantic (`snake_case` Engine edge) | Required / Default | Trimming & Bounds |
|---|---|---|---|---|
| Learner level | `targetLearnerLevel?: string` | `target_learner_level: str \| None = None` | Optional (`undefined` / `None`) | Trimmed; raw empty string rejected on API; `min 2`, `max 200` |
| Local constraints | `localConstraints?: string` | `local_constraints: str \| None = None` | Optional | Trimmed; `min 2`, `max 1000` |
| Planning notes | `planningNotes?: string` | `planning_notes: str \| None = None` | Optional | Trimmed; `min 2`, `max 1500` |
| Include enrichment | `includeEnrichment: boolean` | `include_enrichment: bool = True` | Default `true` | Strict boolean |

- Treated as untrusted Formateur planning context (never official evidence; wrapped in untrusted-data prompt delimiters).

### 7.2 `PedagogicalPlanOutput v1.0` vs `PedagogicalPlanContent v1.0` Parity Rules

- **Strictness:** Every root and nested object uses `ConfigDict(extra="forbid", str_strip_whitespace=True)` in Pydantic v2 and `.strict()` + `.trim()` string schemas in Zod.
- **Nullability vs Omission:**
  - Inside `PedagogicalPlanOutput v1.0` (LLM wire contract): optional nullable scalar fields (`quantity_or_spec`, `constraint_note`, `chunk_id`, `baseline_ref`) accept `null` OR omission (`str | None = None` in Pydantic; `z.string().trim()...nullable().optional().transform(v => v ?? null)` in Zod) so every model representation normalizes identically to `null`.
  - Array fields with defaults (`prerequisites`, item `competency_codes`, `resource_ids`, `resources`, `safety_instructions`, `evaluation_criteria_codes`, `source_references`, `uncertainties_or_gaps`) default to `[]` if omitted and reject `null`.
- **Exact bounds summary:**
  - `schema_version`: `Literal["1.0"]` (required, no silent coercion)
  - `title`: trimmed `3..200` · `description`: trimmed `10..1500` · `learner_level`: trimmed `2..200`
  - `planned_minutes` (`PedagogicalPlanContent` only): int `1..600`
  - `delivery_type`: `"theoretical" | "practical" | "mixed"`
  - `prerequisites`: `0..15` strings, each `2..300`
  - `learning_objectives`: `1..12` items (`objective_id` `1..40`, `statement` `5..500`, `competency_codes` `0..10`)
  - `competency_codes`: `1..20` strings, each `1..60`
  - `pedagogical_methods`: `1..8` items (`method_id` `1..40`, `name` `2..120`, `rationale` `5..500`)
  - `activities`: `1..20` items (`order` int `>= 1`, `title` `3..200`, `phase` 8-value enum, `duration_minutes` int `1..600`, `description` `10..1000`, `method_id` `1..40`, `instructor_role` `3..400`, `learner_activity` `3..400`, `competency_codes` `0..10`, `resource_ids` `0..15`)
  - `resources`: `0..25` items (`resource_id` `1..40`, `name` `2..150`, `category` 5-value enum, `requirement_level` `"mandatory" | "optional" | "alternative"`, `quantity_or_spec` `1..200 | null`, `constraint_note` `1..300 | null`)
  - `safety_instructions`: `0..15` strings, each `3..400`
  - `assessment_approach`: `summary` `10..1000`, `methods` `1..6` of 7-value enum (`"diagnostic_questioning" | "formative_check" | "practical_observation" | "tp_checklist" | "written_exercise" | "oral_questioning" | "none"`), `evaluation_criteria_codes` `0..20` (`1..60` each), `observable_evidence` `1..10` (`5..300` each)
  - `source_references` (`PedagogicalPlanOutput` only): `0..40` `PlanSourceCitation` items (`claim` `5..400`)
  - `uncertainties_or_gaps` (`PedagogicalPlanOutput` only): `0..10` strings, each `5..400`
- **Post-parse checks (not delegated to provider JSON Schema):**
  - `PlanSourceCitation` XOR rule (`retrieved_chunk` ↔ `chunk_id` only; `structured_baseline` ↔ `baseline_ref` only) — checked in Pydantic `@model_validator` & Zod `.superRefine` (structural contract).
  - Cross-object referential & domain checks (`method_id`, `resource_id`, `order` uniqueness/contiguity, `competency_codes` membership, `evaluation_criteria_codes` membership, `chunk_id` / `baseline_ref` membership, documentary role alignment, duration sum reconciliation) — checked in **Node** (Stages 3 & 4 below), never via schema repair.
- **Casing boundary:** Python AI Engine & NDJSON frames use `snake_case`; external REST DTOs in `@ipa/contracts` use `camelCase` (matching existing Ticket 04–07 conventions), with one explicit, unit-tested mapper in Node.

---

## 8. Existing NDJSON Wire Contract Compatibility (`frame_schema_version`)

- **Ticket 06 `source_grounding_check` stays 100% untouched:** Continues emitting `frame_schema_version: "1.0"` with `ResultPayload.sources: list[SourceReference]` (non-empty `document_version_id` strictly preserved). Zero weakening of Ticket 06 validation or existing tests.
- **Additive explicit versioning for Ticket 08 (`frame_schema_version: "1.1"`):**
  - `pedagogical_plan_generation` emits `frame_schema_version = "1.1"` frames.
  - `ResultPayload` v1.1 adds `grounded_citations: list[PlanSourceCitation] = Field(default_factory=list)` (while `sources` remains `[]` for `pedagogical_plan_generation`) and carries the validated `PedagogicalPlanOutput v1.0` payload inside `data`.
  - `ai-engine-client-http.ts` and `packages/contracts/src/ai-runs.ts` parse both `"1.0"` and `"1.1"` via an explicitly versioned Zod union (`ndjsonStreamFrameSchema`).
- **Node provenance persistence split (honoring `0012_grounded_retrieval_index.sql:659-708`):**
  - Verified **`retrieved_chunk`** citations (both official chunks with `document_version_id` and `instructor_defined` enrichment chunks with `document_version_id = NULL` + `amendment_id` non-null) persist into `ai_run_sources` with `verification_scope = 'retrieved_chunk_membership'` and authoritative provenance resolved strictly from Checkpoint #1 (never fabricating a `document_version_id`).
  - Verified **`structured_baseline`** citations resolve against Checkpoint #1's baseline map (including linked `curriculum_source_links` metadata) and persist in `ai_run_outputs` + canonical plan provenance without fabricating `chunk_id` or `chunk_content_sha256` rows in `ai_run_sources`.

---

## 9. Five-Stage Failure & Validation Boundaries

Keep these five stages strictly decoupled — **never** route Stage 3 or Stage 4 failures back into Stage 2 JSON schema repair:

1. **Stage 1 — Provider generation & JSON parsing:** HTTP/timeout/auth/JSON parse errors (`ProviderError` / `StructuredOutputValidationError`).
2. **Stage 2 — Python Pydantic structural validation (+ max 1 bounded schema repair):** Enforces `PedagogicalPlanOutput v1.0` types, bounds, enums, `extra="forbid"`, and `PlanSourceCitation` XOR shape. Malformed output gets at most 1 repair attempt (durably claimed by Node per epoch per ADR-05 §4); persistent failure returns `status = "failed"` preserving all existing drafts.
3. **Stage 3 — Node citation membership & documentary-role verification:** Verifies every `retrieved_chunk` against Checkpoint #1 via `verifyRetrievedChunkCitations` + documentary-role alignment (`official_requirement` ↔ `pdm`, `evaluation_guidance` ↔ `guide_evaluation`, `pedagogical_guidance` ↔ `guide_pedagogique`, `instructor_enrichment` ↔ `instructor_defined`; exhaustive 1-to-1 matrix and precedence rules defined in **ADR-06 Decision 2**) and every `structured_baseline` against Checkpoint #1's issued typed `baseline_ref` map. **Unified fail-closed policy (aligned with ADR-05 §3.2):** for `pedagogical_plan_generation`, any Stage 3 citation rejection aborts plan persistence (zero `session_template_versions`, zero `ai_run_sources`, zero `ai_run_outputs` persisted for the failed epoch), records rejection evidence in `ai_runs.rejected_citations_json` and append-only `ai_run_events` (`citation_rejected`, `run_failed`), and terminates the run as `ai_runs.status = 'failed'` (`CITATION_VERIFICATION_FAILED`, zero automatic BullMQ retries; explicit manual Formateur retry `retry_epoch + 1` remains available). Ticket 06's read-only diagnostic workflow `source_grounding_check` v1.0 remains 100% untouched and keeps its diagnostic `needs_review` reporting.
4. **Stage 4 — Node deterministic domain validation (ADR-06):** Runs only after Stages 2 and 3 succeed cleanly. Reconciles activity duration totals, verifies approved competency & criterion codes, verifies local `method_id`/`resource_id`/`order` integrity, establishes authoritative objective classifications, derives `requires_evaluation_guide_review`, and flags `RESOURCE_FEASIBILITY_UNVERIFIED` / safety warnings.
5. **Stage 5 — Formateur review & explicit approval:** Human semantic verification, editing, and final approval authority.

### Expected Failure-Scenario Routing (`pedagogical_plan_generation` v1.1)

| Scenario | Caught At | Repair Attempt? | Resulting Behavior |
|---|---|---|---|
| Unexpected JSON fields / wrong types / invalid enum / invalid citation XOR | Stage 2 (Python Pydantic) | Yes (max 1 durable repair per epoch) | If repair succeeds → continue with `STRUCTURED_OUTPUT_REPAIRED` warning (`needs_review`); if still invalid → run `failed` (`SCHEMA_VALIDATION_FAILED`), zero plan persisted, existing drafts preserved. |
| Unknown or fabricated `chunk_id` | Stage 3 (Node) | **No** | Rejected (`CHUNK_NOT_IN_RETRIEVED_SET`); **no** `session_template_versions`, `ai_run_sources`, or `ai_run_outputs` persisted; rejection audited in `ai_runs.rejected_citations_json` + append-only `ai_run_events` (`citation_rejected`, `run_failed`) + `audit_events`; run terminates `failed` (`CITATION_VERIFICATION_FAILED`, zero auto-retries; manual Formateur retry `retry_epoch + 1` allowed); existing drafts/approved plans untouched. |
| Invalid or invented `baseline_ref` | Stage 3 (Node) | **No** | Rejected (`BASELINE_REF_NOT_FOUND`); same fail-closed Stage 3 handling as above (`failed`, `CITATION_VERIFICATION_FAILED`, zero plan persisted, full rejection audit). |
| Official-layer claim (`official_requirement`, `pedagogical_guidance`, or `evaluation_guidance`) grounded in a non-official source (`origin != "official"`, e.g., `instructor_defined` chunk, competency, or criterion) | Stage 3 (Node) | **No** | Rejected (`OFFICIAL_CLAIM_REQUIRES_OFFICIAL_ORIGIN`, taking precedence over `DOCUMENT_CATEGORY_ROLE_MISMATCH` per ADR-06 Decision 2); same fail-closed Stage 3 handling as above (`failed`, `CITATION_VERIFICATION_FAILED`, zero plan persisted, full rejection audit). |
| Cross-role citation misuse (e.g. `guide_pedagogique` cited as `official_requirement`) | Stage 3 (Node) | **No** | Rejected (`DOCUMENT_CATEGORY_ROLE_MISMATCH`); same fail-closed Stage 3 handling as above (`failed`, `CITATION_VERIFICATION_FAILED`, zero plan persisted, full rejection audit). |
| Other Stage 3 citation provenance/claim/zero-chunk violations (`OUT_OF_SUBJECT_SCOPE`, `CHUNK_PROVENANCE_MISMATCH`, `INVALID_LOCATION_REFERENCE`, or a `retrieved_chunk` citation proposed when Checkpoint #1 has 0 retrieved chunks → `INSUFFICIENT_EVIDENCE_SOURCE_NOT_FOUND`) | Stage 3 (Node) | **No** | Same fail-closed Stage 3 handling as above: **no** `session_template_versions`, `ai_run_sources`, or `ai_run_outputs` persisted; rejected citation stored only in `ai_runs.rejected_citations_json` + append-only `ai_run_events` (`citation_rejected`, `run_failed`) + `audit_events`; run terminates `failed` (`CITATION_VERIFICATION_FAILED`, zero auto-retries; manual Formateur retry `retry_epoch + 1` allowed); existing drafts/approved plans untouched. |
| Missing `guide_evaluation` guidance | ADR-03 + Stage 4 (Node) | **No** | Review warning (not a Stage 3 rejection): Node sets `requires_evaluation_guide_review = true`, emits `GUIDE_EVALUATION_NOT_AVAILABLE`, persists draft, forces `ai_runs.status = 'needs_review'`. |
| Missing `pdm` chunks with complete structured baseline | ADR-03 + Stage 3/4 | **No** | Review warning (not a Stage 3 rejection): valid `structured_baseline` citations accepted; emits `PDM_RETRIEVAL_NOT_FOUND` / `PDM_SOURCE_NOT_PROVIDED`, persists draft, forces `ai_runs.status = 'needs_review'`. |
| Fixable activity duration mismatch vs `planned_minutes` or authoritative PDM duration conflict | Stage 4 (Node — ADR-06 Decision 3) | **No** | Stages 2 & 3 succeeded; Tier 2 fixable blocking draft persisted (`session_template_versions.status = 'draft'`) with `validation_report_json`, `ai_run_sources`, `ai_run_outputs`, and `ai_runs.status = 'needs_review'`; Formateur approval hard-blocked (zero override) until edited/revalidated or regenerated. |
| Other Stage 4 domain & integrity findings (local IDs/refs, activity ordering, dangling `supporting_citation_ids`, curriculum registries, assessment consistency, resource/safety warnings) | Stage 4 (Node — ADR-06 Decision 3) | **No** | Tier 1 non-fixable structural/wire integrity failures abort persistence and fail the AI run (`PLAN_INTEGRITY_FAILED`, zero plan/sources/outputs persisted, zero auto-retries, manual retry allowed; API `POST`/`PATCH` returns `400 VALIDATION_FAILED`); Tier 2 fixable blocking issues persist as `draft` (`needs_review`, approval hard-blocked); Tier 3 warnings persist as `draft` (`needs_review`, approvable after explicit Formateur review once zero Tier 2 issues remain). |

---

## 10. Alternatives Considered & Rejected

- **Option A — Minimal flat schema (rejected):** Cannot enforce documentary-role citation checks, local method/resource referential integrity, mandatory-vs-alternative resources, or clean handoff to Tickets 09–11 without an immediate breaking `v2.0` rewrite; `min_length=1` citations would also force hallucination on ADR-03 structured-baseline fallbacks.
- **Option C — Unified Plan + Mini-Pack schema (rejected):** Violates `spec4.md` §9.8 and Ticket 08 boundaries by prematurely embedding Tickets 09–11 artefacts, breaks independent artefact review/versioning, and inflates token budgets for local models.

---

## 11. Explicitly Deferred Items (Addressed in ADR-05 & ADR-06)

- Exact LangGraph node sequence, `PedagogicalPlanGenerateRequest` wire payload, bounded repair prompt contract, and worker dispatch/retry rules (**ADR-05**).
- Exact blocking vs warning severity matrix for all Stage 4 deterministic checks, objective classification downgrade policy, and post-edit citation-drift detection (**ADR-06**).
- Exact `CITATION_REJECTION_REASONS` enum additions (`BASELINE_REF_NOT_FOUND`, `DOCUMENT_CATEGORY_ROLE_MISMATCH`) and `packages/contracts` file layout (**ADR-06** & **ADR-10**).

---

# ADR-05 — Workflow Orchestration (Python AI Engine & Node Worker)

- **Status:** **Accepted**
- **Decision Date:** 2026-11-26
- **Adopted Direction:** **Option A — Dedicated Python `POST /workflows/plan` + Strict Node-Owned Orchestration, Authorization, Retrieval, Verification, Deterministic Validation, and Transactional Persistence (with two-phase durable one-repair-per-epoch claiming, `FOR SHARE`-corrected lock ordering, explicit transient-only retry allowlist, and Checkpoint #2 Kill Switch deferral).**

## 1. Context & Pre-Acceptance Repository Verification

### Existing implementation (verified in current repository)

- **BullMQ worker, outbox & fenced leases (`worker.ts:32-79`, `ai-worker-service.ts:613-723, 1069-1372`):** One BullMQ `Worker("ai-runs")` delegates to `processAiRunJob`, alongside periodic `publishPendingOutboxBatch` and `reapExpiredLeases`. `processAiRunJob` performs pre-claim, post-claim, and between-checkpoint Kill Switch checks (`running -> queued` lease release), heartbeat lease renewal, fenced checkpoint/event commits, and a final fenced terminal commit locking `background_jobs` → `ai_runs`.
- **Existing `retryAiRun` (`ai-runs-service.ts:264-405`):** Currently checks Formateur subject ownership, Kill Switch, and `run.status === 'failed'`, locks `ai_runs` `FOR UPDATE`, increments `retry_epoch + 1`, and inserts `background_jobs` + `job_outbox`. It does **not** yet re-verify `curriculum_versions.status === 'approved'`, index readiness, or single-active-plan-run exclusivity.
- **Actual existing row locks across Ticket 04–07 services (verified line-by-line):**
  - `curriculum-service.ts:1020-1165` (`approveCurriculumVersion`): `subjects` (`FOR UPDATE`) → `curriculum_versions` (`FOR UPDATE`) → reads/marks downstream targets and inserts `curriculum_re_review_flags`.
  - `amendment-service.ts:632-692` (`approveAmendment`): `subjects` (`FOR UPDATE`) → `instructor_amendments` (`FOR UPDATE`) → `curriculum_versions` (`FOR UPDATE`).
  - `amendment-service.ts:863-886` (`confirmAmendmentCompatibility`): `subjects` (`FOR UPDATE`) → `instructor_amendments` (`FOR UPDATE`) → `curriculum_versions` (`FOR UPDATE`).
  - `amendment-service.ts:1027-1057` (`revokeAmendmentCompatibility`): `subjects` (`FOR UPDATE`) → `amendment_version_compatibilities` (`FOR UPDATE`). *(Does not lock `instructor_amendments` or `curriculum_versions` directly; serializes via `subjects FOR UPDATE`.)*
  - `ai-worker-service.ts:208-233, 638-660, 1221-1239`: `background_jobs` (`FOR UPDATE [SKIP LOCKED]`) → `ai_runs` (`FOR UPDATE`).
- **Actual provider exception classes (`services/ai-engine/src/ai_engine/providers/base.py:113-176`):**
  - `ProviderConfigurationError` → `AI_PROVIDER_MISCONFIGURED`
  - `ProviderAuthenticationError` → `AI_PROVIDER_AUTH_FAILED` *(note: exact existing code is `AI_PROVIDER_AUTH_FAILED`, not `AI_PROVIDER_AUTH_ERROR`)*
  - `UnsupportedCapabilityError` → `UNSUPPORTED_CAPABILITY`
  - `ProviderUnavailableError` → `AI_PROVIDER_UNAVAILABLE`
  - `ProviderTimeoutError` → `AI_PROVIDER_TIMEOUT`
  - `StructuredOutputValidationError` → `SCHEMA_VALIDATION_FAILED`
  - *Verified gap (proposed additive work):* Existing `ProviderError` subclasses do not yet carry a dedicated HTTP 429 `ProviderRateLimitError` (`AI_PROVIDER_RATE_LIMITED`) or parsed `retry_after_seconds` field.
- **Existing FastAPI & NDJSON boundary (`api.py:160-208`, `contracts.py:30-142`, `ai-engine-client-http.ts:202-321`):** `POST /workflows/execute` serves `source_grounding_check` (`frame_schema_version = "1.0"`); `03-code-standards.md:75` explicitly specifies dedicated per-workflow endpoints (`/workflows/plan`).
- **Not yet implemented (proposed by this ADR):** `POST /workflows/plan`, `pedagogical_plan.py` LangGraph workflow, two-phase durable repair claim, `ProviderRateLimitError` / `Retry-After` handling, and worker dispatch for `pedagogical_plan_generation`.

### Explicit specification & prior ADR requirements

- `spec4.md` §9.1, §9.6, §9.8, §12.3; `03-code-standards.md` §5–§6; Ticket 08 AC2 & AC5; Accepted **ADR-01** through **ADR-04**.

---

## 2. Accepted Responsibility Boundaries (Option A)

### 2.1 Express API (`services/api`)

- Authenticate and authorize the Formateur (subject ownership).
- Validate request shape (`PlanGenerationInputs v1.0`) and `Idempotency-Key`.
- Enforce the two-layer AI Kill Switch (`assertAiAvailable`).
- Verify pinned `curriculum_versions.status = 'approved'` and source-index readiness (`409 SOURCE_INDEX_NOT_READY`).
- Enforce at most **one active plan-generation run per `session_template`** transactionally.
- Apply the exact same approved-curriculum, index-readiness, and active-run checks inside `retryAiRun` when manually retrying a `failed` plan run.
- Enqueue atomically via the existing PostgreSQL transactional outbox (`ai_runs` + `background_jobs` + `job_outbox` + `ai_run_events` + `audit_events`) and return `HTTP 202` with `runId`.
- Never execute model calls or retrieval inline.

### 2.2 Node Worker (`services/api`)

- Owns **all** PostgreSQL access, transaction boundaries, and fenced lease management.
- Performs live authorization checks, Ticket 07 role-partitioned retrieval, and deterministic official-grounding sufficiency check (ADR-03).
- Commits **Checkpoint #1** (`context_snapshot_assembled`, complete immutable per-epoch retrieval + structured baseline snapshot).
- Coordinates **at most one durable schema-repair claim per `(ai_run_id, retry_epoch)`** (Refinement A below).
- Executes Stage 3 citation membership, source provenance, and documentary-role verification against Checkpoint #1.
- Assembles canonical `PedagogicalPlanContent v1.0` (injecting authoritative `planned_minutes`, verifying 3-class `learning_objectives`, deriving `requires_evaluation_guide_review`).
- Executes Stage 4 deterministic pedagogical/domain validation (ADR-06).
- Performs Refinement B live curriculum & amendment authorization revalidation inside the final fenced transaction under corrected PostgreSQL lock modes (Refinement B below).
- Persists `session_template_versions` (`vN+1`, `draft`), `ai_run_sources`, `ai_run_outputs`, `ai_runs`, `background_jobs`, `ai_run_events`, and `audit_events` atomically and idempotently.

### 2.3 Python AI Engine (`services/ai-engine`)

- Exposes dedicated **`POST /workflows/plan`** streaming typed NDJSON **`frame_schema_version = "1.1"`** (leaving Ticket 06 `POST /workflows/execute` and `source_grounding_check` v1.0 100% untouched).
- Executes provider-neutral LangGraph logic consuming `registry.require(ModelCapability.STRUCTURED_GENERATION)` (never importing vendor adapters directly).
- Builds French planning prompts from the server-authorized context supplied by Node (wrapping retrieved chunks and Formateur inputs in untrusted-data delimiters).
- Enforces Pydantic v2 `PedagogicalPlanOutput v1.0` structural validation and captures exact provider/model provenance including `served_model` in graph state & Checkpoint #2.
- Executes single-pass `"generate"` or `"repair"` execution modes directed by Node's durable repair claim — never maintaining in-memory repair counters.
- Holds **zero** database credentials and performs **zero** authorization decisions, retrieval, citation membership verification, or pedagogical business-rule validation.

---

## 3. Five-Stage Separation & Handling of Validation Outcomes

Preserve five strictly decoupled execution stages — **Stage 3 and Stage 4 failures are never routed back into Stage 2 schema repair**:

- **Stage 1 (Node):** Live authorization, 5-tuple `EmbeddingIdentity` check, 4-pass role-partitioned retrieval, deterministic official-grounding sufficiency check, and Checkpoint #1 commit.
- **Stage 2 (Python + Node durable claim):** Provider-neutral structured generation + Pydantic v2 `PedagogicalPlanOutput v1.0` structural validation, with at most **1** durable epoch-scoped schema repair.
- **Stage 3 (Node):** Citation membership (`retrieved_chunk` via `verifyRetrievedChunkCitations` + `structured_baseline` via Checkpoint #1 `baseline_ref` map), source provenance resolution, and documentary-role alignment (`pdm` / `guide_pedagogique` / `guide_evaluation` / `instructor_defined`).
- **Stage 4 (Node — ADR-06):** Canonical `PedagogicalPlanContent v1.0` assembly + deterministic pedagogical/domain validation.
- **Stage 5 (Node):** Refinement B live authorization revalidation + atomic fenced transactional persistence.

### 3.1 Strict Separation: `ai_runs.status` vs `session_template_versions.status` vs `validation_report`

Never conflate these three independent states:

- **`ai_runs.status`:** Execution outcome (`queued` | `running` | `succeeded` | `needs_review` | `failed`). Per `0011_ai_run_infrastructure.sql:98-107`, `succeeded` and `needs_review` are immutable terminal states (not manually retryable via `retryAiRun`); `failed` is the only terminal state eligible for explicit manual Formateur retry (`failed -> queued` with `retry_epoch + 1`). For `pedagogical_plan_generation`, `needs_review` means generation and Stage 3 provenance verification completed without integrity or authorization violations and a draft was persisted, but Formateur attention is required because of review warnings and/or fixable Stage 4 blocking draft issues.
- **`session_template_versions.status`:** Plan lifecycle state (`draft` | `in_review` | `approved` | `rejected` | `archived`). Every newly persisted AI plan starts as `draft`.
- **`validation_report`:** Structured deterministic Stage 4 findings (blocking issues + review warnings) bound to `validated_revision_id`.

### 3.2 Unified Policy: Stage 3 Citation Rejections vs Fixable Stage 4 Issues (Aligned with ADR-04 §9)

#### Definition & Boundary of a Stage 3 Citation Rejection

A **Stage 3 citation rejection** occurs in Node when a syntactically valid `PlanSourceCitation` inside a schema-valid `PedagogicalPlanOutput v1.0` violates server-side citation membership, authoritative provenance, or documentary-role integrity against Checkpoint #1's frozen authorized context:

- Unknown or fabricated `chunk_id` absent from Checkpoint #1's retrieved chunk map (`CHUNK_NOT_IN_RETRIEVED_SET`);
- Unknown or fabricated `baseline_ref` absent from Checkpoint #1's server-issued baseline map (`BASELINE_REF_NOT_FOUND`);
- Out-of-subject or provenance-mismatched chunk citation (`OUT_OF_SUBJECT_SCOPE`, `CHUNK_PROVENANCE_MISMATCH`);
- Official-layer claim (`official_requirement`, `pedagogical_guidance`, or `evaluation_guidance`) grounded in a non-official source (`origin != 'official'`, e.g., `instructor_defined` enrichment, competency, or criterion) (`OFFICIAL_CLAIM_REQUIRES_OFFICIAL_ORIGIN`, taking precedence over documentary-role mismatch per **ADR-06 Decision 2**);
- Any other documentary-role mismatch between `claim_type` and the resolved source's `document_category`/`origin` or typed `structured_baseline` entry (`DOCUMENT_CATEGORY_ROLE_MISMATCH`; exact 1-to-1 matrix defined in **ADR-06 Decision 2**);
- Empty/invalid citation claim (`INVALID_LOCATION_REFERENCE`);
- Proposed `retrieved_chunk` citation emitted when Checkpoint #1 contains zero retrieved chunks (`retrievedChunks.size === 0`, e.g., on an ADR-03 structured-baseline-only fallback run) (`INSUFFICIENT_EVIDENCE_SOURCE_NOT_FOUND`, per `citation-verifier.ts:360-372`).

**Distinction from run-level evidence-sufficiency failure (`SOURCE_NOT_FOUND`, zero citations to reject):** `INSUFFICIENT_EVIDENCE_SOURCE_NOT_FOUND` is strictly a *per-citation* Stage 3 rejection that exists only when the model actually proposed a `retrieved_chunk` citation against an empty retrieved chunk set. When **no** citation reference exists to reject — either at **Stage 1** when official grounding is insufficient (`PDM_STRUCTURED_BASELINE_AVAILABLE === false` and `pdm` retrieval empty; ADR-03 §3.2/§5), or if a schema-valid output proposes `source_references = []` — Node **never** fabricates a synthetic `RejectedAiCitation` entry (`ai_runs.rejected_citations_json` stays `[]`). Stage 1 insufficiency fails closed before invoking Python with `ai_runs.status = 'failed'`, `error_code = 'SOURCE_NOT_FOUND'`, `background_jobs.status = 'failed'`, zero plan/source/output persistence, and run-level `ai_run_events` (`run_failed`) + `ai_runs.warnings_json` + `audit_events` (`ai_run_lifecycle`, `lifecycle = 'failed'`). When `source_references = []` after a valid Stage 1 (with no dangling `supporting_citation_ids`), behavior is governed by **ADR-06 Decision 1** (Option 3: traceability deficiency handled via `citationCoverage = "none"`, zero `ai_run_sources`, strict objective classification downgrade, `NO_MODEL_CITATIONS_PROVIDED` warning, and `ai_runs.status = 'needs_review'`, strictly distinct from Stage 3 citation-integrity rejections and Stage 4 blocking errors).

Stage 3 citation rejections are strictly distinct from four other categories:

1. **Stage 2 Python output-schema failures:** Malformed JSON, wrong types, unexpected fields, length/enum violations, or invalid `PlanSourceCitation` XOR shape caught by Pydantic v2 — the **only** class eligible for Python's 1-attempt durable schema repair.
2. **Stage 4 fixable blocking draft issues:** Deterministic pedagogical/domain violations on a citation-verified canonical plan that a Formateur can edit and fix (e.g., activity duration sum mismatch against `planned_minutes`, authoritative PDM duration mismatch, unknown curriculum codes, or assessment method conflicts; full Tier 1–3 catalog defined in **ADR-06 Decision 3**).
3. **Review warnings:** Non-blocking transparency flags where no provenance or authorization boundary was broken (e.g., `STRUCTURED_OUTPUT_REPAIRED`, `PDM_RETRIEVAL_NOT_FOUND` with valid structured baseline, `GUIDE_PEDAGOGIQUE_NOT_AVAILABLE`, `GUIDE_EVALUATION_NOT_AVAILABLE`, `ENRICHMENT_NOT_INDEXED_YET`, `RESOURCE_FEASIBILITY_UNVERIFIED`, `NO_MODEL_CITATIONS_PROVIDED`).
4. **Transient service/provider/DB failures:** Infrastructure timeouts, HTTP 429/5xx, incomplete streams, or worker lease expiry on §8's explicit transient allowlist, eligible for bounded automatic BullMQ retry.

#### Policy for Stage 3 Citation Rejections (and Stage 5 Authorization Drift / Non-Fixable Stage 4 Integrity Failures)

When Stage 3 rejects **any** citation on `pedagogical_plan_generation` (or Stage 5 detects live curriculum/enrichment authorization drift, or Stage 4 detects a Tier 1 non-fixable structural integrity failure per **ADR-06 Decision 3**):

- **No plan persisted:** **Do NOT insert a `session_template_versions` row**, and **do NOT insert `ai_run_sources` or `ai_run_outputs` rows** for the failed epoch. All existing draft and approved plan versions remain completely untouched.
- **No Python repair:** Stage 3 failures are **never** routed back to Python for repair. Python's bounded repair exists solely for Stage 2 syntactic/structural schema errors (`StructuredOutputValidationError`); asking the LLM to retry after citation rejection would breach the credential-free Node/Python boundary and enable citation guessing or laundering of unsupported/enrichment claims into accepted IDs.
- **Run status & retry rules:** Finalize cleanly as `ai_runs.status = 'failed'` with `error_code = 'CITATION_VERIFICATION_FAILED'` (for Stage 3 citation rejections), `'PLAN_INTEGRITY_FAILED'` (for Stage 4 Tier 1 non-fixable structural integrity failures and Stage 5 run-integrity/snapshot/provenance errors `IP501`/`IP503`/`IP504`/`IP507`), or `'STALE_AUTHORIZATION_CONTEXT'` / `'CURRICULUM_NOT_APPROVED'` (for Stage 5 authorization drift `IP505`/`IP506`), and `background_jobs.status = 'failed'` (`last_error = error_code`). **Zero automatic BullMQ retries** occur (excluded from §8's transient allowlist). Explicit **manual Formateur retry** (`POST /api/ai/runs/:runId/retry` → `failed -> queued`, `retry_epoch + 1`) remains allowed — re-checking live authorization, approved curriculum, index readiness, and single-active-run exclusivity, and executing a fresh live retrieval pass in the new epoch.
- **C2 Conflict 1 Two-Transaction Stage 5 Failure Separation (Accepted — Closed, 2026-12-04):**
  - **TX 1 (Stage 5 Persistence TX, zero nested `SAVEPOINT`s):** Locks `background_jobs (FOR UPDATE)` → `ai_runs (FOR UPDATE)` → invokes `ipa_internal.lock_and_verify_plan_stage5_context(p_job_id, p_run_id, p_retry_epoch, p_lease_token, p_cited_amendment_ids)` (`RETURNS void`). Any failure raises a custom 5-character `SQLSTATE` (`IP501`–`IP507`), immediately aborting TX 1 (`25P02`) and forcing full `ROLLBACK` so every acquired lock (including partial domain locks) is released, zero version numbers are consumed, and zero Stage 5 writes occur.
  - **Category A — Lease ownership loss (`IP502` / `STAGE5_LEASE_LOST` or `LeaseLostError`):** Returned as `{ outcome: "lease_lost" }`. Worker **must not** open TX 2 and **must not** touch a newer lease holder's or advanced epoch's state.
  - **Category B — Valid-lease integrity/snapshot/provenance/authorization failures (`IP501`, `IP503`–`IP507`):** Only after TX 1 rolls back, Worker opens **TX 2 (Fenced Terminal Failure TX)** locking only `background_jobs (FOR UPDATE)` → `ai_runs (FOR UPDATE)`, re-verifying `job.status === 'running'`, `job.leaseToken === leaseToken`, `job.leaseExpiresAt > clock_timestamp()`, job-to-run linkage, and `run.status === 'running' && run.retryEpoch === retryEpoch` before recording `failed` (`PLAN_INTEGRITY_FAILED` / `STALE_AUTHORIZATION_CONTEXT` / `CURRICULUM_NOT_APPROVED`). If lease ownership changed between TX 1 rollback and TX 2 lock acquisition, TX 2 writes nothing and returns `{ outcome: "lease_lost" }`.
  - **Checkpoint #2 binding (`model_output_validated`):** Stage 2 persists immutable Checkpoint #2 (`model_output_validated`) for `(run_id, retry_epoch)` containing the validated `source_references`; exact JSONB path must be frozen consistently across Node/Python contracts and Migration `0013` before implementation *(implementation prerequisite — not yet implemented)*.
- **Rejection evidence & audit trail without persisting an untrusted plan:** Rejected citations are recorded **exclusively** in rejection/audit records — they never enter `ai_run_sources` (which stores verified sources only) or any trusted plan provenance. Inside the fenced terminal failure transaction (locking `background_jobs` → `ai_runs`), persist:
  1. Every rejected citation (`retryEpoch`, reference identifiers, `claim`, `reason`, `detail`) in `ai_runs.rejected_citations_json` (for immediate inspection on the failed run; note that `ai-runs-service.ts:318` resets this column to `[]` if the Formateur later triggers `retry_epoch + 1`),
  2. One deduped append-only `ai_run_events` row per rejected citation (`event = 'citation_rejected'`) plus a terminal `event = 'run_failed'` summarizing `errorCode` and `rejectedCitationsCount` (permanently retained per `retry_epoch` by `ai_run_events_no_update`, surviving any later manual retry),
  3. `ai_runs.warnings_json` (`UNVERIFIED_SOURCE_REFERENCE_REJECTED` plus any prior epoch warnings), clear French `error_message`, provider/model/prompt/schema metadata, and an append-only `audit_events` record (`action = 'ai_run_lifecycle'`, `lifecycle = 'failed'`, `errorCode`).
- **Ticket 06 `source_grounding_check` v1.0 compatibility preserved:** Ticket 06's read-only diagnostic workflow (`POST /workflows/execute`, `frame_schema_version = "1.0"`, `verifyModelCitations` in `ai-worker-service.ts:1180-1371`) produces no `session_template_versions` artefact and intentionally continues reporting mixed/invalid diagnostic citations as `needs_review` with verified citations separated from `rejected_citations_json`. The fail-closed Stage 3 policy applies specifically to artefact-producing `pedagogical_plan_generation` v1.1 so no untrusted pedagogical plan is ever persisted.

#### Policy for Fixable Stage 4 Blocking Issues & Review Warnings

When Stages 1, 2, and 3 **all** succeed cleanly, canonical assembly succeeds, and Stage 4 detects only fixable domain/pedagogical issues and/or review warnings (e.g., activity durations do not sum to `planned_minutes`, `RESOURCE_FEASIBILITY_UNVERIFIED`, or missing `guide_pedagogique`/`guide_evaluation` warnings):

- Inside **one atomic fenced PostgreSQL transaction** (Stage 5, after Refinement B live authorization revalidation), the worker persists the new `session_template_versions` row (`vN+1`, `status = 'draft'`) with its complete `validation_report_json` bound to `validated_revision_id`, persists verified `ai_run_sources` and `ai_run_outputs`, marks `ai_runs.status = 'needs_review'` (immutable terminal run state — no `retryAiRun`) and `background_jobs.status = 'completed'`, and emits `ai_run_events` + `audit_events`.
- Explicit Formateur approval remains **hard-blocked** until every blocking issue in `validation_report_json` is resolved via Formateur draft edits (rotating `revision_id` and passing synchronous deterministic revalidation) or a new regeneration run.

#### Concrete Routing Examples

1. **Example A — Stage 3 citation references a `chunk_id` absent from Checkpoint #1:** Python returns a schema-valid `PedagogicalPlanOutput v1.0` containing a `retrieved_chunk` citation whose `chunk_id` is not in Checkpoint #1's frozen chunk map. Node's Stage 3 verifier rejects it with `CHUNK_NOT_IN_RETRIEVED_SET`. Node does **not** invoke Python repair, does **not** run Stage 4/plan persistence, inserts zero rows into `session_template_versions` / `ai_run_sources` / `ai_run_outputs`, leaves all pre-existing drafts and approved plans untouched, logs `citation_rejected` + `run_failed` in `ai_run_events`, writes the rejection to `ai_runs.rejected_citations_json`, sets `ai_runs.status = 'failed'` (`error_code = 'CITATION_VERIFICATION_FAILED'`) and `background_jobs.status = 'failed'`, and performs zero automatic BullMQ retries. The Formateur can inspect the exact rejected citation and explicitly trigger a manual retry (`retry_epoch + 1`) or edit/author a plan manually.
2. **Example B — Stage 4 detects a fixable domain issue:** Python returns a schema-valid `PedagogicalPlanOutput v1.0`, and every citation passes Node's Stage 3 membership, provenance, and documentary-role checks against Checkpoint #1. Node injects `planned_minutes = 120` from `session_templates`, assembles canonical `PedagogicalPlanContent v1.0`, and Stage 4 deterministic validation finds `sum(activities[].duration_minutes) = 105` (`≠ 120`). Node does **not** invoke Python repair; after Stage 5 live authorization revalidation, Node atomically persists `session_template_versions` (`vN+1`, `status = 'draft'`) with `validation_report_json` flagging the blocking duration mismatch, persists verified `ai_run_sources` and `ai_run_outputs`, sets `ai_runs.status = 'needs_review'` and `background_jobs.status = 'completed'`, and hard-blocks approval until the Formateur adjusts activity timings (triggering synchronous revalidation on the new `revision_id`) or starts a fresh regeneration run.

---

## 4. Mandatory Refinement A — Durable One-Repair-Per-Epoch Invariant

**Invariant:** At most **one** schema-repair provider invocation per `(ai_run_id, retry_epoch)` across all worker executions, leases, BullMQ retries, and process restarts. **Never** tracked via an in-memory Python counter.

### Two-Phase Node-Coordinated Durable Claim Mechanism

1. **Initial pass (`POST /workflows/plan`, `mode = "generate"`):**
   - Python executes `build_prompt_context` → `invoke_model`.
   - If Pydantic validation passes → Python emits **Checkpoint `model_output_validated` (`checkpoint_order = 3`)** and streams `ResultFrame(status="success")`.
   - If `StructuredOutputValidationError` occurs → Python does **not** invoke repair inline; it returns `ResultFrame(status="failed", error_code="SCHEMA_VALIDATION_REPAIRABLE", data={"raw_output": ..., "validation_error": ...})`.
2. **Atomic PostgreSQL repair claim (Node worker):**
   - **Pre-repair-claim availability check (distinct from the final repair-dispatch decision below):** When `mode = "generate"` returns `SCHEMA_VALIDATION_REPAIRABLE` and no repair claim (`schema_repair_claimed`) exists for the current `retry_epoch`, Node evaluates effective AI availability **before inserting the repair claim**. If AI is effectively disabled: do not commit `schema_repair_claimed`, do not issue a repair request, and defer through the existing fenced lease-release mechanism (`running -> queued`). Checkpoint #1 and the unused repair allowance are preserved. The already-incremented `background_jobs.attempts` value is preserved and never decremented or reset; the next worker job claim increments it according to existing Ticket 06 semantics. A Python engine-side `AI_DISABLED` returned in `mode = "generate"` is eligible for this same pre-repair-claim deferral. An existing repair claim without Checkpoint #3 is governed by §4.3 and is not an ordinary deferral.
   - If AI is effectively enabled, proceed with the existing fenced PostgreSQL repair-claim transaction: inside a fenced PostgreSQL transaction verifying `background_jobs.status = 'running' AND lease_token = leaseToken`, Node attempts to claim the epoch's single repair slot by inserting:
     `ai_run_checkpoints (run_id, retry_epoch, checkpoint_key = 'schema_repair_claimed', checkpoint_order = 2, state_json = { raw_output, validation_error, claimed_by_attempt }) ON CONFLICT (run_id, retry_epoch, checkpoint_key) DO NOTHING RETURNING id`
     *(protected by existing `UNIQUE (run_id, retry_epoch, checkpoint_key)` and `BEFORE UPDATE` immutability trigger `ai_run_checkpoints_no_update` in `0011_ai_run_infrastructure.sql:143-157`)*.
   - **If 0 rows returned (already claimed in this `retry_epoch`):** Terminate run immediately as `failed` (`SCHEMA_VALIDATION_FAILED`) — zero second repair call is possible.
   - **If 1 row returned (claim committed):** the repair claim is durably committed and the epoch's single repair allowance is permanently consumed (§4.3). Node then makes a **separate, final** repair-dispatch decision (distinct from the pre-repair-claim availability check above) using a sequential evaluation:
      1. If the static Node `AI_ENABLED` flag is `false`, the result is OFF without a Health request (existing short-circuit preserved).
      2. Otherwise complete the Python AI Engine Health check first.
      3. Then perform a fresh, uncached PostgreSQL read of `ai_runtime_settings.ai_enabled`.
      4. Evaluate effective AI availability from these sequential results. `Promise.all` is not used for this final sequence, and the existing availability helper used by Ticket 06/07 workflows and the Outbox publisher is not changed or redefined.
      5. No other awaited worker operation is placed between the completed final evaluation and the repair-dispatch decision.
   - **If effectively OFF:** do not send the repair HTTP request, do not requeue the job, and do not create a new `job_outbox` row for this terminal outcome. Fail the current run and job with `SCHEMA_VALIDATION_FAILED`, and include the applicable `disableReasons` in the `run_failed` event.
   - **If effectively ON:** dispatch `POST /workflows/plan` with `mode = "repair"` supplying `raw_output`, `validation_error`, and the frozen Checkpoint #1 context. This is a **best-effort decision-point guarantee**, not a strict dispatch or cancellation guarantee: if the Kill Switch changes from ON to OFF after the final ON decision, an already-authorized request may still be dispatched or processed.
   - If repair succeeds → Python emits **Checkpoint #3 (`model_output_validated`, `checkpoint_order = 3`)** with `RunWarning(code="STRUCTURED_OUTPUT_REPAIRED", requires_instructor_review=True)` and streams `ResultFrame(status="needs_review")`.
   - If repair fails (Pydantic or provider error) → Node terminates the run immediately as `failed` (`SCHEMA_VALIDATION_FAILED` or exact error code) without auto-retrying repair. If Python returns engine-side `AI_DISABLED` in `mode = "repair"` after `schema_repair_claimed` has committed, the current `retry_epoch` terminates as `failed` with final error code `SCHEMA_VALIDATION_FAILED` (never `AI_DISABLED`), the `run_failed` event includes `disableReasons: ["env_engine_disabled"]`, and no automatic retry, requeue, or new `job_outbox` row is allowed for this outcome.
3. **Conservative crash / lost-response policy:**
   - Once `schema_repair_claimed` commits in PostgreSQL, the epoch's single repair allowance is **permanently consumed** — even if the worker crashes before the HTTP repair request leaves Node or if the provider times out during repair.
   - On any restart/replay within the same `retry_epoch`, seeing `schema_repair_claimed` without a subsequent `model_output_validated` checkpoint causes Node to terminate cleanly as `failed` (`SCHEMA_VALIDATION_FAILED`) rather than risking a second repair call.
   - Only an explicit manual Formateur retry creates `retry_epoch + 1`, which receives a fresh repair allowance.

---

## 5. Mandatory Refinement B — Corrected PostgreSQL Lock Modes & Concurrency Proof

### Why `FOR KEY SHARE` was rejected

In PostgreSQL, `FOR KEY SHARE` conflicts only with `FOR UPDATE` (and `DELETE` / key updates) — it does **not** conflict with `FOR NO KEY UPDATE`, which is the lock acquired by `UPDATE` statements touching non-key columns such as `curriculum_versions.status`, `instructor_amendments.superseded_by_id`, or `amendment_version_compatibilities.revoked_at`. Using `FOR KEY SHARE` would allow concurrent authorization state mutations to interleave with plan persistence.

### Verified Lock Modes & Global Lock Hierarchy

Use **`FOR SHARE`** (which in PostgreSQL strictly conflicts with both `FOR UPDATE` and `FOR NO KEY UPDATE`, while remaining compatible with concurrent `FOR SHARE` readers) on authorization parent rows, combined with the verified existing `subjects FOR UPDATE` serialization root of Tickets 04–05:

**Global lock acquisition order for all Ticket 08 transactions:**
`background_jobs` → `ai_runs` → `subjects` → `curriculum_versions` → `instructor_amendments` → `amendment_version_compatibilities` → `session_templates` → `session_template_versions`

| Transaction Path | Exact Locks Acquired (in Order) | Concurrency Guarantee |
|---|---|---|
| **Ticket 04/05 `approveCurriculumVersion` (existing, `curriculum-service.ts:1020-1165`)** | `subjects (FOR UPDATE)` → `curriculum_versions (FOR UPDATE)` → reads `session_templates` / inserts `curriculum_re_review_flags` | Mutually exclusive with every `subjects (FOR SHARE)` / `subjects (FOR UPDATE)` holder. Never locks `background_jobs` or `ai_runs`. |
| **Ticket 05 `approveAmendment` / `confirmAmendmentCompatibility` (existing, `amendment-service.ts:632-692, 863-886`)** | `subjects (FOR UPDATE)` → `instructor_amendments (FOR UPDATE)` → `curriculum_versions (FOR UPDATE)` | Serialized at `subjects (FOR UPDATE)` before touching any child row, so its child order (`instructor_amendments` before `curriculum_versions`) can **never** overlap or deadlock with `approveCurriculumVersion` or Ticket 08 transactions! |
| **Ticket 05 `revokeAmendmentCompatibility` (existing, `amendment-service.ts:1027-1057`)** | `subjects (FOR UPDATE)` → `amendment_version_compatibilities (FOR UPDATE)` | Serialized at `subjects (FOR UPDATE)` — strictly mutually exclusive with Ticket 08's `subjects (FOR SHARE)` final commit! |
| **Ticket 06 `reapExpiredLeases` & worker claim (existing, `ai-worker-service.ts:208-233, 638-660`)** | `background_jobs (FOR UPDATE [SKIP LOCKED])` → `ai_runs (FOR UPDATE)` | Strictly ascending prefix of global order. |
| **Ticket 08 API `createPlanRun` (proposed)** | `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` → `INSERT` new `ai_runs`/`background_jobs`/`job_outbox` | Inserts fresh rows only (no lock on existing jobs/runs); blocks concurrent supersession while verifying approved curriculum & active-run exclusivity. |
| **Ticket 08 API `retryAiRun` for plan runs (proposed)** | `ai_runs (FOR UPDATE)` → `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` → `INSERT` new epoch `background_jobs`/`job_outbox` | Strictly ascending (`ai_runs` before `subjects`); prevents retrying against superseded curriculum or alongside another active run. |
| **Ticket 08 API template/draft edit & plan approval (proposed)** | `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` → `session_template_versions (FOR UPDATE, ordered by id ASC)` | Strictly ascending; allows concurrent edits/approvals across different templates in the same subject while blocking concurrent curriculum supersession. |
| **Ticket 08 Worker final commit (proposed)** | `background_jobs (FOR UPDATE)` → `ai_runs (FOR UPDATE)` → **`ipa_internal.lock_and_verify_plan_stage5_context(...)`** acquiring `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `instructor_amendments (FOR SHARE, ordered by id ASC)` → `amendment_version_compatibilities (FOR SHARE, ordered by id ASC)` → `session_templates (FOR UPDATE)` → `INSERT session_template_versions` | Strictly ascending; helper derives all domain IDs and complete amendment/compatibility sets from fenced `ai_runs` + immutable Checkpoint #1, enforces all 5 domain locks in hardcoded order while keeping `ipa_worker` `SELECT`-only on all 5 tables, and raises `IP501`–`IP507` (forcing TX 1 `ROLLBACK`) on any failure! |

**Deadlock-freedom proof:** Every existing Ticket 04/05 writer acquires `subjects (FOR UPDATE)` as its first lock and never acquires `background_jobs` or `ai_runs`. Every Ticket 08 transaction that acquires `subjects` acquires `background_jobs`/`ai_runs` strictly *before* `subjects` (if needed) and acquires child tables strictly *after* `subjects` in ascending order (`id ASC` for multi-row locks). Because `subjects (FOR UPDATE)` is mutually exclusive with both `subjects (FOR UPDATE)` and `subjects (FOR SHARE)`, no two transactions with differing child-table orders (specifically Ticket 05's `amendment-service.ts`) can hold child locks simultaneously — eliminating any possible wait-for cycle.

---

## 6. Mandatory Refinement C — Model Invocation vs Plan Persistence Idempotency

Explicitly distinguish two separate guarantees:

1. **Plan persistence idempotency (strictly at-most-once per epoch):** Guaranteed at the database level via partial unique index `UNIQUE (ai_run_id, ai_run_retry_epoch) WHERE ai_run_id IS NOT NULL` on `session_template_versions` plus fenced `lease_token` verification inside the Stage 5 commit transaction. A duplicate worker replay or duplicate model call can **never** create a duplicate `session_template_versions` row.
2. **External model invocation (honestly at-least-once on ambiguous failures):** Do **not** claim exactly-once provider invocation. None of the existing HTTP provider adapters (`ollama_adapter.py`, `openai_adapter.py`, `gemini_adapter.py`, `anthropic_adapter.py`, `openrouter_adapter.py`) currently implement provider-side idempotency keys, and after a network timeout, connection reset, or incomplete stream, an upstream local or cloud provider may have completed generation even though the worker received no response.
   - **Mitigation:** Committing Checkpoint #2 (`model_output_validated`) immediately upon receiving a valid response prevents redundant re-invocation on any failure *after* generation (including Kill Switch deferral or DB hiccups); transient auto-retries before Checkpoint #2 accept bounded at-least-once invocation risk (capped by `background_jobs.max_attempts`, with associated latency/cloud-cost risk documented transparently), while repair invocations remain strictly capped at 1 per epoch (Refinement A).

---

## 7. Kill Switch Deferral Across All Checkpoints

Apply Ticket 06 D-16 deferral at the eligible boundaries described below, **except that no ordinary Kill Switch deferral is permitted between the committed repair claim and Checkpoint #3**. In this section: **worker job claim** is the `background_jobs` transition from `queued` to `running`, which increments `attempts`; **repair claim** is the committed `schema_repair_claimed` checkpoint for the current `retry_epoch`; **Checkpoint #3** is `model_output_validated`.

- **Before the worker job claim:** If AI is disabled, the job remains `queued`; no worker execution attempt has been consumed and `background_jobs.attempts` remains unchanged; the run is not marked `failed`. A pending dispatch is ensured without violating the one-pending-`job_outbox`-row-per-job constraint: a new row is inserted only when no pending row already exists and the existing constraints permit it.
- **After the worker job claim and before the repair claim** (including after Checkpoint #1 `context_snapshot_assembled` and before the generate request; after a repairable generate response but before the repair-claim transaction commits; and when Python returns engine-side `AI_DISABLED` in `mode = "generate"`): If the pre-repair-claim availability check (or the engine) determines AI is disabled, do not continue to Python and do not commit `schema_repair_claimed`. Release the fenced lease through the existing `running -> queued` deferral path, preserving Checkpoint #1 and the unused repair allowance. The already-incremented `attempts` value is preserved and never decremented or reset; the next worker job claim increments it under existing Ticket 06 semantics. A new pending `job_outbox` row is created only if the unique pending-row constraint permits it; an existing pending row is not duplicated.
- **After the repair claim and before Checkpoint #3:** no Kill Switch deferral is permitted. Apply the sequential final check in §4.2. Effective OFF at the final decision point and engine-side `AI_DISABLED` in `mode = "repair"` terminate the current `retry_epoch` as `failed` with `SCHEMA_VALIDATION_FAILED` and the applicable `disableReasons`. Any other repair-path failure follows §4.2's error-code rule. No repair request may be automatically replayed within the same `retry_epoch`.
  - A crash or lease loss may still trigger the existing Ticket 06 lease-reaper redelivery behavior while `attempts` remain below `max_attempts`. However, the redelivered worker must detect the committed `schema_repair_claimed` checkpoint without Checkpoint #3 and terminate the same `retry_epoch` under §4.3 without issuing another repair request. If the reaper reaches `max_attempts`, the existing `WORKER_LEASE_EXPIRED` terminal outcome is preserved.
  - No ordinary Kill Switch deferral or transient-error requeue is permitted in this interval. A Kill Switch transition to OFF after the final ON decision remains within the documented best-effort boundary: an already-authorized request may still be dispatched or processed.
- **After Checkpoint #3 (`model_output_validated`, produced by either the generate path or the repair path):** If AI is disabled, stop further workflow steps immediately — do **not** execute Stage 3, Stage 4, or Stage 5 persistence while AI is disabled; release lease safely `running -> queued`; do **not** mark the run `failed`; preserve Checkpoint #3 (`validated_output`, `served_model`, `warnings`). The already-incremented `background_jobs.attempts` value is preserved and never decremented or reset during deferral or recovery; the next worker job claim increments it under existing Ticket 06 semantics.
- **On AI re-enablement:** Outbox sweep re-dispatches the queued job; the worker resumes directly from the latest committed checkpoint (skipping LLM re-invocation when Checkpoint #3 exists) and **re-runs live authorization checks** (`curriculum_versions.status = 'approved'` and live enrichment authorization) before executing Stage 3/4 and inside Stage 5 final commit. Frozen checkpoints never bypass current authorization. A replay that discovers a committed `schema_repair_claimed` checkpoint without Checkpoint #3 is not resumed: it terminates under §4.3 and never issues another repair request within the same `retry_epoch`.

---

## 8. Transient-Only Automatic Retry Allowlist & Rate-Limit Policy

BullMQ `max_attempts` auto-retries apply **exclusively** to an explicit allowlist of transient infrastructure/provider failures; deterministic failures terminate immediately as `failed` without wasting attempts or multiplying bounded schema repair.

| Classification | Exact Error Codes | Behavior |
|---|---|---|
| **Auto-retryable (transient allowlist)** | `AI_ENGINE_UNREACHABLE`, `AI_RUN_TIMEOUT`, `AI_PROVIDER_TIMEOUT`, `AI_PROVIDER_UNAVAILABLE`, `AI_PROVIDER_RATE_LIMITED` *(proposed for HTTP 429)*, `AI_ENGINE_INCOMPLETE_STREAM`, `WORKER_LEASE_EXPIRED`, transient HTTP 5xx / network connection reset | Requeue (`queued`) up to `background_jobs.max_attempts` resuming from latest safe checkpoint (CP #1 or CP #3), **only before `schema_repair_claimed` commits or after Checkpoint #3 (`model_output_validated`) commits**. After `schema_repair_claimed` commits and before Checkpoint #3 commits, **worker-level transient-error requeue and automatic repair HTTP request replay within the same `retry_epoch` are prohibited**: any repair-path transient failure terminates the current `retry_epoch` as `failed` following §4.2's error-code rule (not silently remapped to `SCHEMA_VALIDATION_FAILED`). Existing Ticket 06 **lease-reaper redelivery** following a crash or lease loss remains permitted while `attempts < max_attempts`, provided the redelivered worker inspects durable checkpoints, detects `schema_repair_claimed` without Checkpoint #3, issues no repair HTTP request replay, and terminates the same `retry_epoch` under §4.3 (preserving §4.3's error-code semantics); if the lease reaper reaches `max_attempts`, the existing `WORKER_LEASE_EXPIRED` terminal outcome is preserved. For HTTP 429 (`AI_PROVIDER_RATE_LIMITED`), honor numeric/HTTP-date `Retry-After` clamped to a safe ceiling (e.g., max 60s), falling back to bounded exponential backoff (`min(30s, 2^attempts)`) when `Retry-After` is absent or unparseable. |
| **Kill Switch deferral** (state-qualified) | `AI_DISABLED` / effective AI OFF | Release lease `running -> queued` without failing the run, permitted **only** in these windows: **(a) before the worker claims the job** — job stays `queued`, `background_jobs.attempts` unchanged (the only state in which zero worker execution attempts are consumed); **(b) after the worker job claim and before `schema_repair_claimed` commits** (including Python engine-side `AI_DISABLED` in `mode = "generate"`) — `running -> queued`, Checkpoint #1 preserved, repair allowance unconsumed; **(c) after Checkpoint #3 (`model_output_validated`) commits** — `running -> queued`, Checkpoint #3 preserved, resumption skips completed LLM work and continues with subsequent stages. In (b) and (c) the already-incremented `attempts` is retained, is never decremented or reset, and the next claim increments it again (Ticket 06 semantics). **Excluded from Kill Switch deferral and worker-level requeue:** after `schema_repair_claimed` commits and before Checkpoint #3 commits, no ordinary Kill Switch deferral, worker-level requeue, transient-error requeue, or automatic repair HTTP request replay within the same `retry_epoch` is permitted. Terminal failure outcomes in this interval follow exact per-case rules: (1) effective AI availability OFF at the final repair-dispatch decision terminates the current `retry_epoch` as `failed` with `SCHEMA_VALIDATION_FAILED` and the applicable `disableReasons` in `run_failed` (§4.2); (2) Python engine-side `AI_DISABLED` in `mode = "repair"` after the repair claim terminates the current `retry_epoch` as `failed` with `SCHEMA_VALIDATION_FAILED` and `disableReasons: ["env_engine_disabled"]` in `run_failed` (§4.2); (3) any other repair-path failure terminates the current `retry_epoch` as `failed` following §4.2's error-code rule (not silently remapped to `SCHEMA_VALIDATION_FAILED`); (4) existing Ticket 06 lease-reaper redelivery following a crash or lease loss remains permitted while `attempts < max_attempts`, provided the redelivered worker inspects durable checkpoints, does not treat `schema_repair_claimed` without Checkpoint #3 as an ordinary Kill Switch deferral, issues no repair HTTP request replay, and terminates the same `retry_epoch` under §4.3 (preserving §4.3's error-code semantics); and (5) if the lease reaper reaches `max_attempts`, the existing `WORKER_LEASE_EXPIRED` terminal outcome is preserved. |
| **Non-auto-retryable (immediate terminal `failed`; explicit manual Formateur retry `retry_epoch + 1` remains permitted via `retryAiRun` subject to live preflight checks)** | `SCHEMA_VALIDATION_FAILED` (after durable repair allowance exhausted), `AI_PROVIDER_AUTH_FAILED` (HTTP 401/403), `AI_PROVIDER_MISCONFIGURED`, `UNSUPPORTED_CAPABILITY`, `MOCK_SCENARIO_FORBIDDEN`, `CURRICULUM_NOT_APPROVED`, `SOURCE_INDEX_NOT_READY`, `EMBEDDING_MODEL_MISMATCH`, `SOURCE_NOT_FOUND`, `STALE_AUTHORIZATION_CONTEXT`, `CITATION_VERIFICATION_FAILED`, `PLAN_INTEGRITY_FAILED` *(Stage 4 Tier 1 non-fixable structural integrity failures, ADR-06 Decision 3)* | Immediately transition `ai_runs` and `background_jobs` to `failed` (zero automatic BullMQ retries; zero plan persisted; all pre-existing drafts and approved plan versions preserved untouched). |

---

## 9. Checkpoint, Thread Identity & Active-Run Guard Verification

- **Stable LangGraph thread/run identity:** Scoped deterministically to `(ai_run_id, retry_epoch)` (each manual retry increments `retry_epoch`, starting clean checkpoints without altering prior epoch rows).
- **Checkpoint order per epoch:**
  - `1`: `context_snapshot_assembled` (Node-written immutable full retrieval + structured baseline snapshot)
  - `2` *(conditional, only if initial pass returned `SCHEMA_VALIDATION_REPAIRABLE`)*: `schema_repair_claimed` (Node-written durable repair lock)
  - `3`: `model_output_validated` (validated `PedagogicalPlanOutput v1.0`, `served_model`, `warnings`)
  - `4` *(optional summary)*: `result_assembled`
- **Replay & fencing safety:** All checkpoint writes use `UNIQUE (run_id, retry_epoch, checkpoint_key) ON CONFLICT DO NOTHING`, all event writes use `UNIQUE (run_id, retry_epoch, event_dedupe_key) ON CONFLICT DO NOTHING`, and every write verifies `background_jobs.status = 'running' AND lease_token = leaseToken` so a stale worker whose lease expired can never commit.
- **Three independent idempotency & exclusivity guards:**
  1. **Submission idempotency:** Existing `ai_runs_submission_idempotency_uidx` on `(requested_by, workflow, idempotency_key)`.
  2. **Single active plan run per `session_template`:** Partial unique index `ai_runs_one_active_plan_run_per_template_uidx` on `ai_runs (session_template_id) WHERE workflow = 'pedagogical_plan_generation' AND status IN ('queued', 'running') AND session_template_id IS NOT NULL`. Verified: terminal statuses `succeeded`, `needs_review`, and `failed` are **excluded** from the predicate, so a completed `needs_review` or `failed` run never blocks subsequent regeneration or explicit manual retry. Enforced transactionally on both initial enqueue and `retryAiRun` (never UI-only).
  3. **Epoch-to-plan-version idempotency:** Partial unique index on `session_template_versions (ai_run_id, ai_run_retry_epoch) WHERE ai_run_id IS NOT NULL`.

---

## 10. Alternatives Considered & Rejected

- **Option B — Multiplexed `/workflows/execute` + domain rules in Python (rejected):** Duplicates pedagogical validation between Python (AI runs) and TypeScript (manual draft edits/approvals), pollutes Ticket 06's contract, and blurs Stage 2 schema repair with Stage 3/4 business validation.
- **Option C — Synchronous Express execution (rejected):** Violates `spec4.md` §12.3 and `03-code-standards.md` §5, breaks async `202` UX, and sacrifices checkpointing, bounded retries, and Kill Switch deferral.

---

## 11. Explicitly Deferred Items (Addressed in ADR-06 through ADR-10)

- Exact Stage 4 deterministic rules, fixable-vs-non-fixable finding catalog, objective classification verification rules, and post-edit citation-drift policy (**ADR-06**).
- Exact Formateur API authorization, review/edit/approval endpoints, and error-envelope mappings (**ADR-07** & **ADR-10**).
- Exact regeneration lineage & multi-draft preservation UX (**ADR-08**).
- Exact provenance projection & audit event catalog (**ADR-09**).

---

# ADR-06 — Deterministic Domain Validation, Evidence Sufficiency, and Objective Classification

- **Status:** **Accepted** *(Decisions 1–6 Accepted & Closed — 2026-11-27)*
- **Last Updated:** 2026-11-27
- **Scope:** Deterministic rules and contracts governing evidence sufficiency when `source_references = []`, documentary-role alignment, deterministic canonical plan validation, finding severity classification, authoritative learning-objective classification, validation parity across AI-generated / Formateur-edited / manual plans, and validation-report binding to revisions and approval eligibility.
- **Unchanged Upstream Guarantees:** Preserves ADR-01 through ADR-05, Stage 3 fail-closed citation-integrity verification, Stage 2-only Python schema repair, verified-only `ai_run_sources`, Ticket 06 `source_grounding_check` v1.0 unchanged, and the separation of Formateur enrichment from official curriculum requirements.

## Architectural Distinctions Preserved Throughout ADR-06

1. **Evidence availability** is established deterministically at **Stage 1** (Checkpoint #1 frozen authorized context; insufficient official grounding already fails closed with `SOURCE_NOT_FOUND`).
2. **Explicit citation coverage** is evaluated at **Stage 3** (whether the model emitted citations at all vs `source_references = []`).
3. **Citation membership and provenance** are verified at **Stage 3** (exact membership in Checkpoint #1 + authoritative origin/category/location resolution + documentary-role alignment).
4. **Semantic entailment** is **not** proven by citation membership alone (and is never claimed by automated Stage 3/4 checks).
5. **Deterministic domain validity** is evaluated at **Stage 4** (canonical plan invariants, approved curriculum registries, duration reconciliation, local referential integrity, authoritative objective classification).
6. **Final human authority** rests strictly with the **Formateur** for reviewing, editing, and approving the pedagogical plan.

---

## Decision 1 — Evidence Sufficiency When `source_references = []`

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 3 — Persist as an Uncited Draft with `needs_review`, Strict Corrected Objective Classification, and Mandatory Explicit Review Warnings.**

### 1.1 Exact Applicable Scenario

This decision governs **only** the following exact state:

- **Stage 1 succeeded:** Checkpoint #1 contains frozen, authorized official curriculum context (retrieved official chunks and/or a sufficient, provenance-traceable structured `pdm` baseline).
- **Stage 2 succeeded:** Python returned a schema-valid `PedagogicalPlanOutput v1.0`.
- **`source_references = []`** and **zero dangling `supporting_citation_ids`** exist on `learning_objectives`.
- **Stage 3 received zero proposed citations.**

Under these conditions, the absence of model-emitted citations is a **traceability deficiency**, not automatic proof that the generated plan is factually incorrect or that Stage 1 retrieval failed.

### 1.2 Stage 3 Behavior

When Stage 1 succeeded and `source_references = []`:

1. Stage 3 must **not** classify this case as a citation-integrity violation (`CITATION_VERIFICATION_FAILED`).
2. Stage 3 returns an explicit, structured coverage result:
   - `citationCoverage = "none"`
   - `verifiedSourcesCount = 0`
   - `rejectedCitations = []`
3. Node must **never** fabricate synthetic `RejectedAiCitation` records (`ai_runs.rejected_citations_json` stays `[]`).
4. Node must **never** treat Checkpoint #1's existence as proof that the model explicitly cited or semantically supported its claims.
5. Node persists **zero** `ai_run_sources` rows for this run epoch.

This outcome stays strictly distinct from:
- Any proposed citation referencing a `chunk_id` or `baseline_ref` absent from Checkpoint #1 (`CHUNK_NOT_IN_RETRIEVED_SET`, `BASELINE_REF_NOT_FOUND`, or `INSUFFICIENT_EVIDENCE_SOURCE_NOT_FOUND` when proposing a `retrieved_chunk` against `retrievedChunks.size === 0`);
- Any proposed citation with mismatched provenance, scope, or documentary role (`OUT_OF_SUBJECT_SCOPE`, `CHUNK_PROVENANCE_MISMATCH`, `OFFICIAL_CLAIM_REQUIRES_OFFICIAL_ORIGIN`, `DOCUMENT_CATEGORY_ROLE_MISMATCH`, `INVALID_LOCATION_REFERENCE`);
- A genuine Stage 1 evidence-availability failure (`SOURCE_NOT_FOUND` before LLM invocation).

All existing Stage 3 fail-closed citation-integrity rejection rules (ADR-04 §9, ADR-05 §3.2) remain completely unchanged.

### 1.3 Corrected Authoritative Objective Classification Rules

**Mandatory rule:** **A verified competency code does not, by itself, prove that a learning objective is officially derived from that competency.**

Apply these strict rules:

- **`official_requirement`:** Granted **only** when explicit, verified authoritative support specific to that objective exists. With zero verified citations (`source_references = []`), Node must **never** assign `official_requirement` merely because the objective appears consistent with the official curriculum or references a valid competency code.
- **`officially_derived`:** Granted **only** when official derivation is demonstrated through an explicit, deterministic, documented, and approved mapping rule (exact PDM-backed rules defined in **ADR-06 Decision 4**). Referencing a verified official competency code alone is **insufficient**. Never invent fuzzy semantic matching or infer derivation solely from competency association.
- **`instructor_defined`:** Assigned whenever the objective lacks sufficient verified authoritative support and no approved deterministic derivation rule establishes its official derivation.

**Required downgrade behavior when `source_references = []`:**

- Any model-proposed `official_requirement` (or unsupported `officially_derived`) must be downgraded unless specific verified authoritative support or an approved deterministic derivation rule applies.
- Never promote an objective to `officially_derived` merely because it references a verified competency code; absent an approved deterministic derivation rule, classify it as `instructor_defined`.
- Set `verified_source_refs = []` for every objective lacking verified supporting sources.
- Preserve valid `competency_codes` on the objective **only** after strict Stage 4 validation against the approved `curriculum_version` competency registry.
- Never silently rewrite an objective's `statement` wording or invent source relationships during classification.

### 1.4 Stage 4 Validation & Stage 5 Persistence Behavior

When `source_references = []` and all structural and deterministic Stage 4 rules pass (or produce only fixable Stage 4 findings under ADR-05 §3.2):

- Persist a new `session_template_versions` row (`vN+1`, `status = 'draft'`) with its complete `validation_report_json`.
- Set `ai_runs.status = 'needs_review'` (**never** `succeeded`).
- Persist **zero** `ai_run_sources` rows for the epoch.
- Preserve the original validated model output in `ai_run_outputs` per ADR-02 §2.6 and ADR-05 §3.2.
- Emit review warning `NO_MODEL_CITATIONS_PROVIDED` (`requiresInstructorReview = true`).
- Emit review warning `OBJECTIVE_CLASSIFICATION_DOWNGRADED` (`requiresInstructorReview = true`) whenever one or more objectives were downgraded from their `proposed_classification`.
- **Do not bypass Stage 4 blocking validation rules:** If blocking domain errors exist (or non-fixable Stage 4 structural integrity errors occur), follow ADR-05 §3.2 strictly — the absence of citations never overrides or weakens Stage 4 validation.

### 1.5 Evaluation Guide Warning Discipline (`requires_evaluation_guide_review`)

Node must **not** automatically set `requires_evaluation_guide_review = true` solely because `source_references = []`.

`requires_evaluation_guide_review = true` must reflect an **independently established evaluation condition**, such as:
- The `guide_evaluation` document was not provided (`document_not_provided`) or not retrieved (`source_not_found`, ADR-03 §5);
- Evaluation criteria or evaluation alignment lack required verified evidence under an explicit evaluation rule;
- A specific evaluation-related Stage 4 validation rule requires Formateur review.

If `guide_evaluation` was available in Checkpoint #1 and evaluation fields independently passed validation, zero model citations alone must not falsely imply that the evaluation guide was missing or unverified. Reuse existing warning and validation vocabulary (`GUIDE_EVALUATION_NOT_AVAILABLE`, `NO_MODEL_CITATIONS_PROVIDED`) rather than adding redundant generic flags.

### 1.6 Formateur Review Requirements

The Formateur review UI must prominently display:

> **« Aucune citation explicite fournie par le modèle. »**

And clearly communicate that:
- The plan was generated in the presence of authorized curriculum context,
- The model supplied zero explicit source citations,
- No claim is citation-verified merely because authorized context existed,
- Objectives whose official classification could not be established were downgraded, and
- The Formateur must inspect and correct the plan before approval.

The Formateur may edit and approve the plan **only** after all Stage 4 blocking validation requirements pass, or choose to regenerate the plan. Zero automatic approval is permitted.

---

## Decision 2 — Strict Documentary-Role Alignment Matrix

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Strict 1-to-1 Documentary-Role Partition with Typed Structured Baseline Mapping and `target_section` Excluded from Stage 3 Fail-Closed Role Rejection.**

**Fundamental principle:** Each source category has **one** authoritative documentary role. A source cannot be substituted by another source category merely because its content appears relevant to a different claim type. This is a deterministic server-side Stage 3 enforcement rule, never merely a prompt instruction.

### 2.1 Canonical Documentary-Role Matrix

Stage 3 enforces the following exact compatibility matrix after resolving each proposed `PlanSourceCitation` against Checkpoint #1's frozen authorized snapshot. Every combination not explicitly permitted in this matrix **must be rejected**:

| `claim_type` | Allowed `retrieved_chunk` | Allowed `structured_baseline` |
|---|---|---|
| `official_requirement` | `origin = "official"`, `document_category = "pdm"` | `baseline:module:*`, `baseline:sequence:*`, `baseline:seance:*`, `baseline:objective:*`, `baseline:competency:*` — strictly with `origin = "official"` |
| `pedagogical_guidance` | `origin = "official"`, `document_category = "guide_pedagogique"` | **None** |
| `evaluation_guidance` | `origin = "official"`, `document_category = "guide_evaluation"` | `baseline:criterion:*` — strictly with server-resolved `baselineKind = "criterion"`, authoritative `origin = "official"`, membership in the applicable approved `curriculum_version`, and status as an approved evaluation criterion (never an instructor-defined criterion or criterion-like record) |
| `instructor_enrichment` | `origin = "instructor_defined"`, `document_category = NULL`, `amendment_id != NULL` | **None** |

#### Per-Role Boundaries

1. **`official_requirement`:**
   - *Allowed:* Official `pdm` retrieved chunks; official structured baseline refs of kind `module`, `sequence`, `seance`, `objective`, or `competency` whose server-resolved `origin = "official"`.
   - *Forbidden:* `guide_pedagogique`, `guide_evaluation`, `baseline:criterion:*`, `instructor_defined` enrichment, and any `instructor_defined` competency or other non-official baseline entity.
2. **`pedagogical_guidance`:**
   - *Allowed:* Official retrieved chunks from `guide_pedagogique` **only**.
   - *Forbidden:* `pdm` chunks, `guide_evaluation` chunks, `instructor_defined` enrichment, and **any** `structured_baseline` ref. Even if a `pdm` paragraph discusses a teaching activity or pedagogical method, it cannot be cited as `pedagogical_guidance`.
3. **`evaluation_guidance`:**
   - *Allowed:* Official retrieved chunks from `guide_evaluation`; and `baseline:criterion:*` **only** when all four conditions hold: (a) server-resolved `baselineKind = "criterion"`, (b) server-resolved authoritative `origin = "official"`, (c) membership in the applicable approved `curriculum_version`, and (d) the entry is an approved evaluation criterion (never merely a criterion-like record). Do not implicitly assume all structured evaluation criteria are official.
   - *Forbidden:* `pdm` chunks, `guide_pedagogique` chunks, `instructor_defined` enrichment, any instructor-defined criterion (`origin != "official"`), and non-criterion `structured_baseline` refs.
4. **`instructor_enrichment`:**
   - *Allowed:* Retrieved chunks with `origin = "instructor_defined"`, `document_category = NULL`, and `amendment_id != NULL` **only**.
   - *Forbidden:* Any official retrieved chunk, any official `structured_baseline` ref, or any `structured_baseline` ref presented as `instructor_enrichment`. Instructor enrichment must never be represented as `official_requirement`, `pedagogical_guidance`, or `evaluation_guidance`.

### 2.2 Deterministic Rejection-Code Semantics & Precedence

Stage 3 distinguishes official-authority violations from documentary-role mismatches using explicit precedence:

1. **`OFFICIAL_CLAIM_REQUIRES_OFFICIAL_ORIGIN` (higher precedence for official-layer claims):**
   - Fires whenever `claim_type ∈ { "official_requirement", "pedagogical_guidance", "evaluation_guidance" }` **AND** the resolved source has `origin != "official"`.
   - Takes precedence over `DOCUMENT_CATEGORY_ROLE_MISMATCH` whenever a non-official source is used for an official-layer claim type.
   - *Examples:* `instructor_defined` amendment cited as `official_requirement`, `pedagogical_guidance`, or `evaluation_guidance`; `instructor_defined` competency presented as official structured baseline authority.
2. **`DOCUMENT_CATEGORY_ROLE_MISMATCH`:**
   - Fires for every other incompatibility with the canonical matrix in §2.1.
   - *Examples:* official `guide_pedagogique` or `guide_evaluation` cited as `official_requirement`; official `pdm` cited as `pedagogical_guidance` or `evaluation_guidance`; official `pdm` or official structured baseline cited as `instructor_enrichment`; `baseline:criterion:*` cited as `official_requirement`; `baseline:sequence:*` cited as `evaluation_guidance`; any `structured_baseline` cited as `pedagogical_guidance`; or an `instructor_defined` source cited as `instructor_enrichment` that fails the required `document_category = NULL` / `amendment_id != NULL` metadata contract (after the official-origin authority check).

#### Stable Deterministic Verification Order

Stage 3 must evaluate each proposed citation in this fixed order so rejection codes never depend on incidental implementation ordering:

1. Resolve the citation against Checkpoint #1's frozen snapshot (`retrievedChunks.size === 0` on a `retrieved_chunk` citation → `INSUFFICIENT_EVIDENCE_SOURCE_NOT_FOUND`; missing `chunk_id` → `CHUNK_NOT_IN_RETRIEVED_SET`; missing `baseline_ref` → `BASELINE_REF_NOT_FOUND`).
2. Verify reference membership, source existence, and presence/consistency of required server provenance metadata (fail closed if authoritative metadata is missing or inconsistent; never infer from model-supplied strings or `claim_type`).
3. Resolve authoritative `origin`, `document_category`, `amendment_id`, and `baselineKind` strictly from Checkpoint #1.
4. Apply the official-origin authority check for official-layer claim types (`official_requirement`, `pedagogical_guidance`, `evaluation_guidance` with `origin != "official"` → `OFFICIAL_CLAIM_REQUIRES_OFFICIAL_ORIGIN`).
5. Apply the exact documentary-role compatibility matrix (§2.1 → `DOCUMENT_CATEGORY_ROLE_MISMATCH`).
6. Apply existing scope, provenance consistency, and claim/location validation rules (`OUT_OF_SUBJECT_SCOPE`, `CHUNK_PROVENANCE_MISMATCH`, `INVALID_LOCATION_REFERENCE`).
7. Accept the citation **only** if every check passes.

Existing rejection codes for missing references, out-of-scope sources, and invalid locations remain unchanged.

### 2.3 Typed Structured Baseline Mapping in Checkpoint #1

Checkpoint #1 must preserve authoritative server-issued metadata for every `structured_baseline` entry, resolving at minimum to:

- `baselineKind`: `"module" | "sequence" | "seance" | "objective" | "competency" | "criterion"`
- `origin`: `"official" | "instructor_defined"`
- Authoritative `curriculum_version_id`
- Underlying entity identity (e.g., `moduleId`, `sequenceId`, `seanceId`, `competencyId`, `criterionId`, or baseline objective index/link)
- Associated `curriculum_source_links` provenance required by the baseline snapshot contract

The server — never the model — determines `baselineKind` and `origin`.

- **Official baseline issuance:** Only entities with `origin = "official"` may be issued as official structured baseline references. In particular, `baseline:competency:*` must **never** be issued as an official reference for an `instructor_defined` competency (even though `curriculum_versions` / `competencies` may hold `origin = "instructor_defined"` records from Ticket 04). Never coerce `instructor_defined` origin to `official`; preserve origin metadata across Checkpoint #1 assembly and Stage 3 citation resolution so instructor-defined competencies remain strictly outside official baseline authority.
- **Approved evaluation criteria:** `baseline:criterion:*` is permitted for `evaluation_guidance` **only** when the server resolves `baselineKind = "criterion"`, authoritative `origin = "official"`, membership in the applicable approved `curriculum_version`, and status as an approved `evaluation_criteria` record — never an instructor-defined criterion, never arbitrary criterion-like text, and never relying on an implicit assumption that all structured evaluation criteria are official. If any required metadata is missing or inconsistent, fail closed under existing rejection semantics without inventing redundant rejection codes.
- **Missing or inconsistent metadata:** Fail closed whenever a `structured_baseline` entry cannot be resolved to valid authoritative `baselineKind` and `origin` (using existing fail-closed rejection vocabulary — `BASELINE_REF_NOT_FOUND` for unresolvable keys or `CHUNK_PROVENANCE_MISMATCH` / fail-closed `CITATION_VERIFICATION_FAILED` for corrupted provenance — without adding redundant rejection codes and without ever inferring metadata from the citation string or `claim_type`).

### 2.4 `target_section` Excluded from Stage 3 Role-Rejection

The 8-value `target_section` enum (`objectives`, `competencies`, `methods`, `activities`, `resources`, `safety`, `assessment`, `general`) is:

1. Validated structurally at Stage 2 (Pydantic / Zod);
2. Preserved for UI grouping and justified downstream Stage 4 domain constraints;
3. **Never** used as a rigid `(claim_type, target_section)` Stage 3 fail-closed rejection gate.

Stage 3 documentary authority is governed solely by `claim_type` and resolved source provenance/type, avoiding brittle false-positive failures on legitimate vocational content spanning resources, safety, activities, and assessment across sections.

### 2.5 Prompt Guidance & Fail-Closed Boundaries

- **Prompt mirroring:** The generation prompt states the exact 1-to-1 bucket mapping explicitly (`pdm` / official PDM baseline → `official_requirement`; `guide_pedagogique` → `pedagogical_guidance`; `guide_evaluation` / approved `baseline:criterion:*` → `evaluation_guidance`; `instructor_defined` amendment → `instructor_enrichment`), forbidding the model from choosing `claim_type` by semantic similarity or inventing authoritative source metadata. Prompt instructions are guidance only; Node Stage 3 enforces the matrix authoritatively.
- **Preserved distinctions & fail-closed guarantees:**
  - An officially authorized source can still be invalid for a given `claim_type`.
  - Passing this matrix proves source membership, provenance, and documentary-role compatibility — **not** semantic entailment, and a valid `pdm` citation does **not** automatically make every associated objective an `official_requirement` (governed by Decision 4).
  - Whether evaluation citations or `baseline:criterion:*` refs are mandatory when `evaluation_criteria_codes` is populated belongs to Decision 3.
  - Every Stage 3 violation remains strictly fail-closed per ADR-04 §9 & ADR-05 §3.2: `ai_runs.status = 'failed'`, `error_code = 'CITATION_VERIFICATION_FAILED'`, zero `session_template_versions` / `ai_run_sources` / `ai_run_outputs` persisted for the failed epoch, zero Python repair, zero automatic BullMQ retries, explicit manual retry (`retry_epoch + 1`) permitted, and rejected citation details recorded strictly in `ai_runs.rejected_citations_json` + append-only `ai_run_events` (`citation_rejected`, `run_failed`) + `audit_events`.

---

## Decision 3 — Stage 4 Deterministic Validation Rules & Severity Classification

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Strict Structural-Integrity Boundary (Three-Tier Validation Architecture: Tier 1 Non-Fixable Integrity Failures, Tier 2 Fixable Blocking Draft Issues, Tier 3 Review Warnings), enforced by one shared pure TypeScript canonical validator.**

### 3.1 Three-Tier Deterministic Validation Catalog

#### Tier 1 — Non-Fixable Structural & Referential Integrity Failures

Tier 1 protects the structural integrity and internal referential consistency of canonical `PedagogicalPlanContent v1.0` (and AI wire pre-assembly integrity on `PedagogicalPlanOutput v1.0`). Every local entity identifier and internal relationship actually present in the ADR-04 §7.2 contract is covered (zero invented fields):

- **Canonical local entity identifiers (`PedagogicalPlanContent v1.0`):** `learning_objectives[].objective_id`, `pedagogical_methods[].method_id`, `resources[].resource_id` (plus `source_references[].citation_id` on `PedagogicalPlanOutput v1.0` pre-assembly).
- **Canonical internal relationships:** `activities[].method_id → pedagogical_methods[].method_id`; `activities[].resource_ids[] → resources[].resource_id`; contiguous `activities[].order` (`1..N`); and on AI wire pre-assembly, `learning_objectives[].supporting_citation_ids[] → source_references[].citation_id`. *(Competency cross-references between `learning_objectives[].competency_codes[]` / `activities[].competency_codes[]` and `plan.competency_codes` are editable domain registry checks handled in Tier 2 below.)*

| Rule Code | Scope | Deterministic Check |
|---|---|---|
| `DANGLING_SUPPORTING_CITATION_ID` | AI pre-assembly only (`PedagogicalPlanOutput v1.0`) | Every `learning_objectives[].supporting_citation_ids[]` entry must exist in `source_references[].citation_id` (and contain no duplicates within the same objective). Never invent citations or silently drop dangling IDs. |
| `DUPLICATE_LOCAL_ENTITY_ID` | Canonical + AI pre-assembly | Every `learning_objectives[].objective_id`, `pedagogical_methods[].method_id`, `resources[].resource_id` (and `source_references[].citation_id` on AI output) must be unique within the plan. |
| `BROKEN_LOCAL_REFERENCE` | Canonical (`PedagogicalPlanContent v1.0`) | Every `activities[].method_id` must resolve to an existing `pedagogical_methods[].method_id`; every `activities[].resource_ids[]` entry must resolve to an existing `resources[].resource_id` (with no duplicate `resource_id` inside the same activity's `resource_ids[]`). |
| `INVALID_ACTIVITY_ORDERING` | Canonical (`PedagogicalPlanContent v1.0`) | `activities[].order` must form an exact contiguous sequence `1..N` (no duplicates, no gaps, no 0/wrong-base start). |
| `CANONICAL_ASSEMBLY_FAILED` | Canonical assembly / Zod contract | Assembled `PedagogicalPlanContent v1.0` fails strict Zod contract validation (required fields, types, lengths, bounds, enums, `extra` rejection) after Node injects server-owned fields. |

**Tier 1 Enforcement Outcomes (strictly separating AI runs from synchronous API writes):**
- **AI generation (`pedagogical_plan_generation`):** Abort persistence completely; persist **zero** `session_template_versions`, **zero** `ai_run_sources`, and **zero** `ai_run_outputs` for the failed epoch; finalize as `ai_runs.status = 'failed'`, `error_code = 'PLAN_INTEGRITY_FAILED'`, `background_jobs.status = 'failed'`; **zero automatic BullMQ retries** (added to ADR-05 §8's non-auto-retryable list); explicit manual Formateur retry (`retry_epoch + 1` via `retryAiRun`) remains permitted; all pre-existing draft and approved versions stay untouched. Never routed back to Python schema repair.
- **Synchronous API manual `POST` / draft `PATCH`:** Reject immediately with HTTP `400 VALIDATION_FAILED` so broken internal graphs are never persisted.

---

#### Tier 2 — Fixable Blocking Draft Issues (`severity = "blocking"`)

Tier 2 enforces editable pedagogical, duration, curriculum-registry, and assessment-consistency invariants identically across AI-generated, manually authored, and Formateur-edited plans (zero mode-dependent severity branches):

| Rule Code | Deterministic Check |
|---|---|
| `ACTIVITY_DURATION_SUM_MISMATCH` | `sum(activities[].duration_minutes) !== planned_minutes` (every activity in `activities`, including `transition`, contributes to the total; breaks are never silently subtracted). |
| `AUTHORITATIVE_PDM_DURATION_MISMATCH` | `planned_minutes` conflicts with a reliable, provenance-traceable authoritative duration established in the approved structured `pdm` baseline for this planned séance/unit (see three-way duration authority rules below). |
| `UNKNOWN_COMPETENCY_CODE` | Any code in `plan.competency_codes` does not match (exact trimmed match, zero fuzzy normalization) an approved `origin = "official"` competency of the pinned `curriculum_version` (also prevents `instructor_defined` curriculum competencies from entering official `plan.competency_codes`). |
| `DUPLICATE_COMPETENCY_CODE` | Duplicate code within `plan.competency_codes`, within any `learning_objectives[].competency_codes[]`, or within any `activities[].competency_codes[]`. |
| `ITEM_COMPETENCY_NOT_IN_PLAN` | Any entry in `learning_objectives[].competency_codes[]` or `activities[].competency_codes[]` is absent from `plan.competency_codes` (ADR-04 §5.1 subset rule). |
| `UNCOVERED_PLAN_COMPETENCY` | Any code declared in `plan.competency_codes` is referenced by **zero** `learning_objectives` AND **zero** `activities`. |
| `UNKNOWN_EVALUATION_CRITERION_CODE` | Any code in `assessment_approach.evaluation_criteria_codes` does not match (exact trimmed match) an approved official `evaluation_criteria` record of the pinned `curriculum_version`. |
| `DUPLICATE_EVALUATION_CRITERION_CODE` | Duplicate entry within `assessment_approach.evaluation_criteria_codes`. |
| `ASSESSMENT_METHOD_NONE_CONFLICT` | `assessment_approach.methods` combines `"none"` with another assessment method, OR uses `["none"]` while `assessment_approach.evaluation_criteria_codes` is non-empty. |

##### Three-Way Official Duration Authority Rules

Stage 4 strictly distinguishes three separate duration values:

1. **Activity-duration sum:** `sum(activities[].duration_minutes)` compared against `planned_minutes` → mismatch is **Tier 2** (`ACTIVITY_DURATION_SUM_MISMATCH`).
2. **Authoritative approved PDM duration:** a reliable, provenance-traceable duration established in the approved structured `pdm` baseline → `planned_minutes` conflicting with it is **Tier 2** (`AUTHORITATIVE_PDM_DURATION_MISMATCH`).
3. **Extracted `source_seance.planned_minutes` alone:** when `source_seance_id != NULL` and `planned_minutes` differs from the extracted `source_seance.planned_minutes` without a reliable authoritative PDM conflict → **Tier 3 review warning** (`OFFICIAL_DURATION_DEVIATION`).

An extracted `source_seance` record must **never** silently override an authoritative approved PDM duration. Node must **never** modify the official curriculum duration or automatically rewrite `planned_minutes` or activity durations to resolve a mismatch.

**Tier 2 Enforcement Outcomes:**
- **AI generation:** Persist an editable `session_template_versions` row (`vN+1`, `status = 'draft'`) with its complete `validation_report_json`, verified `ai_run_sources`, and `ai_run_outputs`; set `ai_runs.status = 'needs_review'` and `background_jobs.status = 'completed'` (ADR-05 §3.2).
- **Manual creation / draft `PATCH`:** Persist the editable `draft` with updated synchronous `validation_report_json`.
- **Approval gate:** Formateur approval is **hard-blocked** with **zero manual override**. The Formateur must edit the draft and pass synchronous revalidation (or regenerate) before approval is allowed.

---

#### Tier 3 — Review Warnings (`severity = "warning"`, `requiresInstructorReview = true`)

Tier 3 surfaces non-blocking transparency, provenance, and unverified-dependency signals without duplicating or altering existing warning codes:

| Rule Code | Trigger Condition |
|---|---|
| `MISSING_EVALUATION_CRITERIA_MAPPING` | Approved official `evaluation_criteria` exist on the pinned `curriculum_version` for the target module/sequence AND `assessment_approach.methods` is not `["none"]`, yet `assessment_approach.evaluation_criteria_codes` is `[]` *(independently sets `requires_evaluation_guide_review = true`)*. |
| `RESOURCE_FEASIBILITY_UNVERIFIED` | `resources.length > 0` (the system cannot verify equipment/resource availability because no authoritative centre equipment inventory exists prior to Ticket 10; ADR-04 §5.2). |
| `PRACTICAL_RESOURCES_MISSING` | `delivery_type ∈ { "practical", "mixed" }` and `resources.length === 0`. |
| `SAFETY_INSTRUCTIONS_MISSING` | `delivery_type ∈ { "practical", "mixed" }` and `safety_instructions.length === 0` (`spec4.md` §9.5). |
| `OFFICIAL_DURATION_DEVIATION` | `source_seance_id != NULL` and `planned_minutes !== source_seance.planned_minutes` **only** when the deviation is against extracted séance data alone and no authoritative PDM duration conflict is established. |
| **Carried Stage 1 & Decision 1 warnings** | `NO_MODEL_CITATIONS_PROVIDED`, `OBJECTIVE_CLASSIFICATION_DOWNGRADED`, `PDM_RETRIEVAL_NOT_FOUND`, `PDM_SOURCE_NOT_PROVIDED`, `GUIDE_PEDAGOGIQUE_NOT_AVAILABLE`, `GUIDE_EVALUATION_NOT_AVAILABLE` *(independently sets `requires_evaluation_guide_review = true`)*, `ENRICHMENT_NOT_INDEXED_YET` — preserving all original ADR-03 and Decision 1 semantics without duplication. |

**Tier 3 Enforcement Outcomes:** Draft is persisted (`ai_runs.status = 'needs_review'` on AI runs) and remains approvable **only** after explicit Formateur review and once **zero** Tier 2 blocking issues remain.

---

### 3.2 Evaluation Review Flag Lifecycle (`requires_evaluation_guide_review`)

Strictly separate three distinct concepts:

1. **Current deterministic validation findings** (recomputed fresh on every validation pass),
2. **Independent evaluation-evidence review requirements** (driving `requires_evaluation_guide_review`), and
3. **Historical AI warning provenance** (deferred to Decision 5).

**Recomputation rules:**
- `requires_evaluation_guide_review` is **recomputed fresh** on every validation pass from independently established evaluation-evidence conditions.
- Fixing a previously invalid `UNKNOWN_EVALUATION_CRITERION_CODE` must **not** leave `requires_evaluation_guide_review = true` stale once the code is repaired, **unless** an independent evaluation-evidence gap still exists:
  - `GUIDE_EVALUATION_NOT_AVAILABLE`,
  - `MISSING_EVALUATION_CRITERIA_MAPPING`, or
  - Another explicitly documented independent evaluation-evidence insufficiency condition authorized by this ADR.
- Consistent with Decision 1 §1.5, an empty `source_references = []` list alone must **never** set `requires_evaluation_guide_review = true`.
- Historical warning provenance and the post-edit lifecycle of AI-originated warnings remain deferred to **Decision 5**.

---

### 3.3 Explicit Resource & Safety Review Semantics

- `RESOURCE_FEASIBILITY_UNVERIFIED`: explicitly communicates that the system cannot verify resource availability because no authoritative centre equipment inventory exists yet (pre-Ticket 10).
- `PRACTICAL_RESOURCES_MISSING`: explicitly communicates that a `practical` or `mixed` séance declares zero resources.
- `SAFETY_INSTRUCTIONS_MISSING`: explicitly communicates that a `practical` or `mixed` séance declares zero safety instructions.

**Review & approval boundaries:**
- The Formateur's explicit review of resource and safety warnings must be recorded (exact audit/acknowledgement representation finalized in ADR-07 / ADR-09).
- Formateur approval after reviewing these warnings **never** means that the system verified equipment availability or proved the activity safe.
- A Formateur reviewing or acknowledging Tier 3 warnings can **never** override any Tier 2 blocking issue.

---

### 3.4 Single Shared Pure Canonical Validator (`validatePedagogicalPlanContent`)

All canonical plan validation executes through **one** single shared validator function: **`validatePedagogicalPlanContent(...)`**, invoked identically by:

1. AI generation Stage 4 (worker),
2. Manual plan creation (`POST`),
3. Draft editing (`PATCH`), and
4. Approval-time validation (`POST /approve`).

**Required design properties:**
- **Pure TypeScript, deterministic, offline-testable:** zero live LLM calls, zero PostgreSQL queries, zero network calls, zero external service dependencies.
- **Explicit validated inputs:** approved `origin = "official"` competency registry, approved official evaluation-criterion registry, authoritative PDM duration baseline (when present), optional extracted `source_seance.planned_minutes`, and independent evaluation-guide context are passed in explicitly by the calling service/worker.
- **Zero duplicated logic and zero mode-dependent severity forks** between AI and manual API paths (with the AI-only `DANGLING_SUPPORTING_CITATION_ID` check running strictly as a pre-assembly guard on `PedagogicalPlanOutput v1.0` before canonical assembly).

**Explicitly prohibited auto-mutations and bypasses:**
- Silent code normalization (e.g., `"C01"` → `"C1"` or `"CE-01"` → `"CE1"`).
- Fuzzy registry matching.
- Automatic activity `order` renumbering.
- Silent deletion or stripping of invalid references (`method_id`, `resource_id`, `supporting_citation_ids`, competency/criterion codes).
- Automatic rewriting of official durations, `planned_minutes`, activity timings, or competency relationships.
- Manual override of any Tier 2 blocking finding.

Approval must never rely on stale validation; exact `validation_report_json` schema, `ruleVersion`, and `validated_revision_id` binding are deferred to **Decision 6**.

---

## Decision 4 — Authoritative Learning-Objective Classification Rules

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 2 — Strict Verbatim `baseline:objective:*` for `official_requirement` + Strict PDM-Backed Derivation for `officially_derived` + Strict Downgrade to `instructor_defined` on Enrichment Mix, Non-PDM Backing, or Formateur Wording Edits** *(including explicitly authorized amendment to ADR-04 §3.3)*.

### 4.1 Deterministic Node-Side Classification Rules

Node assigns canonical `classification` (`official_requirement` | `officially_derived` | `instructor_defined`) deterministically and server-authoritatively. An objective is **never** auto-promoted above its `proposed_classification` (`official_requirement` > `officially_derived` > `instructor_defined`).

#### A. `official_requirement`

Assign `official_requirement` **only** when **ALL** of the following conditions hold:

1. The model proposed `proposed_classification = "official_requirement"`, **or** the Formateur explicitly selected an approved official objective through the official curriculum objective picker.
2. **Zero** `instructor_enrichment` citations are attached to the objective.
3. At least one verified `structured_baseline` citation references **`baseline:objective:*`** with server-resolved `baselineKind = "objective"` and `origin = "official"` belonging to the pinned approved `curriculum_version`.
4. The objective's `statement` matches that approved `baseline:objective:*` record's canonical `officialText` **exactly** after trimming and single-space normalization only (`statement.trim().replace(/\s+/g, " ") === officialText.trim().replace(/\s+/g, " ")`).
5. **No** fuzzy matching, semantic similarity, partial matching, or automatic wording correction is permitted.

A verified `pdm` retrieved chunk alone **must not** qualify an objective for `official_requirement`.

#### B. `officially_derived`

Assign `officially_derived` **only** when **ALL** of the following conditions hold:

1. The objective does not qualify for `official_requirement` above.
2. Its `proposed_classification` is `"official_requirement"` or `"officially_derived"` — **never** promote `"instructor_defined"`.
3. **Zero** `instructor_enrichment` citations are attached to the objective.
4. At least one verified official **Programme d'études (`pdm`)** evidence reference is attached:
   - A verified `retrieved_chunk` with `origin = "official"` and `document_category = "pdm"`; **or**
   - A verified `structured_baseline` reference of kind `baseline:objective:*`, `baseline:module:*`, `baseline:sequence:*`, `baseline:seance:*`, or `baseline:competency:*`, strictly with server-resolved `origin = "official"`.

The following **must not** independently qualify an objective for `officially_derived`:
- `guide_pedagogique` citations (`pedagogical_guidance`);
- `guide_evaluation` citations (`evaluation_guidance`);
- `baseline:criterion:*` citations (`evaluation_guidance`);
- Uncited `competency_codes`;
- Competency-code association alone (per Decision 1 §1.3).

> **Critical epistemic clarification:** `officially_derived` means strictly that the objective is **traceably associated with verified official PDM evidence**. It does **not** mean that semantic entailment between the objective `statement` and the cited PDM evidence has been machine-verified. Stage 3 verifies citation membership, authoritative provenance, and documentary-role compatibility only; semantic verification remains Formateur authority.

#### C. `instructor_defined`

Assign `instructor_defined` in **every remaining case**, including:
- Zero verified supporting citations (`supporting_citation_ids = []` / `source_references = []`);
- Any attached `instructor_enrichment` citation — even when official PDM citations are also attached;
- Only `guide_pedagogique` or `guide_evaluation` citations attached;
- Only `baseline:criterion:*` citations attached;
- `proposed_classification = "instructor_defined"`;
- Manually authored objectives without an eligible exact `baseline:objective:*` match;
- Formateur-edited wording that no longer exactly matches its linked approved `baseline:objective:*` record;
- Any case where required authoritative metadata (including `officialText`, `baselineKind`, or `origin`) is missing, ambiguous, or inconsistent.

Valid `instructor_enrichment` provenance (and other verified citations) are preserved in `verified_source_refs` where applicable without granting official status.

---

### 4.2 Mixed-Origin Citation Precedence

An objective carrying **both** qualifying official PDM citations **and** one or more verified `instructor_enrichment` citations is always classified as **`instructor_defined`**.

- This rule takes precedence over otherwise qualifying official PDM evidence (`official_requirement` or `officially_derived`).
- Valid verified citation provenance is **not** discarded merely because the objective is classified as `instructor_defined` (every preserved reference retains its exact authoritative `origin`).

---

### 4.3 Formateur Manual Authoring & Editing Rules

#### Manual objective creation (`POST` manual / adding an objective on a draft)

- Newly added manual objectives default to **`instructor_defined`** (`verified_source_refs = []`).
- API request payloads **cannot** force `classification = "official_requirement"` or `"officially_derived"`.
- The UI may provide an optional official curriculum objective picker allowing the Formateur to link an objective to an approved `baseline:objective:*` record (`origin = "official"`) from the pinned approved `curriculum_version`.
- A picker-linked objective qualifies for `official_requirement` **only** when `statement` satisfies exact normalized-text equality with `officialText` and all other §4.1(A) conditions hold.
- Consistent with `spec4.md` §3.5, Formateur approval grants instructional permission, **never** official curriculum authority.

#### Formateur `statement` edits (`PATCH` draft)

- Editing an `official_requirement` objective's `statement` beyond trivial whitespace normalization deterministically downgrades its `classification` to **`instructor_defined`** — unless the resulting `statement` again exactly matches its linked approved `baseline:objective:*` record's `officialText` (after trimming and single-space normalization) and all §4.1(A) eligibility conditions hold.
- Editing an `officially_derived` objective's `statement` beyond trivial whitespace normalization deterministically downgrades its `classification` to **`instructor_defined`**.
- A `PATCH` request **cannot** manually override canonical `classification`.
- Node must **never** silently rewrite `statement` to preserve an official classification.
- Node must **not** claim that historical AI citations remain semantically valid after a Formateur edit (citation staleness and `verified_source_refs` lifecycle are deferred to Decision 5).

#### Competency-code edits

- No additional classification rules are invented for `competency_codes` edits; Decisions 1–3 rules apply unchanged, and citation drift / warning lifecycle following competency-code changes are explicitly deferred to **Decision 5**.

---

### 4.4 Checkpoint #1 `officialText` Data Dependency (Implementation Requirement)

Every structured `baseline:objective:*` entry frozen in Checkpoint #1 (and exposed to the shared canonical validator / manual picker from the pinned approved `curriculum_version`) **must** include its canonical approved objective text (`officialText`) from the pinned approved `curriculum_version`.

- The classifier must compare `statement` strictly against this frozen, authoritative `officialText` — never against model-supplied text or a mutable/current curriculum record.
- If `officialText` is absent, ambiguous, or inconsistent, the classifier **must fail closed** and **must not** assign `official_requirement`.

---

### 4.5 Downgrade Warning

Whenever Node assigns a strictly lower authority tier than `proposed_classification` (`official_requirement` → `officially_derived`, `official_requirement` → `instructor_defined`, or `officially_derived` → `instructor_defined`), Stage 4 emits:

- **`OBJECTIVE_CLASSIFICATION_DOWNGRADED`** with **`requiresInstructorReview = true`**.

Warning persistence, historical warning provenance, and clearing/recomputation behavior after Formateur edits are explicitly deferred to **Decision 5**.

---

### 4.6 Explicitly Deferred Dependencies (Decisions 5 & 6)

The following items are intentionally **not** decided in Decision 4 and remain deferred:
- **Decision 5:** `verified_source_refs` lifecycle after Formateur edits; historical AI citation staleness; clearing vs retaining `OBJECTIVE_CLASSIFICATION_DOWNGRADED` and `NO_MODEL_CITATIONS_PROVIDED` after edits; citation drift following `competency_codes` changes.
- **Decision 6:** Exact `validation_report_json` structure, `ruleVersion`, `validated_revision_id` binding, and approval eligibility contract.

---

## Decision 5 — Validation Parity, Post-Edit Citation Drift, and Warning Lifecycle

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Two-Layer Provenance Separation + Scoped Objective/Section Post-Edit Citation Drift Detection (`POST_EDIT_CITATION_DRIFT`, Tier 3) + Curriculum-Baseline vs. AI-Run Warning Split + Strict Manual Plan Validation Parity.**

### 5.1 Two-Layer Provenance Separation

Maintain two strictly separated layers across the entire draft lifecycle (extending ADR-02 §2.6):

#### A. Immutable AI Run Provenance

The following persisted records constitute the immutable historical record of the original AI generation:
- `ai_runs.warnings_json`
- `ai_run_sources` (verified sources only)
- `ai_run_outputs` (original validated AI output + initial assembled canonical snapshot & citation-mapping provenance; see §5.3 implementation prerequisite)

**Rules:**
- `PATCH` on a `session_template_versions` draft must **never** modify, overwrite, or erase original AI run warnings, outputs, or verified source records.
- Original AI citations describe the **original AI-generated content only** and must **never** be presented as verified evidence for Formateur-rewritten content.
- The original AI run remains inspectable through a distinct **read-only AI-generation provenance summary**.
- Historical provenance never validates the current edited revision.

#### B. Current Revision Validation

The current editable draft revision maintains its own independent validation state:
- `validation_report_json` is recomputed synchronously after every successful `PATCH` (and on manual `POST` and `approve`).
- Manual `POST`, AI-assisted `PATCH`, manual `PATCH`, and approval-time validation all execute the single shared pure `validatePedagogicalPlanContent(...)` (Decision 3 §3.4).
- Current findings describe the **current canonical plan revision only**, never historical AI output.
- The validation report binds to the current `revision_id` (exact report schema, `ruleVersion`, and transactional `validated_revision_id` approval binding are deferred to **Decision 6**).

---

### 5.2 Objective-Level Citation Drift (on `PATCH` of AI-Assisted Drafts)

#### A. Objective `statement` edits

When an objective's `statement` changes beyond trivial whitespace normalization:

1. Apply **ADR-06 Decision 4** classification rules deterministically.
2. Downgrade `classification` to `instructor_defined`, unless the resulting `statement` again exactly matches its linked approved `baseline:objective:*` record's `officialText` and satisfies all Decision 4 §4.1(A) conditions.
3. **Detach stale original AI `verified_source_refs`** from that edited objective only.
4. Preserve on that edited objective **only** references that independently remain valid under Decision 4's exact official-baseline matching rules (e.g., an exact verbatim `baseline:objective:*` match).
5. Preserve all original AI citations immutably in `ai_run_sources` and `ai_run_outputs`.
6. **Do not** detach or alter `classification` or `verified_source_refs` on untouched objectives.

Historical AI citations are never presented as current verification of human-rewritten objective wording.

#### B. Objective `competency_codes` edits

When an objective's `competency_codes[]` change **without** changing `statement`:
- Preserve the objective's `classification` unless another existing Decision 4 rule requires a change.
- Validate the updated codes strictly via Decision 3's approved official competency registry and Tier 2 rules (`UNKNOWN_COMPETENCY_CODE`, `DUPLICATE_COMPETENCY_CODE`, `ITEM_COMPETENCY_NOT_IN_PLAN`, `UNCOVERED_PLAN_COMPETENCY`).
- Emit scoped `POST_EDIT_CITATION_DRIFT` if the original AI provenance shows that the modified objective or `"competencies"` / `"objectives"` section had verified AI citations.
- **Do not** automatically detach statement-level `verified_source_refs` solely because `competency_codes` changed (strictly distinguishing statement evidence from competency-association evidence).
- Preserve historical AI provenance unchanged.

#### C. Objective deletion and replacement

- Deleting an objective removes it from the current revision; it must **not** produce phantom current-revision downgrade warnings (`OBJECTIVE_CLASSIFICATION_DOWNGRADED`).
- Newly added objectives are classified strictly under Decision 4 (`instructor_defined` by default unless linked verbatim to an approved `baseline:objective:*` via the official picker).
- Historical warnings for originally downgraded AI objectives remain permanently in the immutable `ai_runs.warnings_json` record.
- Current-revision findings refer **only** to entities that exist in the current revision.

---

### 5.3 Section-Level Post-Edit Citation Drift (`POST_EDIT_CITATION_DRIFT`)

Define **`POST_EDIT_CITATION_DRIFT`** as a deterministic **Tier 3 review warning** (`requiresInstructorReview = true`, non-blocking for approval) emitted whenever a Formateur modifies a section or objective whose corresponding original AI content carried verified citation provenance.

#### Exact Canonical Section ↔ `target_section` Scope Mapping (Verified Against ADR-04 §7.2)

Every canonical section in `PedagogicalPlanContent v1.0` maps deterministically (zero invented fields):

| `PlanSourceCitation.target_section` | Canonical `PedagogicalPlanContent v1.0` Section(s) |
|---|---|
| `"objectives"` | `learning_objectives` (and per-`objective_id` via original `supporting_citation_ids`) |
| `"competencies"` | `competency_codes` |
| `"methods"` | `pedagogical_methods` (keyed by `method_id`) |
| `"activities"` | `activities` (ordered `1..N`) |
| `"resources"` | `resources` (keyed by `resource_id`) |
| `"safety"` | `safety_instructions` |
| `"assessment"` | `assessment_approach` (`summary`, `methods`, `evaluation_criteria_codes`, `observable_evidence`) |
| `"general"` | Plan framing fields (`title`, `description`, `learner_level`, `planned_minutes`, `delivery_type`, `prerequisites`) |

#### Deterministic Drift Rules

1. Compare the immutable original Node-assembled canonical AI plan against the current canonical draft using stable `objective_id`s and exact canonical section identities.
2. Perform canonical semantic comparison that is **deterministic and idempotent across repeated `PATCH` requests**, ignoring JSON property ordering, whitespace serialization formatting, and other non-semantic representation differences.
3. Emit `POST_EDIT_CITATION_DRIFT` **only** for sections and/or `objective_id`s that actually changed **and** had verified AI citations targeting them in the original AI run.
4. Scope each drift finding explicitly to the affected section(s) and/or `objective_id`(s) — **never** a coarse plan-wide flag.
5. State explicitly that the original AI citations describe the unedited AI-generated content, not necessarily the current Formateur-edited content.
6. Untouched sections and untouched objectives retain their existing valid provenance; fixing an activity timing mismatch (`ACTIVITY_DURATION_SUM_MISMATCH`) in `activities` never erases citations on untouched `learning_objectives`, and a plan edit never triggers a blanket provenance wipe.

#### Repository-Verified Implementation Prerequisites & Persistence Gaps

Direct inspection of `database/migrations/0011_ai_run_infrastructure.sql`, `database/migrations/0012_grounded_retrieval_index.sql`, `services/api/src/db/schema.ts`, and `services/api/src/services/ai-worker-service.ts` confirms that **none of the required Ticket 08 plan persistence artifacts exist yet in the repository**:

1. **`session_templates` and `session_template_versions` do not yet exist** (to be introduced in Ticket 08's migration).
2. **`ai_run_outputs` currently stores only Ticket 06 (`source_grounding_check`) and Ticket 07 (`source_index_rebuild`) outputs.** While `ai_run_outputs` already supports multiple epoch-scoped outputs via `UNIQUE (run_id, retry_epoch, output_key)`, no `pedagogical_plan_generation` output contract is implemented yet.
3. **`ai_run_sources` does NOT carry `citation_id`, `target_section`, `claim_type`, or `objective_id` columns.** Consequently, `ai_run_sources` alone **cannot** reconstruct which original verified citations supported which `objective_id` or canonical section, and raw `PedagogicalPlanOutput v1.0` alone is insufficient without the server-assembled canonical baseline.
4. **`ai_run_outputs` and `ai_run_sources` do not yet have DB-level `BEFORE UPDATE` / `BEFORE DELETE` immutability triggers** (currently enforced by application-level write-once `ON CONFLICT DO NOTHING`; DB trigger hardening remains evaluated in ADR-09).

**Mandatory Ticket 08 implementation dependency:** During Stage 5 atomic persistence of a `pedagogical_plan_generation` run, the worker **must** persist into immutable epoch-scoped `ai_run_outputs` (without inventing ad-hoc columns on `ai_run_sources`):
- The original validated `PedagogicalPlanOutput v1.0`;
- The original Node-assembled canonical `PedagogicalPlanContent v1.0` (the exact deterministic drift baseline); and
- The verified **citation-to-objective & citation-to-section provenance map** (linking each verified `citation_id` → its resolved source/baseline identity, `claim_type`, `target_section`, linked `objective_id`(s), and the initial set of AI-downgraded `objective_id`(s)).

---

### 5.4 Warning Lifecycle (Four Distinct Categories)

#### A. Historical AI-Run Provenance Warnings (Immutable)

Remain permanently immutable in `ai_runs.warnings_json` (never erased or rewritten by `PATCH`) and are exposed in a distinct **read-only AI-generation provenance summary** rather than conflated with mutable current validation errors:
- `NO_MODEL_CITATIONS_PROVIDED`
- `OBJECTIVE_CLASSIFICATION_DOWNGRADED`
- `STRUCTURED_OUTPUT_REPAIRED`
- `PDM_RETRIEVAL_NOT_FOUND`
- `GUIDE_PEDAGOGIQUE_NOT_AVAILABLE` *(when representing an original AI retrieval-empty warning)*
- `ENRICHMENT_NOT_INDEXED_YET`
- Any other AI-run-specific retrieval or generation warning defined by the platform.

**Special rules:**
- **`NO_MODEL_CITATIONS_PROVIDED`:** Remains visible in the AI provenance summary across all subsequent edits. A Formateur edit never retroactively creates AI citations and must never falsely imply the plan was generated with citations. Per `context/07-ui-rules.md` §6, once edited the unapproved AI draft displays `[Proposition IA — Modifiée]` (dashed border).
- **`OBJECTIVE_CLASSIFICATION_DOWNGRADED`:** Preserved immutably in `ai_runs.warnings_json`. Current-revision downgrade warnings reference **only** objectives that still exist in the current revision and retain their original unedited AI-downgraded state — deleted or replaced/re-authored objectives never leave phantom current-revision warnings.

#### B. Current Deterministic Domain Findings (Recomputed Fresh)

Recomputed fresh on every `PATCH`, manual `POST`, and `approve` via shared `validatePedagogicalPlanContent(...)` against the current canonical plan and current authoritative context:
- **Tier 2 blocking:** `ACTIVITY_DURATION_SUM_MISMATCH`, `AUTHORITATIVE_PDM_DURATION_MISMATCH`, `UNKNOWN_COMPETENCY_CODE`, `DUPLICATE_COMPETENCY_CODE`, `ITEM_COMPETENCY_NOT_IN_PLAN`, `UNCOVERED_PLAN_COMPETENCY`, `UNKNOWN_EVALUATION_CRITERION_CODE`, `DUPLICATE_EVALUATION_CRITERION_CODE`, `ASSESSMENT_METHOD_NONE_CONFLICT`.
- **Tier 3 warnings:** `RESOURCE_FEASIBILITY_UNVERIFIED`, `PRACTICAL_RESOURCES_MISSING`, `SAFETY_INSTRUCTIONS_MISSING`, `MISSING_EVALUATION_CRITERIA_MAPPING`, `OFFICIAL_DURATION_DEVIATION`.
- Resolved findings from earlier revisions are **never** carried forward as current errors.
- `requires_evaluation_guide_review` is recomputed fresh from Decision 3 §3.2's independent evaluation-evidence conditions.

#### C. Curriculum-Baseline Availability Warnings (Shared Across AI & Manual Plans)

Derived deterministically from the pinned approved `curriculum_version`'s authoritative `curriculum_version_sources` manifest — **not** from historical AI retrieval outcomes:
- `PDM_SOURCE_NOT_PROVIDED` *(no `pdm` document in `curriculum_version_sources`)*
- `GUIDE_EVALUATION_NOT_AVAILABLE` *(when no `guide_evaluation` document exists in `curriculum_version_sources`; independently sets `requires_evaluation_guide_review = true`)*
- `GUIDE_PEDAGOGIQUE_NOT_AVAILABLE` *(when no `guide_pedagogique` document exists in `curriculum_version_sources`)*

These warnings apply equally to AI-assisted and manually authored plans: a missing official curriculum document remains missing regardless of creation mode, and is strictly distinguished from an AI retrieval-empty warning (`PDM_RETRIEVAL_NOT_FOUND`, retrieval-empty `GUIDE_PEDAGOGIQUE_NOT_AVAILABLE`).

#### D. `POST_EDIT_CITATION_DRIFT`

- Strictly **Tier 3 review warning** (`requiresInstructorReview = true`, non-blocking for approval).
- Deterministically recomputed from the original Node-assembled canonical AI plan + citation-to-section/objective map vs. the current revision.
- Scoped to exact modified sections and/or `objective_id`s.
- **Never** emitted for manual plans (`creation_mode = 'manual'`, `ai_run_id = NULL`).
- **Never** replaces or bypasses Tier 2 blocking validation.

---

### 5.5 Strict Validation Parity for Manual Plans & AI Kill Switch Independence

For manually authored plans (`creation_mode = 'manual'`, `ai_run_id = NULL`, rendered with solid borders from birth per `context/07-ui-rules.md` §6):
- Execute the **exact same** `validatePedagogicalPlanContent(...)` as AI-assisted plans, with identical Tier 1 (`400 VALIDATION_FAILED`), Tier 2 (blocking draft, hard-blocked approval, zero override), and Tier 3 domain rules, identical approved official competency & evaluation-criterion registries, identical curriculum-baseline availability checks (§5.4C), fresh recomputation on every `PATCH`, and approval-time revalidation.
- Follow **Decision 4** objective classification rules identically (new manual objectives default to `instructor_defined`; official curriculum picker qualifies for `official_requirement` only when exact normalized-text equality and all §4.1(A) conditions hold).
- Emit **zero** AI-only provenance warnings (`NO_MODEL_CITATIONS_PROVIDED`, AI-generation `OBJECTIVE_CLASSIFICATION_DOWNGRADED`, `STRUCTURED_OUTPUT_REPAIRED`, `PDM_RETRIEVAL_NOT_FOUND`, `ENRICHMENT_NOT_INDEXED_YET`, `POST_EDIT_CITATION_DRIFT`).
- **AI Kill Switch independence (`spec4.md` §16.1 #18):** Manual plan creation, editing, revalidation, and approval remain 100% operational when AI is disabled.

---

### 5.6 Tier & Approval Semantics Summary

- **Tier 1:** Structural/referential integrity failure — rejects invalid manual/PATCH API writes (`400 VALIDATION_FAILED`) and fails invalid AI generation (`PLAN_INTEGRITY_FAILED`, zero draft persisted) per Decision 3.
- **Tier 2:** Fixable blocking draft issues — approval hard-blocked with zero manual override until edited and synchronously revalidated.
- **Tier 3 (including `POST_EDIT_CITATION_DRIFT`):** Review warnings — approval permitted only after explicit Formateur review and once **zero** Tier 2 blockers remain. Tier 3 warnings can never override or bypass Tier 2 blockers.

---

### 5.7 Explicitly Deferred to Decision 6

The following items remain intentionally deferred to **Decision 6**:
- Exact `validation_report_json` JSON/Zod structure;
- Exact serialization layout separating `blockingIssues`, `warnings`, `postEditDrift`, and read-only `aiRunProvenanceWarnings`;
- Validation `ruleVersion` format and versioning policy;
- `validated_revision_id` binding and exact approval-time freshness & transactional verification rules.

---

## Decision 6 — Validation Report Contract, Rule Versioning, Revision Binding, and Approval Eligibility

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Strictly Layer-B Typed `PedagogicalPlanValidationReport v1.0` + Versioned `ruleVersion` + Synchronous `validated_revision_id` Binding + Dual Approval Gate (Gates 1–4 with Live Transactional Recomputation & Deterministic Semantic Fingerprint) + Safe PostgreSQL Approval Guard.**

### 6.1 Canonical Validation Report Contract (`PedagogicalPlanValidationReport v1.0`)

Persisted in `session_template_versions.validation_report_json` as **Layer B only** (current-revision deterministic validation — zero Layer A AI run provenance copied inside):

| Field | Type / Constraint | Semantics |
|---|---|---|
| `reportSchemaVersion` | Literal `"1.0"` | Identifies the serialized validation-report contract schema |
| `ruleVersion` | Non-empty trimmed string | Deterministic validation rule-set identifier (initial value: `"plan-validation.v1"`) |
| `revisionId` | UUID | Exact `session_template_versions.revision_id` validated by this report |
| `validatedAt` | UTC ISO-8601 datetime | Server-assigned timestamp (never client-supplied) |
| `canApprove` | Boolean | Strictly `blockingIssues.length === 0` (deterministic eligibility only — **not** human acknowledgement; see §6.8) |
| `blockingCount` | Non-negative integer | Strictly `blockingIssues.length` |
| `warningCount` | Non-negative integer | Strictly `warnings.length + postEditDrift.length` |
| `requiresEvaluationGuideReview` | Boolean | Independently recomputed per Decision 3 §3.2 |
| `evaluationReviewReasons` | `string[]` | Exact independent evaluation warning/reason codes driving `requiresEvaluationGuideReview`; `[]` when `false` |
| `blockingIssues` | `PlanValidationIssue[]` | Typed Tier 2 blocking findings (`severity = "blocking"`) |
| `warnings` | `PlanValidationIssue[]` | Typed current Tier 3 domain warnings, curriculum-baseline availability warnings, and still-present unedited AI-downgraded objective warnings (`severity = "warning"`, `requiresInstructorReview = true`) |
| `postEditDrift` | `PostEditDriftFinding[]` | Typed, scoped Tier 3 citation-drift findings (`[]` for manual plans and unedited AI drafts) |

#### `PlanValidationIssue` (Strict Shape)

- `code`: controlled non-empty validation code string
- `severity`: `"blocking"` (inside `blockingIssues`) or `"warning"` (inside `warnings`)
- `fieldPath`: non-empty canonical field path string (e.g., `"activities"`, `"competency_codes[1]"`, `"learning_objectives[obj-1]"`)
- `entityId`: optional stable local entity identifier (`objective_id`, `method_id`, `resource_id`, or offending code where applicable)
- `message`: non-empty French human-readable explanation
- `requiresInstructorReview`: `true` for Tier 3 warnings (omitted or `false` for Tier 2 blocking issues, which are hard-blocked rather than reviewable)

#### `PostEditDriftFinding` (Strict Shape)

- `code`: literal `"POST_EDIT_CITATION_DRIFT"`
- `severity`: literal `"warning"`
- `scopeKind`: `"section" | "objective"`
- `targetSection`: exact 8-value enum from ADR-04 §3.4 (`"objectives" | "competencies" | "methods" | "activities" | "resources" | "safety" | "assessment" | "general"`) — zero invented section values
- `objectiveId`: optional `objective_id` string (present when `scopeKind === "objective"`)
- `fieldPath`: non-empty canonical path string
- `message`: non-empty French explanation stating original AI citations apply to the unedited AI draft, not necessarily the modified content
- `requiresInstructorReview`: literal `true`

#### Contract Invariants

- `canApprove === (blockingIssues.length === 0)`
- `blockingCount === blockingIssues.length`
- `warningCount === warnings.length + postEditDrift.length`
- `requiresEvaluationGuideReview === (evaluationReviewReasons.length > 0)` (recomputed from Decision 3 §3.2 independent evidence conditions; never set from `source_references = []` alone)
- Every report binds to exactly one `revisionId`
- `validatedAt` is server-generated, never client-supplied
- Zero Layer A AI run provenance records (`ai_runs.warnings_json`, `ai_run_sources`, `ai_run_outputs`) are duplicated into `validation_report_json`

---

### 6.2 Strict Layer A / Layer B Separation

Preserving Decision 5 §5.1 verbatim:
- **Layer B (`session_template_versions.validation_report_json`):** Stores current-revision deterministic validation data only.
- **Layer A (Read-Only Sibling API DTO `aiRunProvenance`):** Projected directly from authoritative `ai_runs` / `ai_run_sources` / `ai_run_outputs` records (`warnings_json`, verified sources, model/provider/prompt/schema metadata, `citationCoverage`, `verifiedSourcesCount`) — never duplicated into mutable `validation_report_json` on `PATCH`. Returns `null` for manual plans (`ai_run_id = NULL`).

---

### 6.3 `reportSchemaVersion` vs. `ruleVersion` Semantics

Keep two orthogonal version dimensions strictly separate:

1. **Report schema version (`reportSchemaVersion = "1.0"`):** Identifies the serialized JSON structure of `PedagogicalPlanValidationReport`.
2. **Validation rule-set version (`CURRENT_PLAN_VALIDATION_RULE_VERSION = "plan-validation.v1"`):** Documented constant owned by the pure deterministic validator module.

**Rules:**
1. Every newly validated revision records `CURRENT_PLAN_VALIDATION_RULE_VERSION`.
2. An approved plan permanently freezes and retains the exact `ruleVersion` and `validation_report_json` under which it was approved (`spec4.md` §8.1).
3. Historical approved plans remain readable after future rule upgrades without silent mutation.
4. An unapproved draft (`draft` or `in_review`) whose stored `ruleVersion` differs from `CURRENT_PLAN_VALIDATION_RULE_VERSION` **cannot** be approved blindly.
5. A stale-rule draft must undergo explicit revalidation under the current `ruleVersion`; if revalidation changes warnings or drift findings, the Formateur must inspect the updated report before approval.
6. No premature rule-version DB registry or automatic migration engine is introduced in Ticket 08.

---

### 6.4 Synchronous `validated_revision_id` Binding

Maintain the strict invariant for every revision eligible for approval (extending Ticket 04's `0006_curriculum_revision_integrity.sql` pattern):

`validated_revision_id = revision_id = validation_report_json.revisionId`

Every successful AI Stage 5 persistence, manual `POST`, and draft `PATCH` must atomically inside the persistence transaction:
1. Run `validatePedagogicalPlanContent(...)` synchronously;
2. Run `detectPostEditCitationDrift(...)` for AI-assisted drafts when applicable;
3. Construct a complete `PedagogicalPlanValidationReport v1.0` with `revisionId = newRevisionId` and `ruleVersion = CURRENT_PLAN_VALIDATION_RULE_VERSION`;
4. Set `validated_revision_id = newRevisionId`; and
5. Persist content, `revision_id`, `validated_revision_id`, and `validation_report_json` atomically (never relying on asynchronous post-save validation and never leaving partial updates on failure).

---

### 6.5 PostgreSQL Structural Approval Guard (Defense-in-Depth)

Enforce a database-level `BEFORE INSERT OR UPDATE` lifecycle guard on `session_template_versions` (exact migration SQL finalized in ADR-07 / migration `0013`) rejecting any row entering `status = 'approved'` unless **all** of the following hold using **safe `jsonb_typeof` and pattern checks** (never unsafe casts that throw ambiguous errors on malformed JSON):

- `validated_revision_id IS NOT NULL` and `validated_revision_id = revision_id`;
- `validation_report_json IS NOT NULL` and `jsonb_typeof(validation_report_json) = 'object'`;
- `jsonb_typeof(validation_report_json->'reportSchemaVersion') = 'string'` and `validation_report_json->>'reportSchemaVersion' = '1.0'`;
- `jsonb_typeof(validation_report_json->'revisionId') = 'string'` and `validation_report_json->>'revisionId' = revision_id::text`;
- `jsonb_typeof(validation_report_json->'ruleVersion') = 'string'` and `length(trim(validation_report_json->>'ruleVersion')) > 0`;
- `jsonb_typeof(validation_report_json->'validatedAt') = 'string'` and `length(trim(validation_report_json->>'validatedAt')) > 0`;
- `jsonb_typeof(validation_report_json->'canApprove') = 'boolean'` and `(validation_report_json->'canApprove') = 'true'::jsonb`;
- `jsonb_typeof(validation_report_json->'blockingIssues') = 'array'` and `jsonb_array_length(validation_report_json->'blockingIssues') = 0`;
- `jsonb_typeof(validation_report_json->'blockingCount') = 'number'` and `(validation_report_json->>'blockingCount') ~ '^[0-9]+$'` and `(validation_report_json->>'blockingCount')::integer = 0`;
- `jsonb_typeof(validation_report_json->'warnings') = 'array'` and `jsonb_typeof(validation_report_json->'postEditDrift') = 'array'`;
- `jsonb_typeof(validation_report_json->'warningCount') = 'number'` and `(validation_report_json->>'warningCount') ~ '^[0-9]+$'` and `(validation_report_json->>'warningCount')::integer = jsonb_array_length(validation_report_json->'warnings') + jsonb_array_length(validation_report_json->'postEditDrift')`;
- `jsonb_typeof(validation_report_json->'requiresEvaluationGuideReview') = 'boolean'` and `jsonb_typeof(validation_report_json->'evaluationReviewReasons') = 'array'`.

**Critical database safety boundary:** PostgreSQL's guard is a **structural safety net** covering every status-transition path (including direct SQL writes), **not** proof that Node ran every deterministic business rule. It never replaces Node validation or live approval-time recomputation; missing, malformed, or mistyped JSON fields fail closed cleanly.

---

### 6.6 Dual Approval Gate (Inside the Locked Approval Transaction)

Approval executes under ADR-05 §5's exact deadlock-free lock hierarchy (`subjects FOR SHARE` → `curriculum_versions FOR SHARE` → `session_templates FOR UPDATE` → `session_template_versions FOR UPDATE, ordered by id ASC`; reading immutable `ai_run_outputs` for drift uses plain MVCC `SELECT` with zero `background_jobs`/`ai_runs` locks) and enforces four sequential gates:

1. **Gate 1 — Curriculum & lifecycle eligibility:** Pinned `curriculum_versions.status === 'approved'` (`409 CURRICULUM_NOT_APPROVED` otherwise) and `session_template_versions.status ∈ { 'draft', 'in_review' }` (ADR-01 / ADR-02 lifecycle conflict otherwise).
2. **Gate 2 — Optimistic concurrency:** `version.revision_id === expectedRevisionId` (`409 CONFLICT` if stale — never approve a concurrently edited revision).
3. **Gate 3 — Stored report & rule freshness:** `validated_revision_id === revision_id`, `validation_report_json.revisionId === revision_id`, supported `reportSchemaVersion`, `validation_report_json.ruleVersion === CURRENT_PLAN_VALIDATION_RULE_VERSION`, and internal consistency of `canApprove` and counts (`409 CONFLICT` if stale, malformed, inconsistent, or validated under an older `ruleVersion` — never silently refresh and approve in the same request without Formateur review).
4. **Gate 4 — Live transactional recomputation:** Inside the locked transaction, re-run `validatePedagogicalPlanContent(...)` against live locked authoritative curriculum registries (+ `detectPostEditCitationDrift(...)` for AI-assisted drafts) and compare the live result against the stored report via the deterministic semantic fingerprint (§6.7):
   - **Tier 1 integrity failure:** Reject approval under established integrity-error handling (never approve).
   - **Tier 2 blocking finding:** Reject with `422 VALIDATION_FAILED` (never approve).
   - **Materially changed warning/drift fingerprint vs. stored report:** Reject with `409 CONFLICT` so the Formateur must inspect the refreshed report before confirming approval.
   - **Identical semantic fingerprint & zero Tier 2 blockers:** Proceed to ADR-07 explicit Formateur acknowledgement checks, then atomically set `status = 'approved'`, link any prior current approved version via `superseded_by_id`, freeze `validation_report_json` + `ruleVersion`, and emit `audit_events`.

---

### 6.7 Deterministic Semantic Warning Fingerprint

To detect materially changed warnings or drift findings between the stored report and Gate 4's live recomputation without false diffs from message wording or serialization order, compare the normalized semantic multiset of findings using **typed identity fields** (never human-readable `message` alone):

- For `warnings` (`PlanValidationIssue`): `(code, severity, fieldPath, entityId ?? null, requiresInstructorReview)`
- For `postEditDrift` (`PostEditDriftFinding`): `(code, severity, scopeKind, targetSection, objectiveId ?? null, fieldPath, requiresInstructorReview)`
- Plus evaluation review state: `(requiresEvaluationGuideReview, sorted(unique(evaluationReviewReasons)))`

**Comparison invariants:**
- Independent of array ordering and JSON property ordering (canonical sort before comparison).
- Deterministic duplicate semantics: pure validator deduplicates identical findings per rule (or preserves exact normalized multiset counts if multiple distinct entities share a code via distinct `fieldPath`/`entityId`).
- Detects any added, removed, or re-scoped warning/drift identity or review requirement without requiring a persisted hash column.

---

### 6.8 Mandatory Separation: `canApprove` vs. Formateur Human Acknowledgement

**`canApprove === true` means strictly: zero Tier 2 blocking issues remain.**

It does **not** mean:
- Required Tier 3 warnings (`RESOURCE_FEASIBILITY_UNVERIFIED`, `PRACTICAL_RESOURCES_MISSING`, `SAFETY_INSTRUCTIONS_MISSING`, `MISSING_EVALUATION_CRITERIA_MAPPING`, `POST_EDIT_CITATION_DRIFT`, etc.) were acknowledged;
- Equipment availability was verified or practical safety was proven;
- Post-edit citation drift was semantically resolved; or
- The Formateur completed required human review.

**Boundary with ADR-07 & ADR-09:**
- `validation_report_json.canApprove` determines **deterministic validation eligibility only**.
- Approval must **never** infer human acknowledgement merely from `canApprove === true`.
- The required acknowledgement set derives strictly from **current revision Tier 3 findings** requiring instructor review (historical Layer A AI provenance warnings remain visible read-only without automatically acting as current Tier 3 acknowledgements unless an independently defined current warning requires review).
- **ADR-07** owns the approval workflow, request acknowledgement payload, and `in_review` stale-rule transition ergonomics; **ADR-09** owns audit-event persistence for recorded acknowledgements.

---

### 6.9 Shared Contract Ownership & Implementation Prerequisites

| Layer / ADR | Owned Responsibility |
|---|---|
| Pure TypeScript validator (`services/api/src/domain/`) | `validatePedagogicalPlanContent(...)`, `detectPostEditCitationDrift(...)`, `CURRENT_PLAN_VALIDATION_RULE_VERSION`, semantic fingerprint comparison |
| Shared contracts (`packages/contracts`) | Strict Zod `PedagogicalPlanValidationReport v1.0`, `PlanValidationIssue`, `PostEditDriftFinding`, `aiRunProvenance` read DTO |
| Node Application API & Worker (`services/api`) | Synchronous validation execution, atomic `validated_revision_id` + `validation_report_json` persistence, Gate 1–4 approval transaction, Layer A read projection |
| PostgreSQL (`database/migrations/0013+`) | `session_template_versions` columns (`revision_id`, `validated_revision_id`, `validation_report_json`) and safe `BEFORE INSERT OR UPDATE` structural approval guard |
| **ADR-07** *(Pending)* | Approval authorization, Tier 3 acknowledgement payload, lifecycle/concurrency triggers, `in_review` revalidation ergonomics, migration `0013` design |
| **ADR-09** *(Pending)* | Audit-event schema for recorded acknowledgements & provenance/immutability trigger hardening |
| **ADR-10** *(Pending)* | REST API endpoints, Formateur UI presentation of Layer A / Layer B reports, and offline deterministic test strategy |

*Repository-verified implementation gap:* `session_templates`, `session_template_versions`, their lifecycle triggers, and `PedagogicalPlanValidationReport v1.0` contracts do not yet exist in the repository and will be built only after ADR-07 through ADR-10 and implementation planning are approved.

---

## ADR-06 Decision Summary *(Closed — All 6 Decisions Accepted)*

- **Decision 1:** Evidence sufficiency when `source_references = []` — **Accepted** *(Option 3 + corrected objective classification & independent evaluation-guide warning)*
- **Decision 2:** Strict documentary-role alignment matrix — **Accepted** *(Option 1 + explicit 4-condition `baseline:criterion:*` & precedence rules)*
- **Decision 3:** Stage 4 deterministic validation rules & severity classification — **Accepted** *(Option 1 + 3-way duration authority, fresh evaluation-review recomputation, explicit resource/safety review & shared pure validator)*
- **Decision 4:** Authoritative learning-objective classification rules — **Accepted** *(Option 2 + verbatim `baseline:objective:*`, strict PDM-backed derivation, mixed-origin/edit downgrades & ADR-04 §3.3 amendment)*
- **Decision 5:** Validation parity, post-edit citation drift & warning lifecycle — **Accepted** *(Option 1 + two-layer provenance separation, scoped Tier 3 drift & manual parity)*
- **Decision 6:** Validation report contract, `ruleVersion`, `validated_revision_id` binding & approval eligibility — **Accepted** *(Option 1 + safe PostgreSQL guard, semantic warning fingerprint & `canApprove` vs. human acknowledgement separation)*

---

# ADR-07 — Approval, Authorization & Concurrency

- **Status:** **Accepted (Closed)** *(Decisions 1–4 Accepted & Cross-Audited — 2026-11-27)*
- **Last Updated:** 2026-11-27
- **Scope:** Explicit Formateur approval acknowledgement contract for Layer B Tier 3 warnings, Formateur authorization & anti-enumeration boundaries, review/retirement lifecycle transitions & stale-rule ergonomics, and PostgreSQL schema / composite hierarchical integrity / lifecycle trigger / concurrency blueprint (migration `0013`).
- **Unchanged Upstream Guarantees:** Preserves ADR-01 through ADR-06 (including ADR-05 §5 deadlock-free lock hierarchy, ADR-06 Decision 6 Gates 1–4 and PostgreSQL structural approval guard, Layer A / Layer B provenance separation, and Ticket 06 `source_grounding_check` v1.0 unchanged).

---

## Decision 1 — Explicit Formateur Approval Acknowledgement Contract for Tier 3 Warnings

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Explicit Typed Warning-Code Acknowledgement Set (`acknowledgedWarningCodes: string[]` + optional `approvalNote`), verified against Gate 4's live Layer B Tier 3 findings and immutably snapshotted on the approved `session_template_versions` row.**

**Rationale:**
- Explicit warning-code acknowledgements are stronger than a single boolean because the caller identifies which current warning categories the Formateur actually reviewed.
- Submitting a unique code set avoids repetitive per-instance request payloads and keeps approval ergonomic within `spec4.md` §16.2's 15-minute preparation goal.
- Persisting every individual finding instance in the immutable snapshot preserves complete audit granularity even when multiple findings share one code.
- Making `approvalNote` optional supports contextual Formateur remarks without forcing boilerplate text for every warning.
- ADR-06 Gate 2 (`expectedRevisionId`) and Gate 4 (live semantic-fingerprint equality) bind the submitted code set cryptographically/transactionally to the exact reviewed revision and live findings.

### 1.1 Approval Request Contract (`POST .../approve`)

Reusing the trimming and max-length conventions established in `packages/contracts/src/curriculum.ts:193-196` (`curriculumApprovalRequestSchema`), the strict request contract contains:

- **`expectedRevisionId`:** Required UUID (ADR-02 §2.7 optimistic concurrency).
- **`acknowledgedWarningCodes`:** Array of unique known Layer B acknowledgeable warning-code strings; defaults to `[]` when omitted.
- **`approvalNote`:** Optional trimmed string, maximum `2000` characters (`"La note d'approbation ne peut pas dépasser 2000 caractères."`).

**Strict validation rules:**
- Enforce strict object shape (no unexpected fields) and reject malformed types/values.
- Validate every entry against the authoritative closed allowlist of known acknowledgeable Layer B Tier 3 warning codes (`MISSING_EVALUATION_CRITERIA_MAPPING`, `RESOURCE_FEASIBILITY_UNVERIFIED`, `PRACTICAL_RESOURCES_MISSING`, `SAFETY_INSTRUCTIONS_MISSING`, `OFFICIAL_DURATION_DEVIATION`, `PDM_SOURCE_NOT_PROVIDED`, `GUIDE_EVALUATION_NOT_AVAILABLE`, `GUIDE_PEDAGOGIQUE_NOT_AVAILABLE`, current-revision `OBJECTIVE_CLASSIFICATION_DOWNGRADED`, and `POST_EDIT_CITATION_DRIFT`).
- Reject unknown warning codes (including misspelled/fabricated codes and Layer A-only provenance codes) and reject duplicate entries — **never** silently normalize misspelled codes or silently deduplicate client input.
- Clients **cannot** supply acknowledgement snapshots, actor IDs (`approved_by` / `acknowledgedBy`), or timestamps (`approved_at` / `acknowledgedAt`); all are strictly server-owned.

### 1.2 Exact Required Warning-Code Set (Derived After Gate 4)

Only **after** ADR-06 Decision 6 Gates 1–4 succeed inside the locked approval transaction, Node derives the required acknowledgement set exclusively from **Gate 4's live recomputed Layer B report**:

```ts
const requiredCodes = unique([
  ...liveReport.warnings
    .filter((warning) => warning.requiresInstructorReview)
    .map((warning) => warning.code),
  ...liveReport.postEditDrift
    .filter((finding) => finding.requiresInstructorReview)
    .map((finding) => finding.code),
]);
```

**Mandatory derivation rules:**
1. Derived strictly from Gate 4's live recomputed Layer B report — never from a client-supplied warning list or a stale stored report.
2. Never use `warningCount` as a proxy for required acknowledgements.
3. Exclude any finding where `requiresInstructorReview !== true`.
4. Never include historical Layer A AI provenance warnings (`ai_runs.warnings_json`).
5. Never require acknowledgement for `NO_MODEL_CITATIONS_PROVIDED` (see §1.6).
6. Include `OBJECTIVE_CLASSIFICATION_DOWNGRADED` **only** when present in the current Layer B `liveReport.warnings[]` with `requiresInstructorReview === true`.
7. Retain **all** individual finding instances for the immutable snapshot (§1.4–§1.5), even though request comparison uses unique warning codes.
8. Comparison is strictly set-based and independent of array ordering; acknowledgement can never bypass Gates 1–4.

### 1.3 Exact Set-Alignment Rules & Deterministic HTTP Error Semantics

| Case | Condition | HTTP Status & Error Code | Behavior |
|---|---|---|---|
| **A — Missing required code(s)** | `requiredCodes \ acknowledgedWarningCodes ≠ ∅` | `422 VALIDATION_FAILED` | Reject approval; return deterministic `error.details` listing every unacknowledged required code with a clear French message stating explicit Formateur review and confirmation are required before approval. Never silently fill in missing codes. |
| **B — Known stale / spurious code(s)** | `acknowledgedWarningCodes \ requiredCodes ≠ ∅` (all entries are valid allowlisted Layer B codes, e.g., resolved warning from an older view, inapplicable code, or finding with `requiresInstructorReview !== true`) | `409 CONFLICT` | Reject approval so stale clients cannot approve against a different warning state. |
| **C — Unknown warning code(s)** | Any entry outside the authoritative known Layer B warning-code allowlist (including fabricated/misspelled codes or Layer A-only codes) | `422 VALIDATION_FAILED` | Reject immediately at strict request/allowlist validation; never treat unknown codes as stale known codes. |
| **D — Duplicate code(s)** | Duplicate entries inside `acknowledgedWarningCodes` | `422 VALIDATION_FAILED` | Reject immediately; never silently deduplicate client input. |
| **E — Exact set equality** | `set(acknowledgedWarningCodes) === set(requiredCodes)` (order-independent) | Proceed | Continue to atomic acknowledgement snapshot persistence and approval commit. |
| **F — No required acknowledgements** | `requiredCodes.length === 0` and `acknowledgedWarningCodes = []` (or omitted) | Proceed | Approval succeeds cleanly without requiring any artificial boolean flag or empty note. |

### 1.4 Multiple Findings Sharing One Warning Code

When multiple individual findings share the same warning code (for example, `POST_EDIT_CITATION_DRIFT` on `activities`, on `learning_objectives[obj-1]`, and on `resources`), the request acknowledges the unique code once (`{ "acknowledgedWarningCodes": ["POST_EDIT_CITATION_DRIFT"] }`) — sufficient at the request level because the review UI displays all current finding instances for that code and Gate 4's semantic fingerprint guarantees the live findings match what was reviewed.

Inside the approval transaction, Node **must snapshot every individual finding instance** matching the acknowledged codes — **never** collapsing the snapshot to one record per code. Each snapshotted finding retains its exact ADR-06 Decision 6 typed identity fields (zero invented fields):
- For `warnings[]` instances (`PlanValidationIssue`): `code`, `severity`, `fieldPath`, optional `entityId`, `requiresInstructorReview`.
- For `postEditDrift[]` instances (`PostEditDriftFinding`): `code`, `severity`, `scopeKind`, `targetSection`, optional `objectiveId`, `fieldPath`, `requiresInstructorReview`.

### 1.5 Immutable Acknowledgement Record on the Approved Version

Persist the following server-derived fields atomically on the approved `session_template_versions` row inside the locked approval transaction (exact column definitions & immutability trigger finalized in ADR-07 Decision 4 / migration `0013`, noting `session_template_versions` does not exist in the repository yet):

- `approved_by`: authenticated Formateur actor ID (server-derived from session claims).
- `approved_at`: server-generated UTC timestamp (`now()`).
- `approval_note`: nullable trimmed note (max 2,000 chars).
- `acknowledged_warnings_json`: immutable JSONB snapshot containing:
  - `revisionId`: exact approved `revision_id`
  - `ruleVersion`: exact `CURRENT_PLAN_VALIDATION_RULE_VERSION` verified at Gate 4
  - `acknowledgedBy`: authenticated Formateur actor ID (`=== approved_by`)
  - `acknowledgedAt`: server-generated UTC timestamp (`=== approved_at`)
  - `acknowledgedWarningCodes`: exact canonically sorted unique acknowledged code array (`[]` when none)
  - `acknowledgedFindings`: array of **every individual current Layer B finding instance** requiring instructor review (`[]` when none)

**Post-approval immutability:** Once `status = 'approved'` commits, `approved_by`, `approved_at`, `approval_note`, `acknowledged_warnings_json`, `validation_report_json`, and `ruleVersion` are permanently immutable (enforced by `session_template_versions` lifecycle trigger alongside ADR-02 and ADR-06 Decision 6).

### 1.6 Strict Layer A / Layer B Separation (`NO_MODEL_CITATIONS_PROVIDED` Excluded)

**`NO_MODEL_CITATIONS_PROVIDED` remains strictly read-only Layer A AI provenance** (projected via sibling `aiRunProvenance` per ADR-06 Decisions 5 & 6):
- Must **not** be added to `requiredCodes`.
- Must **not** be included in `acknowledgedWarningCodes` (outside the Layer B acknowledgement allowlist).
- Must **not** be copied into `acknowledged_warnings_json`.
- Must **not** independently block approval after ADR-06 Gates 1–4 pass, and must **not** be fabricated into a current Layer B finding.
- The same rule applies to all other historical Layer A warnings (`STRUCTURED_OUTPUT_REPAIRED`, `PDM_RETRIEVAL_NOT_FOUND`, `ENRICHMENT_NOT_INDEXED_YET`) unless independently represented as a current Layer B finding requiring review (such as current-revision `OBJECTIVE_CLASSIFICATION_DOWNGRADED`). Historical Layer A provenance stays permanently readable after approval.

### 1.7 Explicit Separation from System Verification

Cross-referencing **ADR-06 Decision 3 §3.3** and **Decision 6 §6.8**: Formateur acknowledgement records **explicit human review and acceptance of responsibility for proceeding despite the warnings** — it **never** means the system verified physical equipment/resource availability, proved practical feasibility or safety, proved semantic entailment for edited objectives, resolved citation drift, or independently verified real-world inspection.

Specifically, `RESOURCE_FEASIBILITY_UNVERIFIED`, `PRACTICAL_RESOURCES_MISSING`, `SAFETY_INSTRUCTIONS_MISSING`, and `POST_EDIT_CITATION_DRIFT` remain intact as warnings inside the approved version's immutable `validation_report_json` alongside the separate `acknowledged_warnings_json` snapshot — never renamed or converted into success statuses upon acknowledgement.

### 1.8 Exact Approval Transaction Order & ADR-09 Audit Boundary

Inside the locked approval transaction (preserving ADR-05 §5's exact deadlock-free lock hierarchy — no additional locks introduced):

1. **ADR-06 Gate 1:** Curriculum and lifecycle eligibility (`409 CURRICULUM_NOT_APPROVED` / lifecycle conflict).
2. **ADR-06 Gate 2:** Optimistic concurrency `version.revision_id === expectedRevisionId` (`409 CONFLICT`).
3. **ADR-06 Gate 3:** Stored `validation_report_json`, `validated_revision_id`, `reportSchemaVersion`, and `ruleVersion` freshness (`409 CONFLICT`).
4. **ADR-06 Gate 4:** Live transactional recomputation (`validatePedagogicalPlanContent` + `detectPostEditCitationDrift`) + deterministic semantic-fingerprint match (`422 VALIDATION_FAILED` / `409 CONFLICT`).
5. **ADR-07 Decision 1:** Exact `acknowledgedWarningCodes` set validation against Gate 4's live Layer B findings (`422 VALIDATION_FAILED` / `409 CONFLICT`).
6. **Atomic Commit:** Persist immutable `approved_by`, `approved_at`, `approval_note`, `acknowledged_warnings_json`, link prior current approved version via `superseded_by_id` if present, and transition `status = 'approved'` (guarded by ADR-06 §6.5's PostgreSQL trigger).
7. **Audit Emission (ADR-09):** Pass the exact acknowledged warning-code set and finding snapshot summary to the audit layer to emit the append-only `audit_events` record.

**Ownership boundary with ADR-09:** Decision 1 owns the approval request acknowledgement contract, server-side exact-set validation, and the authoritative immutable `acknowledged_warnings_json` snapshot on `session_template_versions`. **ADR-09** exclusively owns exact `audit_events` action names, metadata envelope schemas, correlation fields, and append-only audit persistence semantics.

---

## Decision 2 — Formateur Authorization Boundary, Anti-Enumeration & Subject-Scoped Ownership Policy

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Strict Pilot Subject-Ownership Policy via Centralized `subject-access.ts`, Uniform `403 RESOURCE_NOT_ACCESSIBLE` Anti-Enumeration, Complete Parent-Child Tuple Verification, In-Transaction Ownership Re-Verification, and Worker-Side Claim/Commit Authorization Freshness.**

**Rationale:** Preserves 100% consistency with Tickets 03–07, prevents cross-Formateur and cross-template IDOR attacks, eliminates existence-oracle leaks, cleanly separates authentication (`401`) from role authorization (`403`) and PostgreSQL ownership (`403`), and avoids premature multi-instructor permission sprawl (`spec4.md` §1.5, ADR-02 §2.2).

### 2.1 Verified Repository Baseline & Discrepancies Found

Direct inspection of `services/api/src/http/session.ts`, `services/api/src/http/errors.ts`, `services/api/src/http/validation.ts`, `services/api/src/services/subject-access.ts`, `services/api/src/app.ts`, `services/api/src/routes/ai-routes.ts`, and `services/api/src/routes/curriculum-routes.ts` confirmed:

- **`requireAuth(env)` (`session.ts:68-80`):** Validates `ipa_session` HS256 JWT cookie; rejects missing/invalid sessions with `401 UNAUTHENTICATED` (`unauthenticatedError()`).
- **`requireRole("formateur")` (`session.ts:83-91`):** Verifies `req.session?.roles.includes("formateur")`; rejects non-Formateurs with `403 RESOURCE_NOT_ACCESSIBLE` (`forbiddenError()`).
- **`validate(...)` (`validation.ts:17-50`, `errors.ts:48-54`):** Parses `body`, `params`, and `query` into `req.validated` (Express 5 read-only `req.query` compatibility); rejects malformed UUIDs or schema errors with `400 VALIDATION_FAILED`.
- **`subject-access.ts` (`lines 16-191`):** Enforces `subjects.created_by === actorId` across subjects, curriculum versions, issues, sources, amendments, compatibilities, and re-review flags, returning uniform `403 RESOURCE_NOT_ACCESSIBLE` (`forbiddenError()`) on both missing and unowned IDs.
- **Verified middleware-order discrepancy (`app.ts:39-48`):** Currently `createApp` registers global `app.use(express.json({ limit: "100kb" }))` at **line 41** — *before* `app.use(requestContext(deps.logger))` (line 42) and *before* router-level `requireAuth` / `requireRole("formateur")` (`ai-routes.ts:39-40`). As a result, malformed JSON (`entity.parse.failed` → `400`) or payloads `> 100kb` (`entity.too.large` → `413`) currently short-circuit *before* authentication (`401`), role checks (`403`), and `request_id` initialization (`errors.ts:72` falls back to `"unknown"`).
- **Verified schema & route gaps:** `session_templates`, `session_template_versions`, their composite FKs, and Ticket 08's session-template/plan routes do not yet exist in the repository (`ai-routes.ts` currently exposes Ticket 06/07 `/api/ai/runs/*` endpoints only).

### 2.2 Authorization Middleware Order & `express.json()` Clarification

Target middleware order for protected Ticket 08 operations (`03-code-standards.md` §5):

1. Request ID (`requestContext` — must run before body parsing so every error envelope carries a valid `request_id`).
2. Request logging (`requestContext`).
3. `requireAuth(env)` → `401 UNAUTHENTICATED` on missing/invalid session (identity from validated server-side session claims only).
4. `requireRole("formateur")` → `403 RESOURCE_NOT_ACCESSIBLE` on authenticated non-Formateur roles (strictly before route-specific parameter/body validation).
5. Request-specific body parsing & Zod param/query/body validation → `400 VALIDATION_FAILED` on malformed UUID syntax or schema violations.
6. Centralized service ownership check (`subject-access.ts`) → uniform `403 RESOURCE_NOT_ACCESSIBLE` on missing/unowned/mismatched UUIDs.
7. Locked transaction with in-transaction ownership & parent-child tuple re-verification for mutations.

**`express.json()` implementation requirement (preserving public `/api/auth` compatibility):** Because `app.ts:41` currently mounts `express.json` globally before routers, Ticket 08 implementation must move `requestContext(deps.logger)` ahead of body parsing and mount `express.json({ limit: "100kb" })` at router scope — keeping `/api/auth` parsing intact while mounting `express.json` **after** `requireAuth` and `requireRole("formateur")` on protected Ticket 08 routers (and compatible protected routers without breaking existing public/health endpoints). That guarantees unauthenticated callers receive `401` and non-Formateurs receive `403` even on malformed JSON or oversized payloads, without exposing protected resource state.

### 2.3 Centralized Subject-Ownership Helpers (`services/api/src/services/subject-access.ts`)

Extend `subject-access.ts` (never scattering ad-hoc ownership SQL across route handlers) with three typed helpers compatible with existing `DbExecutor` and `forbiddenError()` conventions:

1. **`assertSequenceAccess(db, actorId, sequenceId)`:**
   - Resolves `sequences → modules → curriculum_versions → subjects` via authoritative relational joins.
   - Verifies `subjects.created_by === actorId`; throws uniform `403 RESOURCE_NOT_ACCESSIBLE` if missing or unowned.
   - Returns authoritative server-derived `{ subjectId, curriculumVersionId, moduleId }`.
2. **`assertSessionTemplateAccess(db, actorId, sessionTemplateId)`:**
   - Resolves `session_templates → subjects` (and verifies consistency with pinned `curriculum_version_id` and `sequence_id` enforced by ADR-07 Decision 4's composite FKs).
   - Verifies `subjects.created_by === actorId`; throws uniform `403 RESOURCE_NOT_ACCESSIBLE` if missing or unowned.
   - Returns authoritative `{ subjectId, curriculumVersionId, sequenceId }`.
3. **`assertSessionTemplateVersionAccess(db, actorId, sessionTemplateId, versionId)`:**
   - Resolves `session_template_versions → session_templates → subjects`.
   - Verifies version existence, **`version.session_template_id === sessionTemplateId`**, `subjects.created_by === actorId`, and consistent template-to-subject / template-to-curriculum-version relationships; throws uniform `403 RESOURCE_NOT_ACCESSIBLE` on missing, unowned, or mismatched tuples.
   - Returns authoritative `{ subjectId, curriculumVersionId, sequenceId, sessionTemplateId, versionId }`.

### 2.4 Complete Ownership & Parent-Child Tuple Integrity (IDOR Defense)

Owning two individual UUIDs never authorizes an arbitrary combination. Every nested operation must verify the full applicable chain:

`subject → curriculum_version → sequence → session_template → session_template_version`

1. Subject belongs to authenticated Formateur (`subjects.created_by === actorId`).
2. Curriculum version belongs to that subject (`curriculum_versions.subject_id === subject.id`).
3. Sequence belongs to that curriculum version & subject (`sequences → modules → curriculum_versions`).
4. Session template belongs to that subject, pinned curriculum version, and sequence (database-enforced composite FK dependency finalized in **ADR-07 Decision 4**).
5. Session template version belongs strictly to the requested `session_template_id`.

*IDOR example:* A Formateur owning `sessionTemplate-A` who calls `PATCH /api/session-templates/sessionTemplate-A/versions/version-B` (or `approve` / `reject` / `archive` / `in_review`) where `version-B` belongs to `sessionTemplate-B` is rejected with uniform `403 RESOURCE_NOT_ACCESSIBLE` even if they own `sessionTemplate-A` (or both templates).

### 2.5 Uniform Anti-Enumeration Error Contract

| Request Condition | HTTP Status & Error Code |
|---|---|
| Missing or invalid `ipa_session` cookie | `401 UNAUTHENTICATED` |
| Authenticated non-Formateur role (e.g., future `apprenant`) | `403 RESOURCE_NOT_ACCESSIBLE` |
| Authenticated Formateur + malformed UUID param syntax | `400 VALIDATION_FAILED` |
| Authenticated Formateur + invalid request body/query schema | `400 VALIDATION_FAILED` *(or `422 VALIDATION_FAILED` for domain/acknowledgement validation)* |
| Authenticated Formateur + valid UUID that does not exist | `403 RESOURCE_NOT_ACCESSIBLE` |
| Authenticated Formateur + resource owned by another Formateur | `403 RESOURCE_NOT_ACCESSIBLE` |
| Authenticated Formateur + mismatched parent-child tuple or cross-subject ID | `403 RESOURCE_NOT_ACCESSIBLE` |
| Authenticated Formateur + valid owned resource & valid parent-child tuple | Continue |

Missing, unowned, and mismatched protected UUIDs use the exact same `forbiddenError()` response envelope, message, and status (`403`) — zero `404 NOT_FOUND` existence oracle and zero unguarded pre-ownership lookups.

### 2.6 Endpoint & Operation Authorization Inventory

*(Existing routes marked **[Existing]**; planned Ticket 08 routes marked **[Planned — final URL paths in ADR-10]**.)*

| Operation | Status | Auth + Role | Ownership Helper & Tuple Check | Re-verified In Tx? | Server-Derived Context |
|---|---|---|---|---|---|
| Create `session_template` from sequence | **[Planned]** | `requireAuth` + `formateur` | `assertSequenceAccess(sequenceId)` (+ optional `sourceSeanceId` verified inside same `sequenceId`) | **Yes** | `actorId`, `subjectId`, `curriculumVersionId`, `moduleId` |
| List `session_templates` (by subject / curriculum version / sequence) | **[Planned]** | `requireAuth` + `formateur` | `assertSubjectAccess` / `assertVersionAccess` / `assertSequenceAccess` | Read-only scoped | `subjectId`, `curriculumVersionId` |
| Retrieve `session_template` detail | **[Planned]** | `requireAuth` + `formateur` | `assertSessionTemplateAccess(sessionTemplateId)` | Read-only scoped | `subjectId`, `curriculumVersionId`, `sequenceId` |
| Update eligible `session_template` metadata (if supported) | **[Planned]** | `requireAuth` + `formateur` | `assertSessionTemplateAccess(sessionTemplateId)` | **Yes** | `subjectId`, `curriculumVersionId`, `sequenceId` |
| Create manual `session_template_version` | **[Planned]** | `requireAuth` + `formateur` | `assertSessionTemplateAccess(sessionTemplateId)` | **Yes** | `actorId`, `subjectId`, `curriculumVersionId` |
| List `session_template_versions` | **[Planned]** | `requireAuth` + `formateur` | `assertSessionTemplateAccess(sessionTemplateId)` | Read-only scoped | `subjectId`, `curriculumVersionId` |
| Retrieve `session_template_version` detail (with `aiRunProvenance`) | **[Planned]** | `requireAuth` + `formateur` | `assertSessionTemplateVersionAccess(sessionTemplateId, versionId)` | Read-only scoped | `subjectId`, `curriculumVersionId`, `aiRunId` |
| Edit draft (`PATCH` version) | **[Planned]** | `requireAuth` + `formateur` | `assertSessionTemplateVersionAccess(sessionTemplateId, versionId)` | **Yes** | `actorId`, `subjectId`, `curriculumVersionId` |
| Transition draft → `in_review` | **[Planned]** | `requireAuth` + `formateur` | `assertSessionTemplateVersionAccess(sessionTemplateId, versionId)` | **Yes** | `actorId`, `subjectId`, `curriculumVersionId` |
| Approve plan version (`POST .../approve`) | **[Planned]** | `requireAuth` + `formateur` | `assertSessionTemplateVersionAccess(sessionTemplateId, versionId)` | **Yes** | `actorId`, `approvedBy`, `approvedAt`, `subjectId`, `curriculumVersionId` |
| Reject / Archive plan version | **[Planned]** | `requireAuth` + `formateur` | `assertSessionTemplateVersionAccess(sessionTemplateId, versionId)` | **Yes** | `actorId`, `subjectId`, `curriculumVersionId` |
| Enqueue `pedagogical_plan_generation` AI run | **[Planned]** | `requireAuth` + `formateur` | `assertSessionTemplateAccess(sessionTemplateId)` | **Yes** | `requestedBy`, `subjectId`, `curriculumVersionId`, `sessionTemplateId` |
| Read AI run status, events, outputs & provenance (`/api/ai/runs/*`) | **[Existing]** *(extended for plan workflow)* | `requireAuth` + `formateur` | `ai_runs` joined to `subjects.created_by === actorId` (`ai-runs-service.ts`) | Read-only scoped | `subjectId`, `curriculumVersionId`, `sessionTemplateId` |
| Manual AI run retry (`POST /api/ai/runs/:runId/retry`) | **[Existing]** *(extended for plan preflight)* | `requireAuth` + `formateur` | `ai_runs → subjects.created_by === actorId` + `session_template` tuple match | **Yes** | `actorId`, `subjectId`, `curriculumVersionId`, `sessionTemplateId` |

Every operation uses uniform `401` / `403` / `400` error behavior per §2.5.

### 2.7 In-Transaction Ownership Re-Verification & ADR-05 §5 Lock Hierarchy

Pre-transaction ownership checks are never sufficient for mutations. Every mutating operation in §2.6 re-verifies `subjects.created_by === actorId` and complete parent-child tuple consistency **inside its locked PostgreSQL transaction** before writing or committing:

- **Preserves ADR-05 §5's verified deadlock-free lock hierarchy (`background_jobs` → `ai_runs` → `subjects` → `curriculum_versions` → `instructor_amendments` → `amendment_version_compatibilities` → `session_templates` → `session_template_versions`):**
  - Locking `subjects (FOR SHARE)` before child rows blocks any concurrent `UPDATE subjects` (including `created_by` reassignment, which acquires `FOR NO KEY UPDATE`) or `DELETE FROM subjects` (PostgreSQL `FOR SHARE` strictly conflicts with both `FOR UPDATE` and `FOR NO KEY UPDATE`), while remaining compatible with concurrent `FOR SHARE` readers on other templates of the same subject and strictly serializing against `approveCurriculumVersion`'s `subjects (FOR UPDATE)`.
  - Zero new lock-order edges are introduced. Exact composite FK constraints proving `(subject_id, curriculum_version_id, sequence_id, source_seance_id)` and `(session_template_id, subject_id)` consistency are finalized in **ADR-07 Decision 4**.

### 2.8 Server-Derived Authority & Zero Trust in Client Fields

Protected Ticket 08 operations **never** accept client-supplied fields as authorization or ownership grants:
- Forbidden/ignored as authority grants: `actorId`, `createdBy`, `approvedBy`, `role`, `subjectId` on template/version routes, `curriculumVersionId` on template/version routes, or any client-supplied membership/ownership claim.
- `actorId` derives strictly from `requireSession(req).sub`; `role` derives strictly from verified server-side session claims; ownership derives strictly from PostgreSQL `subjects.created_by === actorId`; `subjectId` and `curriculumVersionId` derive strictly from authorized DB relationships (e.g., from `sequenceId` on template creation, and from pinned `session_template` on version/run operations). Client-supplied UUIDs identify target resources only — never permission.

### 2.9 Worker-Side Authorization Freshness (ADR-03 §4.3)

Enqueue-time authorization is never a permanent authorization grant:

1. **Worker claim-time verification:** Before running retrieval or calling Python, the worker re-verifies against live PostgreSQL: `subjects.created_by === ai_runs.requested_by`, `session_template.subject_id === ai_runs.subject_id`, `session_template.curriculum_version_id === ai_runs.curriculum_version_id`, consistent sequence/template hierarchy, and eligible `curriculum_versions.status = 'approved'` + run lifecycle status. Never trusts BullMQ payloads alone; fails closed (`failed`, zero plan/sources/outputs persisted) if invalid.
2. **Stage 5 final-commit verification:** Inside the locked Stage 5 commit transaction (`background_jobs FOR UPDATE` → `ai_runs FOR UPDATE` → `subjects FOR SHARE` → `curriculum_versions FOR SHARE` → … → `session_templates FOR UPDATE`), re-verifies `subjects.created_by === ai_runs.requested_by`, template-to-subject, template-to-curriculum-version, run-to-template/subject/curriculum-version, and live curriculum/enrichment authorization (ADR-03 §4.2). Never treats Checkpoint #1 as an authorization grant. On authorization failure: persists **zero** `session_template_versions`, **zero** `ai_run_sources`, and **zero** `ai_run_outputs` for the failed epoch, terminates `failed` (`STALE_AUTHORIZATION_CONTEXT` / `CURRICULUM_NOT_APPROVED`), and preserves all existing historical versions untouched.
3. **Manual retry (`POST /api/ai/runs/:runId/retry`):** Performs fresh authentication (`requireAuth`), role (`requireRole("formateur")`), subject ownership (`subjects.created_by === actorId`), template/curriculum tuple consistency, approved curriculum, index readiness, and single-active-run exclusivity inside its locked transaction (`ai_runs FOR UPDATE` → `subjects FOR SHARE` → `curriculum_versions FOR SHARE` → `session_templates FOR UPDATE`, ADR-05 §5).

### 2.10 Strict Learner Isolation

Ticket 08 is strictly Formateur-only (`spec4.md` §1.5, §8.7, §13.2):
- Zero Learner-facing Ticket 08 HTTP endpoints or DTOs.
- Zero `session_templates` or `session_template_versions` exposure through `LearnerRetrievalRepository` or `learner_eligible_source_chunks`.
- Zero implicit access via cohort membership; learners cannot retrieve drafts, AI runs, validation reports, warnings, or plan provenance.

### 2.11 Rejected Alternatives & Future Extension Boundary

- **Option 2 — Split `404 NOT_FOUND` vs. `403 RESOURCE_NOT_ACCESSIBLE` (Rejected):** Leaks resource existence, violates `03-code-standards.md` §5, and breaks consistency with Tickets 03–07 (`errors.ts:39`, `subject-access.ts`).
- **Option 3 — Premature `subject_memberships` ACL / separate approver role (Rejected):** Violates `spec4.md` §1.5 and ADR-02 §2.2; adds unrequested schema, authorization, and UI complexity during the single-Formateur pilot.
- **Future extension point:** Centralizing all subject-ownership checks in `services/api/src/services/subject-access.ts` keeps future multi-instructor assignments or `responsable pédagogique` workflows isolated to one module under a future explicit ADR — not pre-implemented now. Required automated authorization/IDOR/role-denial tests remain owned by **ADR-10**.

---

## Decision 3 — Review & Retirement Lifecycle Transitions & Stale-Rule `in_review` Ergonomics

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Strict `canApprove === true` Entry Gate for `in_review` + Frozen-Content Explicit Revalidation (`POST .../revalidate`) + Mandatory Rejection Reason / Optional Archive Note + Universal `expectedRevisionId`.**

**Rationale:** Preserves ADR-02's exact five-state lifecycle and frozen-content `in_review` guarantee without introducing new states or `in_review -> draft` reopening, provides a clean explicit recovery path when `CURRENT_PLAN_VALIDATION_RULE_VERSION` advances, enforces universal optimistic concurrency across every mutation, and preserves structured rejection rationale vs. lightweight draft archival.
- **Rejected alternatives:**
  - *Option 2 (100% frozen `in_review` without report-only revalidation):* Rejected because it causes unnecessary version churn whenever validation rules evolve.
  - *Option 3 (`in_review -> draft` unlocking + optional rejection reason):* Rejected because it weakens the immutability meaning of `in_review` (contradicting ADR-02 §2.2) and weakens rejection auditability (`spec4.md` §13.5).

### 3.1 Canonical Five-State Lifecycle Transition Graph

Preserving ADR-02 §2.2 and §2.4 without adding any new lifecycle state:

| Current State | Requested Transition | Allowed? | Conditions |
|---|---|---|---|
| `draft` | `draft` | Yes | Ordinary content `PATCH` or explicit `POST .../revalidate` (`curriculum_version.status = 'approved'`, `expectedRevisionId`) |
| `draft` | `in_review` | Yes | Subject to strict current-validation entry gate (§3.2) |
| `draft` | `approved` | Yes | Direct pilot approval via ADR-06 Gates 1–4 + ADR-07 Decisions 1–2 |
| `draft` | `rejected` | Yes | Mandatory `rejectionReason`, `expectedRevisionId`; allowed even after curriculum supersession; zero content mutation |
| `draft` | `archived` | Yes | Optional `archiveNote`, `expectedRevisionId`; allowed even after curriculum supersession; zero content mutation |
| `in_review` | `approved` | Yes | Via ADR-06 Gates 1–4 + ADR-07 Decisions 1–2 |
| `in_review` | `rejected` | Yes | Mandatory `rejectionReason`, `expectedRevisionId`; allowed even after curriculum supersession; zero content mutation |
| `in_review` | `archived` | Yes | Optional `archiveNote`, `expectedRevisionId`; allowed even after curriculum supersession; zero content mutation |
| `in_review` | `in_review` | **Report-only revalidation only** | Narrowly DB-guarded explicit `POST .../revalidate` (§3.3, §3.5); zero `content_json` mutation |
| `in_review` | `draft` | **Never** | Frozen content can never reopen into `draft` |
| `approved` | Any content or lifecycle mutation | **Never** | Permanently immutable except one-time `superseded_by_id` linking inside another version's atomic approval transaction (ADR-02 §2.2) |
| `rejected` | Any content or lifecycle mutation | **Never** | Permanently immutable terminal state |
| `archived` | Any content or lifecycle mutation | **Never** | Permanently immutable terminal state |

### 3.2 Strict `draft → in_review` Entry Gate

Entering `in_review` requires **all ten** conditions inside the locked transaction (ADR-05 §5 lock hierarchy + ADR-07 Decision 2 authorization):

1. Pinned `curriculum_versions.status === 'approved'` (`409 CURRICULUM_NOT_APPROVED` otherwise).
2. `expectedRevisionId === version.revision_id` (`409 CONFLICT` otherwise).
3. Stored `validation_report_json` exists and is structurally valid.
4. `validation_report_json.reportSchemaVersion` is supported (`"1.0"`).
5. `validation_report_json.revisionId === version.revision_id`.
6. `version.validated_revision_id === version.revision_id`.
7. `validation_report_json.ruleVersion === CURRENT_PLAN_VALIDATION_RULE_VERSION`.
8. `validation_report_json.canApprove === true`.
9. `validation_report_json.blockingCount === 0` (zero Tier 2 blocking issues; `422 VALIDATION_FAILED` if blocked).
10. Live transactional recomputation (`validatePedagogicalPlanContent` + `detectPostEditCitationDrift`) matches the stored report's deterministic semantic fingerprint (ADR-06 Decision 6 §6.7).

**Mandatory current-report visibility rule:** Node must **never** silently refresh changed findings and freeze the version into `in_review` in the same request. If the stored `ruleVersion` is stale or live recomputation differs materially from the stored report, reject with `409 CONFLICT` and require an explicit `POST .../revalidate` so the Formateur inspects the refreshed report and resubmits `draft → in_review` with the new `expectedRevisionId`.

Tier 3 warnings may remain when `canApprove === true` and do not block `draft → in_review`; ADR-07 Decision 1's explicit warning-code acknowledgement remains part of final approval (`POST .../approve`), not review submission.

### 3.3 Explicit Revalidation Contract (`POST .../revalidate`)

Planned endpoint: `POST /api/session-templates/:sessionId/versions/:versionId/revalidate` *(exact URL convention finalized in ADR-10)*.

- **Eligible states:** `draft` and `in_review` **only** (rejected for `approved`, `rejected`, `archived`).
- **Preconditions:** Authenticated Formateur + ADR-07 Decision 2 ownership & parent-child tuple verification + pinned `curriculum_versions.status === 'approved'` (`409 CURRICULUM_NOT_APPROVED` if superseded) + `expectedRevisionId === version.revision_id` (`409 CONFLICT` if stale).
- **Atomic execution inside the locked transaction:**
  1. Re-run `validatePedagogicalPlanContent(...)` (and `detectPostEditCitationDrift(...)` for AI-assisted drafts) under `CURRENT_PLAN_VALIDATION_RULE_VERSION`.
  2. Preserve `content_json` **100% identically** (zero mutation of objectives, activities, methods, resources, competencies, or any canonical plan content) and preserve immutable Layer A AI provenance unchanged.
  3. Rotate `revision_id` to a new UUID, set `validation_report_json.revisionId = newRevisionId`, set `validation_report_json.ruleVersion = CURRENT_PLAN_VALIDATION_RULE_VERSION`, set `validated_revision_id = newRevisionId`, and stamp `validatedAt` from the authoritative PostgreSQL transaction clock (`SELECT now()` — never application `new Date()`).
  4. Recompute `canApprove`, counts, warnings, `postEditDrift`, and `requiresEvaluationGuideReview`.
  5. Keep `status` unchanged (`draft` stays `draft`; `in_review` stays `in_review`) and commit atomically.
- **When revalidation finds Tier 2 blockers:**
  - On `draft`: persists the refreshed report (`canApprove = false`); the draft stays editable so the Formateur can resolve blockers via `PATCH` and revalidate.
  - On `in_review`: persists the refreshed report (`canApprove = false`), keeps `content_json` frozen and approval hard-blocked (`422 VALIDATION_FAILED`), never reopens `in_review → draft`, and requires the Formateur to retire the version (`rejected` or `archived`) and create a new editable draft (creation/cloning lineage owned by **ADR-08**).

### 3.4 Stale-Rule `in_review` Recovery Scenarios

1. **Scenario A — Rule version changes, plan remains approvable:** Approval Gate 3 returns `409 CONFLICT` → Formateur calls `POST .../revalidate` with current `expectedRevisionId` → Node refreshes report, rotates `revision_id`, preserves `content_json` and `in_review` → Formateur reviews refreshed report → Formateur retries `POST .../approve` with the new `expectedRevisionId` (passing ADR-06 Gates 1–4 + ADR-07 Decision 1 acknowledgement). Zero silent refresh-and-approve.
2. **Scenario B — Revalidation discovers a Tier 2 blocker:** Revalidation persists `canApprove = false` on frozen `in_review` → approval returns `422 VALIDATION_FAILED` → no content edit or `in_review → draft` reopening → Formateur retires via `rejected`/`archived` and creates a new editable draft per ADR-08.
3. **Scenario C — Only new Tier 3 warnings appear:** Revalidation persists new report and rotates `revision_id` → version stays `in_review` → Formateur reviews new warnings and approves via ADR-07 Decision 1 acknowledging all current Layer B findings with `requiresInstructorReview === true` (historical Layer A warnings remain excluded from `acknowledgedWarningCodes`).
4. **Scenario D — Pinned curriculum version is `superseded`:** `PATCH`, `draft → in_review`, `POST .../revalidate`, and `POST .../approve` are all blocked (`409 CURRICULUM_NOT_APPROVED`); historical versions remain readable; `rejected` and `archived` retirement remain permitted without content mutation (ADR-01, ADR-02 §2.4).

### 3.5 Narrow Database-Guarded Revalidation Requirement (Hand-Off to Decision 4)

The `in_review → in_review` transition must **never** be implemented as a permissive general-update exception in PostgreSQL. The Decision 4 lifecycle trigger must enforce:
- `OLD.status = 'in_review'` and `NEW.status = 'in_review'`;
- `NEW.content_json IS NOT DISTINCT FROM OLD.content_json`;
- `NEW.revision_id IS DISTINCT FROM OLD.revision_id` and `NEW.validated_revision_id = NEW.revision_id`;
- `validation_report_json->>'revisionId' = NEW.revision_id::text` with valid non-empty `ruleVersion` and pinned `curriculum_versions.status = 'approved'`;
- Only designated validation/revision/timestamp metadata (`validation_report_json`, `revision_id`, `validated_revision_id`, `updated_at`) may change — zero mutation of approval, rejection, archive, actor, provenance, or unrelated lifecycle fields;
- **Explicit-operation fencing:** To prevent arbitrary direct SQL updates from exploiting the narrow `in_review → in_review` exception, Decision 4 will enforce a server-side transaction-local operation guard (mirroring Ticket 07's `set_config(..., true)` transaction-local GUC fencing pattern in `0012_grounded_retrieval_index.sql`, or a restricted helper — never a client-controlled or unprotected boolean). Exact SQL trigger design belongs to **ADR-07 Decision 4**.

### 3.6 Rejection & Archive Metadata Contract & Authoritative Clock

Preserving `03-code-standards.md` §9 (*the application clock never supplies stored times*) and Ticket 05's precedent (`database/migrations/0009_amendments_version_progression.sql:250-253`):

- **`rejected` (explicit quality rejection):**
  - Request requires mandatory `rejectionReason` (trimmed before validation, `min 1` non-whitespace char, `max 2000` chars; never defaulted, never empty/whitespace; enforced in both Zod edge validation and PostgreSQL `CHECK`/trigger).
  - Server persists database-derived `rejected_by` (`actorId`), `rejected_at` (PostgreSQL `now()`), and `rejection_reason`. Permanently immutable once rejected.
- **`archived` (housekeeping / retirement of unused candidate):**
  - Request accepts optional `archiveNote` (trimmed when provided, `max 2000` chars; empty/whitespace-only normalized to `NULL`).
  - Server persists database-derived `archived_by` (`actorId`), `archived_at` (PostgreSQL `now()`), and `archive_note`. Permanently immutable once archived.
- **Cross-state metadata integrity:** Clients can never supply actor IDs or persisted timestamps (`approved_by/at`, `rejected_by/at`, `archived_by/at`, `validatedAt`); each terminal state populates only its own metadata and unrelated terminal metadata cannot be forged or overwritten (exact column constraints & triggers finalized in **ADR-07 Decision 4**).

### 3.7 Universal Optimistic Concurrency (`expectedRevisionId`)

Every mutating plan or lifecycle operation requires a valid UUID `expectedRevisionId` verified against the locked row's `revision_id` inside the transaction (`409 CONFLICT` on mismatch; never silently retried or overwritten):

| Operation | `expectedRevisionId` | On Mismatch |
|---|---|---|
| Draft `PATCH` | Required | `409 CONFLICT` |
| `draft → in_review` | Required | `409 CONFLICT` |
| Explicit `POST .../revalidate` (`draft` / `in_review`) | Required | `409 CONFLICT` |
| `POST .../approve` (`draft` / `in_review`) | Required | `409 CONFLICT` |
| `POST .../reject` (`draft` / `in_review`, including post-supersession) | Required | `409 CONFLICT` |
| `POST .../archive` (`draft` / `in_review`, including post-supersession) | Required | `409 CONFLICT` |

Every successful `PATCH` or `POST .../revalidate` returns the rotated `revisionId`, which the client must send on the next mutation.

### 3.8 Direct Approval Compatibility & Audit Ownership Boundary

- **Both `draft → approved` (direct pilot path) and `draft → in_review → approved` remain supported** and pass the exact same ADR-06 Gates 1–4, ADR-07 Decision 1 acknowledgement contract, ADR-07 Decision 2 authorization, and ADR-05 §5 lock hierarchy. Entering `in_review` or running `POST .../revalidate` never bypasses final approval gates.
- **Ownership boundary:** ADR-07 Decision 3 defines allowed transitions, preconditions, rejection/archive metadata, concurrency, and revalidation behavior; **ADR-08** owns post-approval revision cloning and AI regeneration lineage; **ADR-09** exclusively owns exact `audit_events` action names, metadata envelopes, and append-only audit persistence (ensuring post-supersession retirement events remain auditable).

---

## Decision 4 — PostgreSQL Schema, Composite Hierarchical Integrity, Lifecycle Triggers, Ticket 05 Re-Review Integration & Concurrency Blueprint (Migration `0013`)

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Additive Composite Foreign Keys + Narrow Relational Integrity & Lifecycle Triggers + Dedicated Nullable `session_template_id` on `curriculum_re_review_flags` (`resolution_trigger = 'template_re_review_acknowledged'`).**

**Rationale:** Enforces every ADR-01 through ADR-07 invariant directly at the PostgreSQL boundary without denormalizing Ticket 04's curriculum tables, preserves Ticket 05's `re_review_flags_amendment_same_subject_fk` 100% intact, strengthens AI Run → Session Template integrity to a three-part composite FK `(session_template_id, subject_id, curriculum_version_id)`, eliminates all four Ticket 05 mechanical-copy traps, and preserves ADR-05 §5's deadlock-free lock hierarchy under explicit implicit-FK and trigger-lock analysis.

**Rejected alternatives:**
- *Option 2 (Full denormalization of `subject_id` / `curriculum_version_id` onto Ticket 04 `modules`, `sequences`, `seances`):* Rejected due to unnecessary blast radius on Ticket 04 persistence (`persistNormalizedProposal`), backfill complexity, and drift risk — while still requiring a trigger anyway to enforce `curriculum_versions.status = 'approved'` and column immutability.
- *Option 3 (Single-column FKs + service-layer-only enforcement + dropping `re_review_flags_amendment_same_subject_fk` for polymorphic `target_id`):* Rejected because it violates ADR-01 §2.2/§3, ADR-06 §6.5, and ADR-07 §3.5, weakens Ticket 05 referential integrity, and leaves approval/immutability/revalidation unprotected at the database boundary.

---

### 4.1 Verified Repository Baseline (Pre-Blueprint Inspection)

Direct inspection of existing migrations, Drizzle schema, contracts, and services verified:

1. **Ticket 04 (`database/migrations/0002_curriculum.sql`, `0006`, `0007`, `0009`, `services/api/src/services/curriculum-service.ts:378-515`, `services/api/src/db/schema.ts:180-268`):**
   - `curriculum_versions` has `UNIQUE (id, subject_id)` (`0009:107`), `UNIQUE (subject_id, version_number)` (`0002:45`), `curriculum_versions_one_approved_per_subject_idx` (`0009:140`), and `curriculum_versions_immutability` (`0009:144-184`, blocking DELETE of `approved`/`superseded` and UPDATE of `superseded`, permitting `approved -> superseded` only).
   - `modules` (`id PK`, `curriculum_version_id NOT NULL REFERENCES curriculum_versions(id) ON DELETE CASCADE`, `module_number`, `normalized_module_number`, `code`, `title`, `planned_hours`, `sort_order`), `sequences` (`id PK`, `module_id NOT NULL REFERENCES modules(id) ON DELETE CASCADE`, `code`, `title`, `planned_hours`, `sort_order`), and `seances` (`id PK`, `sequence_id NOT NULL REFERENCES sequences(id) ON DELETE CASCADE`, `title`, `planned_minutes`, `sort_order`) have single-column PKs only.
   - Confirmed: `sequences` has **no** `curriculum_version_id` column (its curriculum version derives through `sequences.module_id → modules.curriculum_version_id`), and `seances` currently has **no** `UNIQUE (id, sequence_id)` constraint.
   - Confirmed: `persistNormalizedProposal` runs exclusively for `draft` curriculum versions, deleting `modules` (cascading to `sequences` and `seances`) and reinserting fresh rows.
   - **Verified gap:** `modules`, `sequences`, and `seances` currently have **no** database triggers blocking `UPDATE` (such as reparenting `sequences.module_id` or `modules.curriculum_version_id`) or `DELETE` after their parent `curriculum_version` becomes `approved` or `superseded`.
2. **Ticket 05 (`database/migrations/0009_amendments_version_progression.sql:531-644`, `0010`, `services/api/src/ports/downstream-rereview-marker.ts`, `curriculum-service.ts:1218-1255, 1891-1983`, `packages/contracts/src/curriculum.ts:331-388`):**
   - `curriculum_re_review_flags` constrains `scope_policy = 'future_sessions_only'`, `target_type IN ('module', 'sequence', 'seance', 'amendment')`, and `resolution_trigger IN ('structural_acknowledged', 'compatibility_confirmed', 'superseded_by_amendment')`.
   - Confirmed: `target_id uuid` is **already nullable** (`0009:539`; structural targets already store `target_id IS NULL`), so no `DROP NOT NULL` alteration is needed.
   - `re_review_flags_amendment_same_subject_fk` strictly binds `(target_id, subject_id)` to `instructor_amendments (id, subject_id)`.
   - `curriculum_re_review_flags_one_open_per_target_idx` enforces uniqueness on `(from_version_id, to_version_id, target_type, target_key) WHERE status = 'pending_re_review'`.
   - `approveCurriculumVersion` invokes `input.reReviewMarkers ?? createDefaultReReviewMarkers()` inside its locked transaction (`subjects FOR UPDATE` → `curriculum_versions FOR UPDATE`), deduplicates by `${flag.targetType}:${flag.targetKey}`, and inserts into `curriculum_re_review_flags`.
   - `resolveStructuralReReviewFlag` (`curriculum-service.ts:1891-1954`) currently checks `if (flag.targetType === "amendment")` and otherwise applies `resolutionTrigger = "structural_acknowledged"` — this **must** be updated so `session_template` flags resolve exclusively with `'template_re_review_acknowledged'`.
3. **Tickets 06 & 07 (`database/migrations/0011_ai_run_infrastructure.sql`, `0012_grounded_retrieval_index.sql`, `packages/contracts/src/ai-runs.ts`, `services/api/src/services/ai-runs-service.ts`):**
   - Verified `AI_RUN_WORKFLOWS`: currently `["source_grounding_check", "source_index_rebuild"]` (`ai-runs.ts:3`). Ticket 08 adds `"pedagogical_plan_generation"`.
   - `ai_runs` currently has `subject_id NOT NULL`, nullable `curriculum_version_id`, and **no** `session_template_id`.
   - **Verified gap in `enforce_ai_run_lifecycle()` (`0011:88-96`):** Currently freezes `id`, `workflow`, `subject_id`, `requested_by`, `created_at` — it does **not** yet freeze `curriculum_version_id` or the new `session_template_id`. Inspection of `ai-runs-service.ts` confirmed `curriculum_version_id` is never mutated after `INSERT`.
   - Verified Ticket 07 GUC pattern (`0012:225-230`): `0012` explicitly documents that transaction-local GUCs (`ipa.indexing_op`, etc.) are application-enforced repository invariants, not PostgreSQL privilege boundaries against a superuser or shared DB role.
4. **Ticket 08:** `session_templates`, `session_template_versions`, migration `0013`, Drizzle table definitions, and `sessionTemplateReReviewMarker` do **not** exist in the repository yet; this section is strictly the architectural blueprint.

---

### 4.2 Migration `0013` — Ticket 04 Non-Regression Boundary

- **Zero denormalization:** Do **not** add `curriculum_version_id` or `subject_id` columns to `modules`, `sequences`, or `seances`. Do **not** modify `persistNormalizedProposal`, Ticket 04 normalized DTOs, extraction transactions, or existing Ticket 04 fixtures/tests.
- **Required additive uniqueness key:** Add `UNIQUE (id, sequence_id)` on `seances` (`seances_id_sequence_unique`) so `session_templates` can enforce `(source_seance_id, sequence_id) REFERENCES seances (id, sequence_id) ON DELETE RESTRICT` via standard SQL `MATCH SIMPLE` (`source_seance_id IS NULL` allowed; any non-null `source_seance_id` must belong to the exact `sequence_id`).
- **Narrow approved-hierarchy immutability protection (closes verified §4.1 gap with zero Ticket 04 draft impact):** Add three `BEFORE UPDATE OR DELETE` triggers (`enforce_approved_modules_immutability`, `enforce_approved_sequences_immutability`, `enforce_approved_seances_immutability`) that allow all operations while the owning `curriculum_versions.status = 'draft'` (preserving `persistNormalizedProposal` 100% untouched) and reject any `UPDATE` (including reparenting `curriculum_version_id` / `module_id` / `sequence_id`) or `DELETE` once the owning `curriculum_versions.status IN ('approved', 'superseded')`.

---

### 4.3 `session_templates` Schema, Hierarchical Integrity & `code` Uniqueness Scope

Planned columns (verified against `spec4.md` §8.4–§8.5, ADR-01, ADR-03 §2.1, ADR-04 §7.2):

- `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
- `subject_id uuid NOT NULL REFERENCES subjects (id) ON DELETE RESTRICT`
- `curriculum_version_id uuid NOT NULL`
- `sequence_id uuid NOT NULL REFERENCES sequences (id) ON DELETE RESTRICT`
- `source_seance_id uuid` *(nullable)*
- `code text NOT NULL CHECK (length(trim(code)) > 0)`
- `title text NOT NULL CHECK (length(trim(title)) > 0)`
- `description text` *(nullable)*
- `planned_minutes integer NOT NULL CHECK (planned_minutes BETWEEN 1 AND 600)`
- `delivery_type text NOT NULL CHECK (delivery_type IN ('theoretical', 'practical', 'mixed'))`
- `created_by uuid NOT NULL REFERENCES users (id)`
- `created_at timestamptz NOT NULL DEFAULT now()`
- `updated_at timestamptz NOT NULL DEFAULT now()`

**Minimal required supporting unique keys (zero redundant keys):**
- `PRIMARY KEY (id)` — referenced by `session_template_versions (session_template_id)`
- `UNIQUE (id, subject_id)` — required by `curriculum_re_review_flags (session_template_id, subject_id)`
- `UNIQUE (id, subject_id, curriculum_version_id)` — required by `ai_runs (session_template_id, subject_id, curriculum_version_id)`
*(A separate `UNIQUE (id, curriculum_version_id)` is intentionally omitted because no FK references that two-column pair.)*

**Composite foreign keys (`ON DELETE RESTRICT` to preserve append-only historical planning records):**
1. `(curriculum_version_id, subject_id) REFERENCES curriculum_versions (id, subject_id) ON DELETE RESTRICT`
2. `(source_seance_id, sequence_id) REFERENCES seances (id, sequence_id) ON DELETE RESTRICT` (`MATCH SIMPLE`: skipped when `source_seance_id IS NULL`; exact sequence ownership enforced when non-null)

**Narrow integrity trigger (`enforce_session_template_integrity`, `BEFORE INSERT OR UPDATE OR DELETE`):**
- **DELETE:** Permanently blocked.
- **UPDATE:** Freezes pinning/identity columns (`id`, `subject_id`, `curriculum_version_id`, `sequence_id`, `source_seance_id`, `created_by`, `created_at`) — a template can never be silently repinned (ADR-01 §2.5). Blocks metadata updates once pinned `curriculum_versions.status <> 'approved'`.
- **INSERT & eligible UPDATE concurrency coordination (no reliance on plain MVCC `SELECT`):**
  - Because an ordinary MVCC `SELECT` cannot block a concurrent `approveCurriculumVersion` from superseding the parent curriculum version before commit, every compliant service transaction acquires `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` **before** executing `INSERT`/`UPDATE` on `session_templates`, **and** `enforce_session_template_integrity` (`SECURITY INVOKER`) delegates its `curriculum_versions` shared-lock check to `ipa_internal.assert_curriculum_version_approved_for_share(NEW.curriculum_version_id)` (`SECURITY DEFINER`, owned by `ipa_lock_helper_owner`, `SET search_path = pg_catalog, pg_temp`, `pg_trigger_depth() >= 1`, acquiring `FOR SHARE` which strictly conflicts with `approveCurriculumVersion`'s `FOR UPDATE` / `FOR NO KEY UPDATE`, whereas `FOR KEY SHARE` would not! — **C2 Conflict 1 Accepted, 2026-12-04**).
  - On `INSERT`, the trigger verifies `curriculum_versions.status = 'approved'` and verifies that `sequences.id = NEW.sequence_id` joins through `modules.curriculum_version_id = NEW.curriculum_version_id`. Because `enforce_approved_modules_immutability` and `enforce_approved_sequences_immutability` (§4.2) freeze the approved hierarchy permanently and `curriculum_versions (FOR SHARE)` blocks concurrent supersession until commit, a successfully committed template can never refer to an unapproved or incompatibly mutated hierarchy.

**`session_templates.code` uniqueness scope — Explicit Unresolved Implementation-Specification Dependency:**
Repository inspection of `spec4.md` §8.4–§8.5, `0002_curriculum.sql` (`modules.code` and `sequences.code` carry no uniqueness constraint), and ADR-01 confirmed that neither `spec4.md` nor ADR-01 defines whether `session_templates.code` is curriculum-version-scoped (`UNIQUE (curriculum_version_id, code)`) or sequence-scoped (`UNIQUE (sequence_id, code)`), nor whether codes are system-generated or Formateur-authored. Rather than inventing an arbitrary naming rule, `session_templates.code` uniqueness scope and normalization policy are recorded as an **explicit unresolved dependency to be finalized in ADR-10** prior to authoring Migration `0013` SQL.

---

### 4.4 `session_template_versions` Schema, Constraints & Ticket 05 Mechanical-Copy Prohibitions

Planned columns (verified against ADR-02, ADR-06 Decision 6, ADR-07 Decisions 1 & 3):

- Identity & lineage: `id uuid PK DEFAULT gen_random_uuid()`, `session_template_id uuid NOT NULL REFERENCES session_templates (id) ON DELETE RESTRICT`, `version_number integer NOT NULL CHECK (version_number > 0)`, `status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'approved', 'rejected', 'archived'))`, `creation_mode text NOT NULL CHECK (creation_mode IN ('ai_assisted', 'manual'))`, `parent_version_id uuid`, `superseded_by_id uuid`
- AI provenance: `ai_run_id uuid`, `ai_run_retry_epoch integer CHECK (ai_run_retry_epoch IS NULL OR ai_run_retry_epoch >= 1)`
- Revision & validation binding: `revision_id uuid NOT NULL DEFAULT gen_random_uuid()`, `validated_revision_id uuid`, `content_json jsonb NOT NULL`, `validation_report_json jsonb NOT NULL`, `has_formateur_edits boolean NOT NULL DEFAULT false`
- Author & terminal lifecycle metadata: `created_by uuid NOT NULL REFERENCES users (id)`, `approved_by uuid REFERENCES users (id)`, `approved_at timestamptz`, `approval_note text CHECK (approval_note IS NULL OR length(trim(approval_note)) <= 2000)`, `acknowledged_warnings_json jsonb`, `rejected_by uuid REFERENCES users (id)`, `rejected_at timestamptz`, `rejection_reason text CHECK (rejection_reason IS NULL OR length(trim(rejection_reason)) BETWEEN 1 AND 2000)`, `archived_by uuid REFERENCES users (id)`, `archived_at timestamptz`, `archive_note text CHECK (archive_note IS NULL OR length(trim(archive_note)) <= 2000)`, `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()`

**Required uniqueness & indexes:**
- `UNIQUE (session_template_id, version_number)` (`spec4.md` §8.5)
- `UNIQUE (id, session_template_id)` (supports composite same-template self-FKs)
- Partial unique index `session_template_versions_one_current_approved_uidx` on `(session_template_id) WHERE status = 'approved' AND superseded_by_id IS NULL` (at most one current approved plan per template)
- Partial unique index `session_template_versions_ai_run_epoch_uidx` on `(ai_run_id, ai_run_retry_epoch) WHERE ai_run_id IS NOT NULL` (ADR-05 §6 epoch-to-plan persistence idempotency)

**Composite same-template self-FKs (`ON DELETE RESTRICT`):**
- `(parent_version_id, session_template_id) REFERENCES session_template_versions (id, session_template_id) ON DELETE RESTRICT` + `CHECK (parent_version_id IS NULL OR parent_version_id <> id)`
- `(superseded_by_id, session_template_id) REFERENCES session_template_versions (id, session_template_id) ON DELETE RESTRICT` + `CHECK (superseded_by_id IS NULL OR superseded_by_id <> id)`
*(Honest scope note: a same-template composite FK plus `parent_version_id <> id` prevents cross-template parent links and direct self-cycles only — it does not prove absence of arbitrary multi-row parent cycles. Broader lineage and cloning rules belong to **ADR-08**.)*

**Explicit Ticket 05 mechanical-copy prohibitions (ADR-02 §1):**
1. **Never** copy `instructor_amendments_one_open_per_group_idx` — multiple coexisting `draft`/`in_review` versions are permitted per `session_template`.
2. **Never** copy `v_super_version <= OLD.version_number` — superseding order is approval-time temporal, not monotonic `version_number`.
3. **Never** require every draft to pass through `in_review` — direct `draft → approved` remains supported alongside `draft → in_review → approved`.
4. **Never** allow creation against `draft` curriculum versions — all template/version creation and active transitions require `curriculum_versions.status = 'approved'`.

---

### 4.5 AI Run ↔ Session Template Referential Integrity & Active-Run Exclusivity

1. **Three-part composite FK on `ai_runs`:**
   - Add nullable `session_template_id uuid` on `ai_runs`.
   - Add composite FK `(session_template_id, subject_id, curriculum_version_id) REFERENCES session_templates (id, subject_id, curriculum_version_id) ON DELETE RESTRICT` (`MATCH SIMPLE`).
   - *Why three columns instead of two:* A two-column `(session_template_id, subject_id)` FK would allow attaching an AI run scoped to `curriculum_version v2` to a template pinned to `v1` under the same subject.
   - *Non-plan workflows (`MATCH SIMPLE` behavior):* Existing Ticket 06/07 workflows (`source_grounding_check`, `source_index_rebuild`) set `session_template_id = NULL`, causing `MATCH SIMPLE` to bypass the template FK cleanly without affecting Ticket 06/07 behavior.
   - *Workflow coupling `CHECK` on `ai_runs`:*
     - `workflow = 'pedagogical_plan_generation'` requires `session_template_id IS NOT NULL AND curriculum_version_id IS NOT NULL` (guaranteeing all three FK columns are non-null so PostgreSQL strictly enforces the 3-part composite FK).
     - `workflow IN ('source_grounding_check', 'source_index_rebuild')` requires `session_template_id IS NULL`.
   - *Immutability update to `enforce_ai_run_lifecycle()` (`0011:88-123`):* Freeze `session_template_id` and `curriculum_version_id` on `UPDATE` so an AI run's pinned template/curriculum identity can never change after creation.
2. **Same-template version-to-run composite FK:**
   - Add `UNIQUE (id, session_template_id)` on `ai_runs`.
   - Add `(ai_run_id, session_template_id) REFERENCES ai_runs (id, session_template_id) ON DELETE RESTRICT` on `session_template_versions` (`MATCH SIMPLE` skips the FK on `manual` plans where `ai_run_id IS NULL`; strictly requires exact template match on `ai_assisted` plans).
   - Add creation-mode coupling `CHECK`:
     - `(creation_mode = 'manual' AND ai_run_id IS NULL AND ai_run_retry_epoch IS NULL)`
     - `OR (creation_mode = 'ai_assisted' AND ai_run_id IS NOT NULL AND ai_run_retry_epoch IS NOT NULL)`
3. **Retry-epoch idempotency vs. live authorization:**
   - Partial unique index `UNIQUE (ai_run_id, ai_run_retry_epoch) WHERE ai_run_id IS NOT NULL` guarantees at most one persisted `session_template_versions` row per `(ai_run_id, retry_epoch)`.
   - *Honest limitation:* The index alone does **not** prove the epoch is currently authorized or active. Stage 5 final commit must still verify under ADR-05 §5's fenced lock transaction (`background_jobs FOR UPDATE` → `ai_runs FOR UPDATE` → … → `session_templates FOR UPDATE`) that `ai_run_retry_epoch === ai_runs.retry_epoch`, `background_jobs.lease_token === leaseToken`, `ai_runs.status === 'running'`, exact template/subject/curriculum-version match, and live Formateur + curriculum/enrichment authorization (ADR-03 §4.3, ADR-07 §2.9).
4. **Single active plan-generation run per template:**
   - Partial unique index `ai_runs_one_active_plan_run_per_template_uidx` on `ai_runs (session_template_id) WHERE workflow = 'pedagogical_plan_generation' AND status IN ('queued', 'running') AND session_template_id IS NOT NULL`.
   - Terminal states (`succeeded`, `needs_review`, `failed`) are excluded so completed/failed runs never block subsequent regeneration or explicit manual retry. Zero impact on `source_grounding_check` or `source_index_rebuild`.

---

### 4.6 Version Lifecycle Trigger (`enforce_session_template_version_lifecycle`) & GUC Security Boundary

A `BEFORE INSERT OR UPDATE OR DELETE` trigger on `session_template_versions` enforces:

1. **DELETE:** Permanently forbidden (append-only version history).
2. **INSERT:** Allowed **only** with `status = 'draft'`, `superseded_by_id IS NULL`, all terminal metadata `NULL`, `validated_revision_id = revision_id`, valid `validation_report_json` bound to `revision_id`, and pinned `curriculum_versions.status = 'approved'` (checked by calling `ipa_internal.assert_curriculum_version_approved_for_share(v_cv_id)` while keeping `enforce_session_template_version_lifecycle` `SECURITY INVOKER`, per **C2 Conflict 1 Accepted, 2026-12-04** — allowing `ipa_worker` to remain strictly `SELECT`-only on `curriculum_versions`). Rejects direct insertion as `in_review`, `approved`, `rejected`, or `archived` (both manual `POST` and AI Stage 5 always create initial `draft` rows).
3. **Immutable identity & provenance columns on UPDATE:** `id`, `session_template_id`, `version_number`, `creation_mode`, `parent_version_id`, `ai_run_id`, `ai_run_retry_epoch`, `created_by`, `created_at` can never change.
4. **Exact transition graph & curriculum eligibility:**
   - **Require pinned `curriculum_versions.status = 'approved'` (via `ipa_internal.assert_curriculum_version_approved_for_share(v_cv_id)`):** `draft → draft`, `draft → in_review`, `draft → approved`, `in_review → in_review` (revalidation only), `in_review → approved`.
   - **Permitted even after curriculum supersession (zero content mutation, ADR-02 §2.4):** `draft → rejected`, `draft → archived`, `in_review → rejected`, `in_review → archived`.
   - **Always forbidden:** `in_review → draft`, any mutation of `rejected` or `archived`, any content mutation after leaving `draft`, and any `approved → approved` mutation other than one-time `superseded_by_id` linking (§4.9).
5. **Report-only revalidation guard (`in_review → in_review` and report-only `draft` revalidation):**
   - Requires transaction-local operation marker `current_setting('ipa.plan_version_op', true) = 'revalidate'` (set by Node via `SELECT set_config('ipa.plan_version_op', 'revalidate', true)`).
   - Independently validates every column-level invariant: `NEW.content_json IS NOT DISTINCT FROM OLD.content_json`, `NEW.has_formateur_edits IS NOT DISTINCT FROM OLD.has_formateur_edits`, `NEW.revision_id IS DISTINCT FROM OLD.revision_id`, `NEW.validated_revision_id = NEW.revision_id`, `NEW.validation_report_json->>'revisionId' = NEW.revision_id::text`, non-empty `ruleVersion`, `NEW.status = OLD.status`, and zero changes to any other column except `validation_report_json`, `revision_id`, `validated_revision_id`, and `updated_at`.
   - On `draft`, ordinary content `PATCH` runs without `'revalidate'` and rotates `revision_id` alongside updated `content_json`, `has_formateur_edits`, `validated_revision_id`, and `validation_report_json`; explicit `POST .../revalidate` sets `'revalidate'` and enforces identical `content_json`.
6. **GUC security & trust boundary (explicit non-claim, aligned with `0012:225-230`):**
   - `ipa.plan_version_op` is strictly a **transaction-local operation discriminator** preventing accidental `UPDATE` paths from triggering the narrow `in_review → in_review` branch — **never** a secret, unforgeable authorization capability, or proof that Node executed `validatePedagogicalPlanContent`.
   - Because any session sharing the application PostgreSQL role can call `set_config`, the trigger independently checks all column-level immutability and JSONB structural invariants regardless of the GUC. If a future threat model assumes untrusted direct SQL access using the application DB role, a separate least-privilege DB role or `SECURITY DEFINER` write procedure would be required.

---

### 4.7 Safe Approval JSONB Guard & Node vs. PostgreSQL Trust Boundary

On any transition into `NEW.status = 'approved'` (`draft → approved` or `in_review → approved`), `enforce_session_template_version_lifecycle` enforces **every** ADR-06 §6.5 condition plus Decision 1's acknowledgement envelope using **safe `jsonb_typeof` and regex checks only** (never raw casts on untrusted JSON text):

- `NEW.validated_revision_id IS NOT NULL AND NEW.validated_revision_id = NEW.revision_id`
- `NEW.validation_report_json IS NOT NULL AND jsonb_typeof(NEW.validation_report_json) = 'object'`
- `jsonb_typeof(NEW.validation_report_json->'reportSchemaVersion') = 'string' AND NEW.validation_report_json->>'reportSchemaVersion' = '1.0'`
- `jsonb_typeof(NEW.validation_report_json->'revisionId') = 'string' AND NEW.validation_report_json->>'revisionId' = NEW.revision_id::text` *(string-to-`uuid::text` comparison — never casts arbitrary JSON text to `uuid`)*
- `jsonb_typeof(NEW.validation_report_json->'ruleVersion') = 'string' AND length(trim(NEW.validation_report_json->>'ruleVersion')) > 0`
- `jsonb_typeof(NEW.validation_report_json->'validatedAt') = 'string' AND length(trim(NEW.validation_report_json->>'validatedAt')) > 0`
- `jsonb_typeof(NEW.validation_report_json->'canApprove') = 'boolean' AND (NEW.validation_report_json->'canApprove') = 'true'::jsonb`
- `jsonb_typeof(NEW.validation_report_json->'blockingIssues') = 'array' AND jsonb_array_length(NEW.validation_report_json->'blockingIssues') = 0`
- `jsonb_typeof(NEW.validation_report_json->'blockingCount') = 'number' AND (NEW.validation_report_json->>'blockingCount') ~ '^[0-9]+$' AND (NEW.validation_report_json->>'blockingCount')::integer = 0`
- `jsonb_typeof(NEW.validation_report_json->'warnings') = 'array' AND jsonb_typeof(NEW.validation_report_json->'postEditDrift') = 'array'`
- `jsonb_typeof(NEW.validation_report_json->'warningCount') = 'number' AND (NEW.validation_report_json->>'warningCount') ~ '^[0-9]+$' AND (NEW.validation_report_json->>'warningCount')::integer = jsonb_array_length(NEW.validation_report_json->'warnings') + jsonb_array_length(NEW.validation_report_json->'postEditDrift')`
- `jsonb_typeof(NEW.validation_report_json->'requiresEvaluationGuideReview') = 'boolean' AND jsonb_typeof(NEW.validation_report_json->'evaluationReviewReasons') = 'array'`
- Acknowledgement envelope structural check (`acknowledged_warnings_json`): `jsonb_typeof(...) = 'object'`, `revisionId` string equal to `NEW.revision_id::text`, `ruleVersion` string equal to `NEW.validation_report_json->>'ruleVersion'`, `acknowledgedBy` string equal to `NEW.approved_by::text`, non-empty `acknowledgedAt` string, and array types for `acknowledgedWarningCodes` and `acknowledgedFindings`.

**Trust boundary:** This guard enforces structural approval consistency fail-closed across every SQL path; it does **not** replace Node's live Gate 4 recomputation, deterministic domain rules, semantic warning-fingerprint matching, or ADR-07 Decision 1's live `acknowledgedWarningCodes` exact-set verification.

---

### 4.8 Terminal Metadata Exclusivity & Authoritative Database Clock

Enforced via table `CHECK` constraints plus trigger immutability on `session_template_versions`:

| `status` | Required Non-Null Metadata | Must Be `NULL` |
|---|---|---|
| `draft`, `in_review` | None of the terminal fields | `approved_by`, `approved_at`, `approval_note`, `acknowledged_warnings_json`, `rejected_by`, `rejected_at`, `rejection_reason`, `archived_by`, `archived_at`, `archive_note`, `superseded_by_id` |
| `approved` | `approved_by`, `approved_at`, `acknowledged_warnings_json` (JSON object); optional `approval_note` (`<= 2000` trimmed); `superseded_by_id` nullable (`NULL` when current, non-null once superseded) | `rejected_by`, `rejected_at`, `rejection_reason`, `archived_by`, `archived_at`, `archive_note` |
| `rejected` | `rejected_by`, `rejected_at`, `rejection_reason` (`length(trim(...)) BETWEEN 1 AND 2000`) | `approved_by`, `approved_at`, `approval_note`, `acknowledged_warnings_json`, `archived_by`, `archived_at`, `archive_note`, `superseded_by_id` |
| `archived` | `archived_by`, `archived_at`; optional `archive_note` (`<= 2000` trimmed) | `approved_by`, `approved_at`, `approval_note`, `acknowledged_warnings_json`, `rejected_by`, `rejected_at`, `rejection_reason`, `superseded_by_id` |

**Authoritative clock (`03-code-standards.md` §9, verified in `curriculum-service.ts:1162-1174` & `amendment-service.ts:689-703`):** All persisted lifecycle timestamps (`created_at`, `updated_at`, `approved_at`, `rejected_at`, `archived_at`, and `validatedAt`/`acknowledgedAt` inside JSONB) derive strictly from PostgreSQL `now()` inside the transaction — never application `new Date()` and never client-supplied values.

---

### 4.9 Approved-Version Superseding Order & Deferred Commit Integrity

- **One-time assignment (`approved → approved`):** Allowed in `enforce_session_template_version_lifecycle` **only** when `OLD.status = 'approved'`, `NEW.status = 'approved'`, `OLD.superseded_by_id IS NULL`, `NEW.superseded_by_id IS NOT NULL`, `NEW.superseded_by_id <> OLD.id`, and every other column (content, validation report, approval metadata, acknowledgement snapshot) is identical except `updated_at`.
- **Deferred constraint trigger (`verify_session_template_version_superseding`, `AFTER UPDATE OF superseded_by_id DEFERRABLE INITIALLY DEFERRED`):** Runs at `COMMIT` whenever `NEW.superseded_by_id IS NOT NULL`; verifies that the target row exists on the exact same `session_template_id`, has `status = 'approved'`, and has `superseded_by_id IS NULL` (current approved version). No `version_number` ordering check is applied (preserving ADR-02 §1).
- **Mandatory transactional approval update order (mirroring `amendment-service.ts:676-713` to prevent violating `session_template_versions_one_current_approved_uidx`):**
  1. Acquire locks strictly in ADR-05 §5 order: `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` → `session_template_versions (FOR UPDATE, ORDER BY id ASC)` covering both the candidate version and any existing current approved version.
  2. Execute ADR-06 Gates 1–4 and ADR-07 Decision 1 live acknowledgement verification.
  3. **Old first:** If a prior current approved version exists, `UPDATE` it first to set one-time `superseded_by_id = candidate.id` (freeing the partial unique index entry while leaving its `status = 'approved'` and content/metadata untouched).
  4. **New second:** `UPDATE` the candidate version to `status = 'approved'` with server-derived `approved_by`, `approved_at = now()`, `approval_note`, and `acknowledged_warnings_json`.
  5. Emit append-only `audit_events` (schema owned by **ADR-09**).
  6. `COMMIT` fires `verify_session_template_version_superseding`, confirming the target is now `approved` and `superseded_by_id IS NULL`.

---

### 4.10 Ticket 05 `curriculum_re_review_flags` Additive Integration (`template_re_review_acknowledged`)

1. **Untouched Ticket 05 integrity:** `re_review_flags_amendment_same_subject_fk` (`(target_id, subject_id) REFERENCES instructor_amendments (id, subject_id)`) stays **100% untouched**. Because `target_id` is already nullable (`0009:539`), no nullability relaxation on `target_id` is needed.
2. **Additive column & same-subject composite FK:** Add nullable `session_template_id uuid` on `curriculum_re_review_flags` with `FOREIGN KEY (session_template_id, subject_id) REFERENCES session_templates (id, subject_id) ON DELETE RESTRICT` (using `session_templates`'s `UNIQUE (id, subject_id)`).
3. **Target typing & shape constraint (`re_review_flags_target_id_shape`):**
   - Extend `target_type` `CHECK` to `('module', 'sequence', 'seance', 'amendment', 'session_template')`.
   - Update shape `CHECK`:
     - `target_type = 'amendment'` → `target_id IS NOT NULL AND session_template_id IS NULL`
     - `target_type IN ('module', 'sequence', 'seance')` → `target_id IS NULL AND session_template_id IS NULL`
     - `target_type = 'session_template'` → `target_id IS NULL AND session_template_id IS NOT NULL`
4. **Distinct resolution trigger (`template_re_review_acknowledged`):**
   - Extend `resolution_trigger` `CHECK` to include `'template_re_review_acknowledged'`.
   - Update `re_review_flags_resolution_separation_check` so `target_type = 'session_template'` resolves **exclusively** via `resolution_trigger = 'template_re_review_acknowledged'` with `resolution_ref_id IS NULL` and `resolution_note IS NOT NULL AND length(trim(resolution_note)) > 0`. `'structural_acknowledged'` remains strictly for `('module', 'sequence', 'seance')` and cannot resolve template flags.
   - Update `enforce_re_review_flag_rules()` (`0009:610-640`) so `session_template_id` is immutable alongside `target_id`, `target_type`, `target_key`, etc.
5. **Typed port & orchestration integration (`downstream-rereview-marker.ts`, `curriculum-service.ts`, `packages/contracts/src/curriculum.ts`):**
   - Extend `ReReviewFlagDraft` (`downstream-rereview-marker.ts:20-26`) as a discriminated union (or strictly typed shape with `sessionTemplateId?: string | null` forbidden alongside non-null `targetId`) so callers cannot emit conflicting `targetId` and `sessionTemplateId`.
   - Add `sessionTemplateReReviewMarker` (registered in `createDefaultReReviewMarkers()` at `downstream-rereview-marker.ts:175-177`, invoked inside `approveCurriculumVersion` at `curriculum-service.ts:1218-1255`):
     - Queries `session_templates` where `subject_id = ctx.subjectId AND curriculum_version_id = ctx.fromVersionId` (preserving every template's original historical pin unchanged).
     - Emits one draft flag per affected template with `targetType: 'session_template'`, `targetId: null`, `sessionTemplateId: template.id`, `targetKey: 'session_template:' + template.id`, `scopePolicy: 'future_sessions_only'`, and `diffDetails` capturing template code/title/sequence and pinned version.
     - Idempotency preserved via `approveCurriculumVersion`'s `${flag.targetType}:${flag.targetKey}` deduplication and existing `curriculum_re_review_flags_one_open_per_target_idx` on `(from_version_id, to_version_id, target_type, target_key) WHERE status = 'pending_re_review'`.
   - Update `approveCurriculumVersion` insert mapping (`curriculum-service.ts:1240-1252`), `listReReviewFlags` (`curriculum-service.ts:1830-1884`), and `curriculumReReviewFlagSchema` (`packages/contracts/src/curriculum.ts:331-388`) to project `sessionTemplateId`.
   - Update re-review flag resolution (`curriculum-service.ts:1891-1954`) so `session_template` flags resolve explicitly via `'template_re_review_acknowledged'` (never `'structural_acknowledged'`). Audit action/envelope alignment remains owned by **ADR-09**.

---

### 4.11 Complete ADR-05 Lock-Hierarchy, Implicit FK/Trigger Lock Audit & Deadlock Analysis

**Verified global lock order (extending ADR-05 §5 strictly at the tail — zero edge reversals):**
`background_jobs` → `ai_runs` → `subjects` → `curriculum_versions` → `instructor_amendments` → `amendment_version_compatibilities` → `session_templates` → `session_template_versions` → `curriculum_re_review_flags`

#### Complete Transaction Lock Matrix (Explicit Locks + Implicit FK Locks + Trigger Locks)

| Transaction Path | Explicit Row Locks (Order) | Implicit FK (`FOR KEY SHARE`) & Trigger Locks | Concurrency / Index Behavior |
|---|---|---|---|
| **Ticket 04/05 `approveCurriculumVersion` + `sessionTemplateReReviewMarker`** *(existing + extended)* | `subjects (FOR UPDATE)` → `curriculum_versions (FOR UPDATE)` → `INSERT curriculum_re_review_flags` | Implicit FK `FOR KEY SHARE` on `subjects` (already `FOR UPDATE`), `curriculum_versions` (already `FOR UPDATE`), `instructor_amendments` (amendment flags), `session_templates` (template flags). Never locks `background_jobs`, `ai_runs`, or `session_template_versions`. | Mutually exclusive at `subjects (FOR UPDATE)` with every Ticket 05 & Ticket 08 writer. Strictly ascending (`subjects → curriculum_versions → instructor_amendments / session_templates`). |
| **Ticket 05 `approveAmendment` / `confirmAmendmentCompatibility` / `revokeAmendmentCompatibility` / `resolveReReviewFlag`** *(existing + template resolution)* | `subjects (FOR UPDATE)` → child Ticket 05 table (`FOR UPDATE`) | Serialized at `subjects (FOR UPDATE)` before any child row. Flag resolution updates status/resolution columns only (zero FK lock on `session_templates`). | Strictly mutually exclusive with `approveCurriculumVersion` and all Ticket 08 `subjects (FOR SHARE)` transactions. |
| **Ticket 08 `createSessionTemplate`** *(planned)* | `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `INSERT session_templates` | Trigger `enforce_session_template_integrity` takes `curriculum_versions (FOR SHARE)` (already held — no-op) and verifies `sequences → modules` (frozen by approved-hierarchy immutability triggers). Implicit FK `FOR KEY SHARE` on `subjects` (already `FOR SHARE`), `curriculum_versions` (already `FOR SHARE`), `sequences`, optional `seances`. | Blocks concurrent `approveCurriculumVersion` until commit; allows parallel template creation across same subject. |
| **Ticket 08 `updateSessionTemplate`** *(planned, eligible metadata only)* | `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` | Trigger re-checks `curriculum_versions (FOR SHARE)` (already held — no-op). Identity/FK columns frozen → PostgreSQL skips parent FK re-checks. | Strictly ascending; blocks concurrent supersession while editing metadata. |
| **Ticket 08 `createManualPlanVersion`** *(planned)* | `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` → `INSERT session_template_versions` | Trigger re-checks `curriculum_versions (FOR SHARE)` (already held). Implicit FK `FOR KEY SHARE` on `session_templates` (already `FOR UPDATE`), optional `parent_version_id` (serialized under `session_templates FOR UPDATE`); `MATCH SIMPLE` skips `ai_runs` FK completely (`ai_run_id IS NULL`). | Strictly ascending; zero `ai_runs` lock. |
| **Ticket 08 `patchDraft` / `transitionInReview` / `revalidateVersion` / `rejectVersion` / `archiveVersion`** *(planned)* | `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` → `session_template_versions (FOR UPDATE, ORDER BY id ASC)` | Trigger re-checks `curriculum_versions (FOR SHARE)` for non-retirement transitions (already held — no-op). `ai_run_id` & `session_template_id` immutable → zero `ai_runs` FK check. | Strictly ascending; uniform prefix even for post-supersession retirement (`reject`/`archive`). |
| **Ticket 08 `approvePlanVersion`** *(planned)* | `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` → `session_template_versions (FOR UPDATE, ORDER BY id ASC)` *(candidate + prior current approved)* | Trigger re-checks `curriculum_versions (FOR SHARE)` (already held). Step 1 (`prior.superseded_by_id = candidate.id`) takes implicit FK `FOR KEY SHARE` on `candidate` (already `FOR UPDATE`). Step 2 (`candidate.status = 'approved'`) inserts into freed partial unique index. Deferred trigger at `COMMIT` reads `candidate` (already `FOR UPDATE`). | Opposite self-FK deadlocks impossible: `session_templates (FOR UPDATE)` serializes all approvals for a template and rows are locked in `id ASC` order before either `UPDATE`. |
| **Ticket 08 `createPlanRun`** *(planned)* | `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` → `INSERT ai_runs` + `background_jobs` + `job_outbox` | Implicit FK `FOR KEY SHARE` on `subjects`, `curriculum_versions`, `session_templates` (all already held at `FOR SHARE` / `FOR UPDATE`). Active-run partial unique index `ai_runs_one_active_plan_run_per_template_uidx` checked while holding `session_templates (FOR UPDATE)`. | Strictly ascending; serializes against concurrent `createPlanRun` and `retryAiRun` on `session_templates (FOR UPDATE)`. |
| **Ticket 08 `retryAiRun` (plan workflow)** *(existing — MUST be extended in Ticket 08)* | `ai_runs (FOR UPDATE)` → `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` → `UPDATE ai_runs` + `INSERT background_jobs` + `job_outbox` | `ai_runs` identity FK columns unchanged → zero parent FK re-check. Active-run partial unique index checked while holding `session_templates (FOR UPDATE)`. Two concurrent retries on distinct failed runs of the same template lock distinct `ai_runs` rows then serialize cleanly on `session_templates (FOR UPDATE)`. | Strictly ascending (`ai_runs` before `subjects`); zero cycle with `createPlanRun` or worker paths. |
| **Ticket 08 Worker claim & Stage 5 final commit** *(existing + extended; C2 Conflict 1 Accepted 2026-12-04)* | `background_jobs (FOR UPDATE)` → `ai_runs (FOR UPDATE)` → **`ipa_internal.lock_and_verify_plan_stage5_context(...)`** (`subjects FOR SHARE` → `curriculum_versions FOR SHARE` → `instructor_amendments FOR SHARE, id ASC` → `amendment_version_compatibilities FOR SHARE, id ASC` → `session_templates FOR UPDATE`) → `INSERT session_template_versions` + `ai_run_sources` + `ai_run_outputs` | Trigger `enforce_session_template_version_lifecycle` calls `ipa_internal.assert_curriculum_version_approved_for_share` (`curriculum_versions FOR SHARE`, already held — no-op). Implicit FK `FOR KEY SHARE` on `ai_runs` (already `FOR UPDATE` — zero reverse edge!) and `session_templates` (already `FOR UPDATE`). `BEFORE INSERT` `enforce_plan_run_source_snapshot_membership` and deferred `verify_plan_stage5_provenance_completeness` (both `SECURITY INVOKER`) validate membership and bidirectional completeness at `COMMIT`. | Strictly ascending; mathematically blocks concurrent curriculum supersession, amendment supersession, or compatibility revocation; keeps `ipa_worker` `SELECT`-only on all 5 locked domain tables; any `IP501`–`IP507` exception forces TX 1 `ROLLBACK`. |

#### Deadlock-Freedom Reasoning & Honest Residual Caveats

1. **Why ADR-05 §5 remains valid with zero lock-order reversal:**
   - Every transaction acquiring `subjects (FOR UPDATE)` (`approveCurriculumVersion`, Ticket 05 amendment/flag mutations) never acquires `background_jobs` or `ai_runs` and holds `subjects (FOR UPDATE)` exclusively before touching any child row, preventing any overlap with `subjects (FOR SHARE)` holders or differing child-table orders.
   - Every Ticket 08 transaction that locks `ai_runs`/`background_jobs` acquires them strictly **before** `subjects (FOR SHARE)` and acquires `session_templates`/`session_template_versions` strictly **after** `curriculum_versions (FOR SHARE)`, so every implicit FK `FOR KEY SHARE` check (including `session_template_versions → ai_runs` and `ai_runs → session_templates`) and every trigger `curriculum_versions (FOR SHARE)` check targets a parent row **already locked at an equal or stronger mode** by the same transaction.
   - Partial unique indexes (`one_current_approved`, `one_active_plan_run_per_template`, `ai_run_epoch`) are only written while holding the template/job serialization root (`session_templates FOR UPDATE` or `background_jobs FOR UPDATE`), preventing speculative-insert lock cycles.
2. **Honest residual prerequisites / caveats (explicitly documented, never hidden):**
   - **Out-of-band direct SQL caveat:** Deadlock freedom holds for all transactions obeying the global lock order above. An out-of-band raw SQL session that explicitly locks `session_templates (FOR UPDATE)` *before* locking `curriculum_versions (FOR SHARE)` and then triggers a `curriculum_versions (FOR SHARE)` check could deadlock against `approveCurriculumVersion`'s implicit FK `FOR KEY SHARE` on `session_templates` (whereas a direct metadata-only `UPDATE session_templates` takes `FOR NO KEY UPDATE`, which is compatible with `FOR KEY SHARE`). Application repositories must therefore enforce the global lock order uniformly.
   - **Implementation prerequisite on `retryAiRun` (`ai-runs-service.ts:287-387`):** Existing `retryAiRun` locks `ai_runs FOR UPDATE` only; Ticket 08 implementation must add `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` for `pedagogical_plan_generation` retries.

---

### 4.12 Migration `0013` Dependency-Ordered Blueprint *(Architectural Specification Only — Not Implemented)*

Migration `0013` executes inside a single migration-runner transaction (append-only numbered SQL per `03-code-standards.md` §7/§9) in ten dependency-safe phases:

1. **Phase 1 — Ticket 04 additive uniqueness & approved-hierarchy protection:** Add `UNIQUE (id, sequence_id)` on `seances`; create narrow approved/superseded-only `BEFORE UPDATE OR DELETE` immutability triggers on `modules`, `sequences`, and `seances` (complete no-ops on `draft` curriculum versions).
2. **Phase 2 — `session_templates` table, keys, composite FKs & integrity trigger:** Create `session_templates` with `UNIQUE (id, subject_id)`, `UNIQUE (id, subject_id, curriculum_version_id)`, `(curriculum_version_id, subject_id)` FK, `(source_seance_id, sequence_id)` FK (`MATCH SIMPLE`, `ON DELETE RESTRICT`), and `enforce_session_template_integrity` trigger *(plus `code` uniqueness constraint once finalized in ADR-10)*.
3. **Phase 3 — `session_template_versions` table, keys, self-FKs & terminal metadata CHECKs:** Create `session_template_versions` with `UNIQUE (session_template_id, version_number)`, `UNIQUE (id, session_template_id)`, composite same-template self-FKs (`parent_version_id`, `superseded_by_id`), `creation_mode` ↔ `ai_run_id`/`ai_run_retry_epoch` coupling `CHECK`, cross-state terminal metadata exclusivity `CHECK`s, and partial unique index `session_template_versions_one_current_approved_uidx` *(depends on Phase 2)*.
4. **Phase 4 — `ai_runs.session_template_id` & 3-part composite FK:** Add nullable `session_template_id` to `ai_runs`, add 3-part composite FK `(session_template_id, subject_id, curriculum_version_id) REFERENCES session_templates (id, subject_id, curriculum_version_id) ON DELETE RESTRICT`, add `UNIQUE (id, session_template_id)` on `ai_runs`, add workflow coupling `CHECK` (`pedagogical_plan_generation` vs `source_grounding_check`/`source_index_rebuild`), and update `enforce_ai_run_lifecycle()` via `CREATE OR REPLACE FUNCTION` to freeze `session_template_id` and `curriculum_version_id` *(depends on Phase 2)*.
5. **Phase 5 — Version-to-run FK & AI concurrency/idempotency indexes:** Add `(ai_run_id, session_template_id) REFERENCES ai_runs (id, session_template_id) ON DELETE RESTRICT` (`MATCH SIMPLE`) on `session_template_versions`, add `session_template_versions_ai_run_epoch_uidx` on `(ai_run_id, ai_run_retry_epoch) WHERE ai_run_id IS NOT NULL`, and add `ai_runs_one_active_plan_run_per_template_uidx` on `ai_runs (session_template_id) WHERE workflow = 'pedagogical_plan_generation' AND status IN ('queued', 'running') AND session_template_id IS NOT NULL` *(depends on Phases 3 & 4)*.
6. **Phase 6 — Version lifecycle trigger & safe approval JSONB guard:** Create `enforce_session_template_version_lifecycle` (`BEFORE INSERT OR UPDATE OR DELETE` on `session_template_versions`) enforcing append-only history, `draft`-only creation, curriculum-approval checks (`FOR SHARE`), transition graph, GUC-discriminated report-only revalidation, and safe `jsonb_typeof` approval + acknowledgement envelope guards *(depends on Phases 3–5)*.
7. **Phase 7 — Deferred superseding constraint trigger:** Create `verify_session_template_version_superseding` (`AFTER UPDATE OF superseded_by_id DEFERRABLE INITIALLY DEFERRED` on `session_template_versions`) verifying commit-time current-approved target status without `version_number` monotonicity *(depends on Phase 6)*.
8. **Phase 8 — Ticket 05 `curriculum_re_review_flags` additive integration:** Add nullable `session_template_id` + same-subject composite FK `(session_template_id, subject_id) REFERENCES session_templates (id, subject_id) ON DELETE RESTRICT` (keeping `re_review_flags_amendment_same_subject_fk` untouched); replace `target_type`, `re_review_flags_target_id_shape`, `resolution_trigger`, and `re_review_flags_resolution_separation_check` constraints to add `'session_template'` + `'template_re_review_acknowledged'`; update `enforce_re_review_flag_rules()` to freeze `session_template_id` *(depends on Phase 2; requires coordinated application updates to `ReReviewFlagDraft`, `sessionTemplateReReviewMarker`, `approveCurriculumVersion`, `listReReviewFlags`, flag resolution, and `@ipa/contracts`)*.
9. **Phase 9 — Drizzle schema mirror (`services/api/src/db/schema.ts`):** Mirror `sessionTemplates`, `sessionTemplateVersions`, `aiRuns.sessionTemplateId`, and `curriculumReReviewFlags.sessionTemplateId` in TypeScript without duplicating SQL-owned triggers/partial-index logic that lives authoritatively in SQL migrations.
10. **Phase 10 — Rollback & migration-order discipline:** Per `03-code-standards.md` §7/§9, SQL migrations are strictly numbered and append-only — never edited once applied; any failed execution rolls back atomically via the migration runner's transaction wrapper, and any future schema adjustment requires a subsequent numbered migration (`0014+`).

*ADR-09 Decision 3 & ADR-10 C2 Conflict 1 blueprint synchronization (Accepted — Closed, 2026-12-04):* Migration `0013` also includes:
- The two append-only `BEFORE UPDATE OR DELETE` triggers `ai_run_outputs_immutable` and `ai_run_sources_immutable` (zero column or FK changes on `ai_run_outputs`/`ai_run_sources`), paired with ADR-09 §3.3's deployment-time Runtime Role vs. Migration/Owner Role privilege separation;
- Dedicated internal role `ipa_lock_helper_owner` (`NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`, owning zero application tables and holding zero persistent DDL privileges) and trusted schema `ipa_internal` (`REVOKE ALL FROM PUBLIC`, `USAGE` only for `ipa_lock_helper_owner`, `ipa_api`, `ipa_worker`);
- The two `SECURITY DEFINER` helpers owned by `ipa_lock_helper_owner` with normalized **`SET search_path = pg_catalog, pg_temp`**, fully schema-qualified static SQL, `ALTER DEFAULT PRIVILEGES ... REVOKE ALL ON FUNCTIONS FROM PUBLIC`, explicit `REVOKE ALL FROM PUBLIC`, and minimal `EXECUTE` grants (`ipa_internal.lock_and_verify_plan_stage5_context` → `ipa_worker` only; `ipa_internal.assert_curriculum_version_approved_for_share` → `ipa_api, ipa_worker` only);
- The two complementary **`SECURITY INVOKER`** Stage 3/5 provenance safeguards (zero column/FK changes to `ai_run_sources` or `ai_run_outputs`): `enforce_plan_run_source_snapshot_membership` (`BEFORE INSERT` on `ai_run_sources`, validating both official-document and instructor-enrichment chunks against Checkpoint #1) and `verify_plan_stage5_provenance_completeness` (`AFTER INSERT` `DEFERRABLE INITIALLY DEFERRED` constraint trigger on `ai_run_outputs` when `output_key = 'citation_provenance_map'`, verifying bidirectional completeness across Checkpoint #2, `raw_plan_output`, `citation_provenance_map`, and `ai_run_sources` for the exact `(run_id, retry_epoch)`).

*ADR-10 C2 Conflict 2 blueprint synchronization (Accepted — Closed — Option A1, 2026-12-04):* Migration `0013` also includes on `public.source_index_manifests` (leaving `0012`'s `source_index_manifests_activation_fence` / `enforce_manifest_activation_fence()` completely untouched):
- **`source_index_manifests_indexed_requires_gen_chk`:** `CHECK (status <> 'indexed' OR active_generation > 0)`; existing violating rows must be checked before adding the constraint, and Migration `0013` must fail closed if any violation exists;
- **`source_index_manifests_api_update_guard`:** dedicated `BEFORE UPDATE`, `SECURITY INVOKER` trigger with canonical `SET search_path = pg_catalog, pg_temp`, checking `pg_catalog.current_user = 'ipa_api'`, allowing only `OLD.status = 'indexed' AND NEW.status = 'reembed_required' AND OLD.active_generation > 0`, rejecting all other `ipa_api`-originated updates with SQLSTATE `IP510`, and leaving all legitimate `ipa_worker` lease, indexing, activation, failure, and reaper operations unaffected.

*ADR-10 C2 Conflict 3 blueprint synchronization (Accepted — Closed — Option A, 2026-12-04; Implementation & 7 PG17 Empirical Gates Pending):* Migration `0013` and idempotent `migrate` reconciliation enforce the complete explicit 33-table privilege matrix (all 32 application tables + Owner-only `schema_migrations`, zero blanket `GRANT ... ON ALL TABLES`), Micro-Decisions 1.1–1.5, approved G1 schema `PUBLIC` policy (`PUBLIC USAGE` preserved on `public`, `PUBLIC CREATE` revoked on `public`, both `PUBLIC USAGE` and `PUBLIC CREATE` revoked on `ipa_internal`), strict `current_user = v_verified_migration_owner` global + per-schema `ALTER DEFAULT PRIVILEGES` (`defaclobjtype` `('r', 'S', 'f', 'T', 'n')`), existing non-extension routine `PUBLIC`/runtime `EXECUTE` revocation (including trigger functions), Phase 1 / Phase 2A (`ipa_lock_helper_owner`) / Phase 2B (`ipa_learner_view_owner`) explicit `SET LOCAL ROLE <quoted_migration_owner>` transitions using bootstrap-provisioned `WITH INHERIT FALSE, SET TRUE, ADMIN FALSE` memberships, and Restore Option A (Controlled Non-Atomic Cutover with Explicit Recovery).

---

### 4.13 Deferred Ownership Boundaries & Cross-ADR Consistency Audit

**Explicitly deferred (not started in ADR-07):**
- **ADR-08:** Post-approval cloning, `parent_version_id` lineage/cycle semantics, AI regeneration preservation, and creating new editable drafts from approved/retired versions.
- **ADR-09:** Exact `audit_events` action names, metadata envelopes, append-only audit persistence, and whether `ai_run_outputs` / `ai_run_sources` gain `BEFORE UPDATE`/`BEFORE DELETE` DB immutability triggers in migration `0013` (per ADR-02 §4 — intentionally not preempted here).
- **ADR-10:** `session_templates.code` uniqueness scope & naming convention, final REST URL paths, UI flows, Drizzle implementation details, and automated DB trigger / concurrency / migration / IDOR test suites.

**Cross-ADR consistency audit (verified against ADR-01 through ADR-07 Decisions 1–4, `spec4.md`, and live repository files):**
All 20 invariants checked and reconciled with **zero remaining contradictions**:
- Ticket 04 tables remain semantically unchanged (`persistNormalizedProposal` untouched); `seances (id, sequence_id)` and approved-only hierarchy immutability triggers protect `session_templates` against post-approval reparenting/deletion without denormalization.
- Three-part `ai_runs` FK, same-template `session_template_versions → ai_runs` FK, creation-mode XOR, active-run partial unique index, and retry-epoch uniqueness/authorization separation align cleanly with ADR-02, ADR-03, and ADR-05 without affecting `source_grounding_check` or `source_index_rebuild`.
- Lifecycle trigger, safe `jsonb_typeof` approval guard, GUC trust-boundary honesty, terminal metadata exclusivity, old-first/new-second superseding order, and deferred commit check match ADR-02, ADR-06 Decision 6, and ADR-07 Decisions 1–3.
- Ticket 05 `re_review_flags_amendment_same_subject_fk` is preserved untouched; `session_template` re-review flags use distinct `template_re_review_acknowledged` and integrate into `approveCurriculumVersion` without lock inversions.
- Global lock order (`background_jobs → ai_runs → subjects → curriculum_versions → instructor_amendments → amendment_version_compatibilities → session_templates → session_template_versions → curriculum_re_review_flags`) holds across all explicit, implicit-FK, and trigger locks with residual prerequisites (`retryAiRun` lock extension, `session_templates.code` scope in ADR-10) explicitly documented.

---

## ADR-07 Decision Summary *(Closed — All 4 Decisions Accepted)*

- **Decision 1:** Explicit Formateur approval acknowledgement contract for Tier 3 warnings — **Accepted** *(Option 1: typed allowlisted unique `acknowledgedWarningCodes` + optional `approvalNote` + immutable per-instance `acknowledged_warnings_json`; `NO_MODEL_CITATIONS_PROVIDED` strictly Layer A only)*
- **Decision 2:** Formateur authorization boundary, anti-enumeration & subject-scoped ownership policy — **Accepted** *(Option 1: strict pilot ownership via centralized `subject-access.ts`, uniform `403 RESOURCE_NOT_ACCESSIBLE`, full parent-child tuple checks, `express.json` ordering fix, in-tx & worker freshness)*
- **Decision 3:** Review & retirement lifecycle transitions & stale-rule `in_review` ergonomics — **Accepted** *(Option 1: strict `canApprove === true` `in_review` entry gate, frozen-content `POST .../revalidate`, mandatory `rejectionReason` / optional `archiveNote`, universal `expectedRevisionId`, direct `draft → approved` preserved)*
- **Decision 4:** PostgreSQL schema, composite hierarchical integrity, lifecycle triggers, Ticket 05 re-review integration & concurrency blueprint (Migration `0013`) — **Accepted** *(Option 1: additive composite FKs, approved-hierarchy & lifecycle triggers, 3-part `ai_runs` FK, safe `jsonb_typeof` guard, honest GUC trust boundary, old-first superseding, `curriculum_re_review_flags.session_template_id` + `template_re_review_acknowledged`, verified ADR-05 lock-order proof)*

---

# ADR-08 — Regeneration & Preservation Semantics

- **Status:** **Accepted (Closed)** *(Decisions 1–3 Accepted & Cross-Audited — 2026-11-27)*
- **Last Updated:** 2026-11-27
- **Scope:** AI regeneration strategy & prompt-grounding boundary, `parent_version_id` lineage & DAG acyclicity, manual cloning & post-approval/post-retirement editable draft creation (Decision 2), and multi-draft coexistence, version-number allocation & non-loss preservation semantics (Decision 3).
- **Unchanged Upstream Guarantees:** Preserves ADR-01 through ADR-07 (including ADR-03 role-partitioned retrieval, ADR-04 `PlanGenerationInputs v1.0` & `PedagogicalPlanOutput v1.0`, ADR-05 orchestration/retry/Kill Switch/lock hierarchy, ADR-06 Layer A/Layer B validation & objective classification, and ADR-07 authorization, lifecycle immutability & Migration `0013` blueprint).

---

## Decision 1 — AI Regeneration Strategy, Prompt-Grounding Boundary & `parent_version_id` Lineage Semantics

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Full-Plan Fresh Grounded Regeneration with Optional Same-Template `parent_version_id` Lineage, Zero Direct Prior-Plan Prompt Recycling, and Zero Partial Section Merge.**

**Rationale:** Reuses the exact bounded ADR-03/04/05 `pedagogical_plan_generation` pipeline without introducing parallel schemas or partial-merge inconsistency, eliminates direct prior-plan prompt recycling, keeps prompts compact for local 7B–14B models (ADR-04 §6), preserves clean 1:1 `ai_run_id` provenance and ADR-06 Layer A/Layer B separation, leaves every existing version untouched, and guarantees a provably acyclic same-template `parent_version_id` lineage DAG.

---

### 1.1 Fresh Full-Plan Regeneration Pipeline (`POST /workflows/plan`)

Every AI regeneration executes the exact established ADR-05 `pedagogical_plan_generation` workflow (`POST /workflows/plan`) with **zero** parallel regeneration pipeline and **zero** weakened validation or provenance contract.

Each regeneration builds fresh authorized plan context from:
1. The pinned **approved** `curriculum_version` (verified live at enqueue, worker claim, and Stage 5 commit).
2. The structured official `pdm` baseline from PostgreSQL.
3. Fresh authorized role-partitioned retrieval passes (`pdm`, `guide_pedagogique`, `guide_evaluation`, and optional session-scoped `instructor_enrichment` per ADR-03).
4. Live Formateur authorization and provenance checks (ADR-03 §4.3, ADR-07 Decision 2).
5. Current Formateur `PlanGenerationInputs v1.0`.

Every regeneration traverses all five established stages without bypass: Checkpoint #1 frozen authorized snapshot → Stage 2 Pydantic structural validation (+ max 1 durable repair per epoch) → Stage 3 fail-closed citation membership & documentary-role verification → Stage 4 deterministic domain validation & authoritative objective classification → Stage 5 live ownership/authorization revalidation, idempotency check, and atomic persistence.

---

### 1.2 Strict Prior-Plan Prompt-Grounding Boundary & Epistemic Clarification

**Mandatory boundary:** Previous plan content must **never** be passed to the AI Engine or LLM as regeneration context.

Explicitly prohibited targets for any prior-version content:
- Python workflow HTTP request payloads and Pydantic generation inputs
- LLM generation prompts and structured-output repair prompts
- Retrieved-context construction and provider-specific generation adapters
- `PlanGenerationInputs v1.0` and `PedagogicalPlanOutput v1.0`
- Any model-facing serializer or helper

Explicitly prohibited prior-version data:
- `session_template_versions.content_json`
- Previous `learning_objectives`, `activities`, `pedagogical_methods`, `assessment_approach`, `resources`, or `safety_instructions`
- Previous citations copied from earlier versions or previous `ai_run_outputs`

The **only** permitted link to a prior version is the server-validated `parentVersionId` lineage reference, which stays strictly outside every model-facing payload.

**Why this boundary exists:** A previous plan may contain Formateur-authored edits, `instructor_defined` objectives, post-edit citation drift, or historical citations that do not support rewritten text. Reinserting prior plan content into the prompt would let the model echo prior instructor wording while attaching fresh official citations to it.

**Accurate security claim (epistemic boundary):**
Use **Zero Direct Prior-Plan Prompt Recycling + Strict Existing Provenance and Objective-Classification Enforcement** — **not** an absolute claim of "zero authority laundering." A Formateur can still paste text from an older plan into `planningNotes` or `localConstraints`. Therefore:
- All `PlanGenerationInputs v1.0` fields remain strictly untrusted planning guidance wrapped in untrusted-data prompt delimiters (ADR-04 §7.1).
- They never enter the verified-source registry and never independently establish official documentary evidence.
- They cannot independently promote any objective to `official_requirement` or `officially_derived`.
- Stage 3 citation membership & documentary-role verification and Stage 4 / ADR-06 Decision 4 authoritative objective classification remain mandatory; model-supplied `proposed_classification` is never accepted as proof of official authority.

---

### 1.3 `PlanGenerationInputs v1.0` Remains Unchanged

Regeneration reuses the exact existing ADR-04 §7.1 `PlanGenerationInputs v1.0` contract without modification:
- `targetLearnerLevel` (optional trimmed string, `2..200`)
- `localConstraints` (optional trimmed string, `2..1000`)
- `planningNotes` (optional trimmed string, `2..1500`)
- `includeEnrichment` (strict boolean, default `true`)

The Formateur steers regeneration by updating learner level, local constraints, pedagogical direction in `planningNotes`, or toggling `includeEnrichment`. `parentVersionId` must **never** be added to `PlanGenerationInputs v1.0` or `PedagogicalPlanOutput v1.0`.

---

### 1.4 Successful Regeneration Persistence & Version-Number Deferral

On successful Stage 5 commit, Node inserts a brand-new `session_template_versions` row:
- `session_template_id`: exact authorized template
- `creation_mode = 'ai_assisted'`
- `status = 'draft'`
- `has_formateur_edits = false`
- `ai_run_id` and `ai_run_retry_epoch`: exact generating AI Run and successful retry epoch
- `parent_version_id`: optional server-validated requested parent UUID, or `NULL`
- `revision_id`: fresh UUID, synchronously bound to `validated_revision_id = revision_id` and `validation_report_json` (`PedagogicalPlanValidationReport v1.0`, ADR-06 Decision 6)
- `content_json`: newly assembled canonical `PedagogicalPlanContent v1.0`

**One-to-one AI provenance:** One successful `(ai_run_id, ai_run_retry_epoch)` maps to exactly one `session_template_versions` row (enforced by Migration `0013`'s partial unique index `UNIQUE (ai_run_id, ai_run_retry_epoch) WHERE ai_run_id IS NOT NULL`). Original validated output stays in `ai_run_outputs`, verified chunk citations stay in `ai_run_sources`, canonical editable plan content stays in `session_template_versions.content_json`, and current validation stays in `validation_report_json`. Prior versions' `ai_run_sources` or `ai_run_outputs` are **never** copied or merged into the new version.

**Explicit `version_number` deferral:** Every successful regeneration creates a distinct new `session_template_versions` row, but the exact `version_number` allocation algorithm (never relying on an unprotected `MAX(version_number) + 1`), concurrent numbering behavior, and multi-draft coexistence limits are **explicitly deferred to ADR-08 Decision 3**.

---

### 1.5 Non-Destructive Preservation of Every Existing Plan Version

Regeneration must **never** mutate, overwrite, delete, replace, reject, or auto-archive the referenced parent or any other version in any of the five states (`draft`, `in_review`, `approved`, `rejected`, `archived`). Specifically, regeneration never modifies existing `content_json`, approval/rejection/archive metadata, `validation_report_json`, historical AI provenance, curriculum pinning, or an approved version's `superseded_by_id`. Superseding a prior approved version occurs **exclusively** via the separate explicit approval transaction following ADR-07 Decision 4 §4.9's old-first/new-second update order.

---

### 1.6 Optional `parentVersionId` Enqueue Input, Durable Storage & Worker Stage 5 Revalidation

1. **Enqueue input (`parentVersionId?: uuid | null`):**
   - `NULL` / omitted: initial generation or intentionally unlinked fresh generation.
   - Non-null UUID: records regeneration lineage to an **already-persisted** version on the **exact same `session_template_id`** in **any** of the five states (`draft`, `in_review`, `approved`, `rejected`, `archived`). Parent state is eligible across all five states because the parent is lineage metadata, never copied content or generation evidence.
   - **Enqueue authorization (ADR-07 Decision 2):** Derive `actorId` from server-side session claims, verify template ownership (`assertSessionTemplateAccess`), and when `parentVersionId` is supplied, verify existence, ownership, and exact `parent.session_template_id === sessionTemplateId` via `assertSessionTemplateVersionAccess` — returning uniform `403 RESOURCE_NOT_ACCESSIBLE` on missing, unowned, or cross-template parent IDs. Zero trust in client-supplied subject, ownership, actor, role, or curriculum-version fields.
2. **Durable storage in `ai_runs.input_refs_json.parentVersionId` (repository-verified additive dependency):**
   - *Verified repository baseline:* `database/migrations/0011_ai_run_infrastructure.sql:58` defines `ai_runs.input_refs_json jsonb NOT NULL DEFAULT '{}'::jsonb`; `services/api/src/db/schema.ts:527-530` types it as `Record<string, unknown>`; `services/api/src/services/ai-runs-service.ts:151-157` currently writes `source_grounding_check` fields only (`parentVersionId` does not exist yet); and `services/api/src/services/ai-worker-service.ts:1050-1067` explicitly cherry-picks only workflow-required fields into Python payloads (never serializing raw `input_refs_json` wholesale).
   - *Required Ticket 08 additive contract:* Store `parentVersionId: uuid | null` durably inside `ai_runs.input_refs_json` for `pedagogical_plan_generation` alongside `planInputs` so the exact requested parent remains stable across worker restarts, BullMQ retries, provider timeouts, Kill Switch deferrals, and manual `retryAiRun` epoch increments (never silently replacing it with a newer version at retry time).
   - *Strict serialization boundary:* The Node worker must pass **only** `planInputs` and Checkpoint #1 context to Python `/workflows/plan` — never `parentVersionId` and never raw `input_refs_json`.
3. **Worker Stage 5 revalidation (ADR-03 §4.3, ADR-05 §5, ADR-07 §2.9):**
   - Inside the locked Stage 5 commit transaction (`background_jobs FOR UPDATE` → `ai_runs FOR UPDATE` → `subjects FOR SHARE` → `curriculum_versions FOR SHARE` → … → `session_templates FOR UPDATE`), Node re-reads the durable `input_refs_json.parentVersionId`, re-verifies Formateur subject ownership (`subjects.created_by === ai_runs.requested_by`), verifies run/template/subject/curriculum-version alignment, verifies parent existence and `parent.session_template_id === ai_runs.session_template_id`, and inserts the new row with the exact original `parent_version_id`.
   - If the parent transitioned to another lifecycle state (e.g., `draft → approved` or `draft → rejected`) while the run was executing, it remains a valid lineage target as long as ownership and same-template identity still hold.
   - Any ownership or parent/template mismatch fails closed: zero `session_template_versions`, zero `ai_run_sources`, and zero `ai_run_outputs` persisted for the failed epoch, all existing versions preserved untouched, following ADR-05 run/job failure semantics.

---

### 1.7 Parent-Version DAG & Verified PostgreSQL Cycle-Prevention Proof

**Intended invariant:** Every `parent_version_id` edge points strictly from a newly inserted child to an already-existing earlier version on the same `session_template_id`, and `parent_version_id` is permanently immutable after `INSERT`.

**PostgreSQL `NOT DEFERRABLE` verification (critical internal nuance):**
In PostgreSQL, an immediate (`NOT DEFERRABLE`) foreign key is enforced by an internal **`AFTER INSERT` row-level RI trigger executed after all rows of the statement enter the heap**. Consequently, a `NOT DEFERRABLE` composite self-FK plus `CHECK (parent_version_id <> id)` alone does **not** prevent a single multi-row `INSERT` statement such as `INSERT INTO session_template_versions (id, session_template_id, parent_version_id, ...) VALUES ('A', 'T1', 'B', ...), ('B', 'T1', 'A', ...)` from inserting both rows first and resolving both FK checks into a 2-node cycle (`A ↔ B`).

**Required Migration `0013` enforcement (refining ADR-07 Decision 4 Phases 3 & 6):**
1. **Immediate composite self-FK:** `(parent_version_id, session_template_id) REFERENCES session_template_versions (id, session_template_id) ON DELETE RESTRICT NOT DEFERRABLE` + `CHECK (parent_version_id IS NULL OR parent_version_id <> id)`.
2. **Narrow `BEFORE INSERT FOR EACH ROW` parent-existence check inside `enforce_session_template_version_lifecycle`:** Before the child row enters the heap, when `NEW.parent_version_id IS NOT NULL`, verify `EXISTS (SELECT 1 FROM session_template_versions WHERE id = NEW.parent_version_id AND session_template_id = NEW.session_template_id)` and raise an exception if not found.
3. **Strict immutability & append-only history (ADR-07 §4.6):** `enforce_session_template_version_lifecycle` blocks any `UPDATE` changing `parent_version_id` (`NULL → value`, `value → NULL`, or `value1 → value2`) and blocks every `DELETE` on `session_template_versions`.

**Mathematical acyclicity proof (under these exact PostgreSQL guarantees):**
1. Because `BEFORE INSERT FOR EACH ROW` executes strictly *before* the current row enters the heap, row $r_i$ can only observe and reference rows already present in the heap strictly prior to $r_i$'s insertion — both across transactions (uncommitted concurrent rows are invisible under MVCC) and within any multi-row `INSERT` statement (subsequent tuples $r_j, j \ge i$ do not exist in the heap yet, so `VALUES (A, B), (B, A)` fails immediately on row `A`).
2. Assign each inserted row its strict sequential heap-insertion index $t(r)$. Every non-null edge $r_{\text{child}} \to r_{\text{parent}}$ satisfies $t(r_{\text{parent}}) < t(r_{\text{child}})$.
3. Because `parent_version_id` is permanently immutable after `INSERT` and `DELETE` is forbidden, no edge can ever be redirected to a later-inserted row.
4. Any directed cycle $r_1 \to r_2 \to \dots \to r_k \to r_1$ would require $t(r_1) > t(r_2) > \dots > t(r_k) > t(r_1)$, a contradiction. Therefore, the `parent_version_id` graph is strictly acyclic (a directed forest per `session_template`), without requiring recursive CTE cycle triggers.

**Strict separation of graphs:** The `parent_version_id` lineage DAG is orthogonal to `superseded_by_id` (approval-time superseding chain), `version_number` ordering (Decision 3), and `ai_runs.retry_epoch` (run retry ledger).

---

### 1.8 Failure, Manual Retry & Kill Switch Preservation

Preserving ADR-05 without introducing new retry mechanisms:
- **Any pre-persistence failure** (Stage 1 retrieval/context error, Stage 2 schema failure, Stage 3 citation/role rejection, Stage 4 integrity failure, provider timeout, network outage, or Kill Switch pause) persists **zero** `session_template_versions` rows and leaves every existing version untouched.
- **Manual retry (`retryAiRun`, `retry_epoch + 1`):** Reuses the same authorized `session_template_id` and exact original durable `input_refs_json.parentVersionId`, performs fresh authorization/curriculum/index/active-run checks (ADR-05 §5, ADR-07 §4.11), runs fresh grounded retrieval without prior plan content, persists a new version only on successful Stage 5 commit, and never overwrites a version produced by any prior epoch.
- **Kill Switch deferral:** Preserves `input_refs_json.parentVersionId` and all existing versions intact across pauses; upon resume, revalidates live authorization freshness (ADR-03 §4.3, ADR-05 §7) and never treats `parentVersionId` as a content snapshot or permanent authorization grant.

---

### 1.9 Rejected Alternatives

- **Option 2 — Pass prior plan's `content_json` into the LLM prompt (Rejected):** Introduces direct prior-plan prompt recycling and authority-laundering risk (model attaching fresh official citations to recycled unverified/Formateur-edited text), bloats context windows for local 7B–14B Ollama models (increasing truncation and Stage 2 repair failure rates), expands prompt-injection surface, blurs official evidence vs. historical draft content, and requires breaking changes to ADR-04's Python/provider contracts.
- **Option 3 — Partial section-level AI regeneration & merge (Rejected for Ticket 08 scope):** Breaks cross-section invariants (`activities` ↔ `pedagogical_methods.method_id`, `resources.resource_id`, `competency_codes`, and `planned_minutes` reconciliation), fractures 1:1 `ai_run_id` provenance and ADR-06 Layer A/Layer B separation, and requires a parallel suite of partial schemas and repair contracts. Surgical revisions are handled cleanly via manual cloning and editing in **ADR-08 Decision 2**.

---

### 1.10 Cross-ADR Consistency Audit & Remaining ADR-08 Decisions

Verified against ADR-01 through ADR-07 Decisions 1–4, `spec4.md` (§3.1, §3.5, §6.5, §8.4, §8.5), and live repository files (`0011`, `schema.ts`, `ai-runs.ts`, `ai-runs-service.ts`, `ai-worker-service.ts`): **zero contradictions found**. Additive Migration `0013` Phase 3/Phase 6 lineage refinement (`NOT DEFERRABLE` composite self-FK + `BEFORE INSERT FOR EACH ROW` parent-existence check) resolves the multi-row cycle gap that ADR-07 §4.4 explicitly delegated to ADR-08.

**Deferred boundaries preserved:**
- **ADR-08 Decision 2:** Manual cloning & post-approval / post-retirement editable draft creation — **Accepted** *(below)*
- **ADR-08 Decision 3 *(Next — Pending)*:** `version_number` allocation, multi-draft coexistence policy, Ticket 08 AC5 non-loss preservation across future artefacts & cross-curriculum-version boundary.
- **ADR-09 *(Pending)*:** Exact `audit_events` action names, regeneration/clone metadata envelopes & provenance DB immutability triggers.
- **ADR-10 *(Pending)*:** Final REST endpoint shapes, `session_templates.code` uniqueness scope, UI comparison flows & automated test suites.

---

## Decision 2 — Manual Cloning & Post-Approval / Post-Retirement Editable Draft Creation

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Clean Manual Clone (`creation_mode = 'manual'`, `ai_run_id = NULL`, immutable `parent_version_id = sourceVersion.id`) with Deterministic ADR-06 Objective/Reference Normalization, Required `expectedSourceRevisionId`, Fresh Layer B Validation, and Full AI Kill Switch Independence.**

**Rationale:** Provides a first-class, non-destructive, 100% AI-independent workflow for post-approval revision, stale-rule/blocked `in_review` recovery (ADR-07 Decision 3 Scenario B), and safe draft branching; preserves Migration `0013`'s strict 1:1 `(ai_run_id, ai_run_retry_epoch)` constraint and `creation_mode` dichotomy with zero schema churn; prevents fake AI-run citation carryover while independently preserving legitimately re-resolved official structured baseline support under ADR-06 Decisions 2 & 4; and enforces source-revision optimistic concurrency (`expectedSourceRevisionId`) inside the locked transaction.

---

### 2.1 Manual Clone Semantics (`cloneSessionTemplateVersion`)

Manual cloning is a pure server-side **copy-and-normalize** domain operation (not a combined clone-and-edit endpoint):

1. **Eligible source states:** Any persisted `session_template_versions` row on the **exact same `session_template_id`** across all five states: `draft`, `in_review`, `approved`, `rejected`, or `archived`.
   - Enables post-approval revision (`approved → new manual draft`) without mutating approved history.
   - Enables stale-rule/blocked recovery (`in_review` / `rejected` / `archived → new manual draft`, ADR-07 Decision 3 Scenario B).
   - Enables safe draft branching (`draft → new manual draft`) before exploratory edits.
2. **Curriculum eligibility:** Requires pinned `curriculum_versions.status === 'approved'`. If the pinned curriculum version is `superseded`, reject with `409 CURRICULUM_NOT_APPROVED` without repinning the source or clone and without mutating historical versions (ADR-01 §2.5, ADR-02 §2.4, ADR-07 §4.6).
3. **Pure copy — zero inline plan edits during clone:** The clone operation copies the exact locked source revision's `content_json`, applies deterministic objective/reference normalization (§2.5), runs synchronous Layer B validation under `CURRENT_PLAN_VALIDATION_RULE_VERSION` (§2.7), persists the new manual draft, and returns the new `revisionId` and fresh validation report. Subsequent Formateur content edits flow exclusively through ordinary draft `PATCH` with `expectedRevisionId` and reconstructable `audit_events` diffs (ADR-02 §2.5).
4. **Full AI Kill Switch & retrieval independence (`spec4.md` §14.3, §16.1 #18):** Cloning never invokes Python, any LLM provider, embeddings, or source-index retrieval — it remains 100% operational when the AI Kill Switch is OFF, when no provider is configured, and when `source_index_manifests` is unindexed or `reembed_required`, while still running all applicable deterministic Layer B domain validation.

---

### 2.2 Authorization, `expectedSourceRevisionId` Concurrency & Lock Order

Reusing ADR-07 Decision 2's centralized authorization boundary:
- Require `requireAuth(env)` (`401 UNAUTHENTICATED`) and `requireRole("formateur")` (`403 RESOURCE_NOT_ACCESSIBLE`).
- Derive `actorId` strictly from validated server-side session claims — never trusting client-supplied `actorId`, `createdBy`, role, `subjectId`, or `curriculumVersionId`.
- Authorize the Session Template and source version via `assertSessionTemplateVersionAccess(db, actorId, sessionTemplateId, sourceVersionId)`, returning uniform `403 RESOURCE_NOT_ACCESSIBLE` for missing, unowned, or cross-template IDs.

**Required source optimistic concurrency (`expectedSourceRevisionId`):**
Every clone request **must** supply `expectedSourceRevisionId` (required UUID), verified inside the locked transaction (never solely during an earlier HTTP read) so a clone can never silently copy a concurrently modified draft or revalidated revision:

1. Acquire only the locks required by the clone transaction, strictly in ADR-05 §5 ascending order:
   `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` → source `session_template_versions (FOR UPDATE)`.
   *(Locking `session_templates (FOR UPDATE)` coordinates concurrent version creation and future Decision 3 version-number allocation without locking unrelated `background_jobs`, `ai_runs`, or amendment rows.)*
2. Re-verify `subjects.created_by === actorId`, `curriculum_versions.status === 'approved'` (`409 CURRICULUM_NOT_APPROVED`), and `sourceVersion.session_template_id === sessionTemplateId` (`403 RESOURCE_NOT_ACCESSIBLE`).
3. Verify `sourceVersion.revision_id === expectedSourceRevisionId`; abort with **`409 CONFLICT`** on mismatch.
4. Copy the exact locked `sourceVersion.content_json`, apply deterministic normalization (§2.5), run synchronous Layer B validation (§2.7), and insert the new manual draft row atomically.

---

### 2.3 Clone Persistence Contract & Version-Number Deferral

On successful commit, insert a brand-new `session_template_versions` row:
- `session_template_id`: exact same template as source
- `status = 'draft'`
- `creation_mode = 'manual'`
- `ai_run_id = NULL`, `ai_run_retry_epoch = NULL`
- `parent_version_id = sourceVersion.id` (immutable same-template lineage)
- `revision_id`: fresh UUID, synchronously bound to `validated_revision_id = revision_id`
- `content_json`: copied canonical `PedagogicalPlanContent v1.0` after deterministic normalization
- `validation_report_json`: fresh Layer B `PedagogicalPlanValidationReport v1.0` generated under `CURRENT_PLAN_VALIDATION_RULE_VERSION`
- `has_formateur_edits = false` (per §2.4)
- `created_by`: server-derived authenticated Formateur `actorId`
- `created_at`, `updated_at`, and report `validatedAt`: authoritative PostgreSQL `now()` inside the transaction (`03-code-standards.md` §9)

Never reuse the source version's `revision_id`, `validated_revision_id`, `ai_run_id`, `ai_run_retry_epoch`, `validation_report_json`, `ai_run_outputs`, or `ai_run_sources`.

**Explicit `version_number` deferral:** Exact `version_number` allocation (never an unprotected `MAX(version_number) + 1`), concurrent allocation protection, multi-draft coexistence limits, and numbering-vs-lineage rules are **explicitly deferred to ADR-08 Decision 3**; `cloneSessionTemplateVersion` will adopt Decision 3's allocation rule verbatim.

---

### 2.4 Verified `has_formateur_edits` Semantic Contract

Direct inspection of `context/07-ui-rules.md:120-147` (§6 AI-Draft Visual Grammar), ADR-02 §1 & §2.6, and ADR-07 §4.6 confirmed:
- `context/07-ui-rules.md` §6 applies dashed purple borders and `[Proposition IA — À valider]` / `[Proposition IA — Modifiée]` **exclusively** to unapproved AI-generated drafts (`creation_mode = 'ai_assisted'`), and requires solid `border-border` treatment from birth for manual Formateur-authored content (`creation_mode = 'manual'`).
- ADR-02 §2.6 defines `has_formateur_edits` as tracking Formateur edits to an existing draft row, and ADR-07 §4.6 keeps `has_formateur_edits` unchanged during server-side report-only revalidation.

**Authoritative semantic definition (zero schema conflict, zero new column):**
- **`has_formateur_edits` means strictly whether THIS specific `session_template_versions` row has received one or more Formateur content `PATCH` mutations after its own creation.**
- It is strictly distinct from (1) `creation_mode = 'manual'` (how this row was created) and (2) `parent_version_id` (whether copied content inherited prior human or AI work from an ancestor).
- Accordingly:
  - A newly cloned manual version initializes with `creation_mode = 'manual'`, `parent_version_id = sourceVersion.id`, and **`has_formateur_edits = false`** (server-side clone normalization is not a post-creation Formateur edit).
  - The first subsequent content `PATCH` on that clone sets `has_formateur_edits = true`.
  - Visual treatment is driven by `creation_mode = 'manual'` (solid border from birth, never AI draft tags) plus explicit ancestor-origin display via `parent_version_id` (§2.9).

---

### 2.5 Objective Classification & `verified_source_refs` Normalization (ADR-06 Decisions 2 & 4)

Cloning must **never** carry forward ancestor AI-run-scoped citations as owned provenance, and must **never** blindly discard independently valid official structured baseline support or blindly preserve/downgrade classifications.

Inside the locked clone transaction, normalize every cloned `learning_objectives[]` entry deterministically against the pinned approved `curriculum_version`'s live authoritative database registries:

1. **Strip all run-scoped AI `retrieved_chunk` references:**
   - Remove every `retrieved_chunk` entry from cloned `learning_objectives[].verified_source_refs` (and any non-applicable/run-scoped reference). Never copy ancestor `ai_run_sources` or `ai_run_outputs`.
   - Independently re-resolve every remaining `structured_baseline` reference against the exact pinned approved `curriculum_version_id` (verifying `baselineKind`, server-resolved `origin = "official"`, entity membership in the pinned approved version, and canonical `officialText` for `baseline:objective:*`). Drop any unresolvable, non-official, or non-applicable reference without fabricating IDs.
2. **Re-evaluate `official_requirement` (strict ADR-06 §4.1(A)):**
   - Preserved **only** when: (a) source objective had `classification = 'official_requirement'` (never promoted upward), (b) zero `instructor_enrichment` refs remain, (c) at least one independently re-resolved `baseline:objective:*` (`baselineKind = "objective"`, `origin = "official"`, pinned approved `curriculum_version`) resolves to canonical `officialText`, and (d) `statement` matches `officialText` verbatim after trim + single-space normalization only.
   - If satisfied: preserve `official_requirement` and the independently re-resolved `baseline:objective:*` ref without rewriting `statement`.
   - If not satisfied: downgrade deterministically per step 3/4 (preserving `statement` verbatim).
3. **Re-evaluate `officially_derived` (strict ADR-06 §4.1(B) — neither blindly preserved nor blindly downgraded):**
   - Never preserve `officially_derived` merely because the ancestor had it, and never downgrade it merely because the clone has `creation_mode = 'manual'`.
   - Ancestor `retrieved_chunk` citations are already removed and cannot support the manual clone; uncited `competency_codes` alone, `guide_pedagogique`, `guide_evaluation`, `baseline:criterion:*`, and `instructor_enrichment` cannot qualify.
   - Preserved **only** when: (a) source objective was `officially_derived` (or downgraded from `official_requirement` — never promoted from `instructor_defined`), (b) zero `instructor_enrichment` refs apply, and (c) at least one independently re-resolved official PDM `structured_baseline` reference of a kind expressly permitted by ADR-06 §4.1(B) (`baseline:objective:*`, `baseline:module:*`, `baseline:sequence:*`, `baseline:seance:*`, or `baseline:competency:*`, strictly with `origin = "official"` in the pinned approved `curriculum_version`) remains valid.
   - If independent official PDM structured-baseline evidence cannot be established (for example, the ancestor `officially_derived` objective relied solely on stripped `pdm` `retrieved_chunk` citations): normalize to **`instructor_defined`**, set `verified_source_refs = []`, preserve `statement` verbatim, and record a current-revision `OBJECTIVE_CLASSIFICATION_DOWNGRADED` warning (`requiresInstructorReview = true`, per §2.6–§2.7).
   - *Epistemic note preserved:* Retaining `officially_derived` on independently re-resolved official PDM structured baseline refs reflects traceable association only — never machine-verified semantic entailment; any subsequent Formateur `statement` `PATCH` still deterministically downgrades it to `instructor_defined` per ADR-06 §4.3.
4. **Existing `instructor_defined` objectives:**
   - Remain `instructor_defined` with `verified_source_refs = []` (never upgraded during cloning).
5. **Whole-plan references outside `learning_objectives` (verified against ADR-04 §4 & §7.2):**
   - Inspection of ADR-04 §4 and §7.2 confirmed that `source_references` and `uncertainties_or_gaps` live exclusively on `PedagogicalPlanOutput v1.0`, **not** on canonical `PedagogicalPlanContent v1.0`. The only citation-ref-bearing field on `PedagogicalPlanContent v1.0` is `learning_objectives[].verified_source_refs` (alongside curriculum registries `competency_codes` and `assessment_approach.evaluation_criteria_codes`, which are validated fresh against live pinned curriculum tables). No invented reference fields are added; if any future plan-level reference field is introduced, run-scoped AI chunk refs must be stripped identically.

*Implementation prerequisite noted:* Because `PedagogicalPlanContent v1.0` and the `baseline:*` resolver do not yet exist in code, Ticket 08's shared baseline resolver (used by Checkpoint #1, manual picker, and clone normalization) must support deterministic server-side re-resolution of `baseline:objective:*`, `baseline:module:*`, `baseline:sequence:*`, `baseline:seance:*`, and `baseline:competency:*` (including `origin` and `officialText`) directly from the locked pinned approved `curriculum_version` in PostgreSQL.

---

### 2.6 Layer A / Layer B Separation & Validation Behavior at Clone Time

- **Layer A (Immutable ancestor AI provenance):** The source version keeps its own `ai_run_id`, `ai_run_retry_epoch`, `ai_runs.warnings_json`, `ai_run_sources`, and `ai_run_outputs` untouched. The manual clone owns **no** AI run (`ai_run_id = NULL`, `aiRunProvenance = null`), copies **zero** historical Layer A warnings or `ai_run_sources`, and never merges ancestor provenance into the clone's DTO.
- **Layer B (Fresh current-revision validation):** Inside the locked clone transaction, Node executes shared pure `validatePedagogicalPlanContent(...)` under `CURRENT_PLAN_VALIDATION_RULE_VERSION` against live locked approved curriculum registries (including shared curriculum-baseline availability warnings per ADR-06 §5.4C) and binds `validated_revision_id = revision_id` atomically:
  - **Tier 1 structural/referential integrity failure:** Fails closed (`400` / integrity error), zero clone row persisted, source untouched.
  - **Tier 2 fixable domain blockers** (e.g., cloning a stale-rule blocked `in_review` version under ADR-07 Decision 3 Scenario B): **Clone succeeds** and persists the new editable `draft` with `canApprove = false` and full `blockingIssues[]` so the Formateur can immediately fix blockers via `PATCH`.
  - **Tier 3 warnings:** Persisted in `validation_report_json` (including curriculum-baseline availability warnings, resource/safety/evaluation warnings, and current-revision `OBJECTIVE_CLASSIFICATION_DOWNGRADED` when §2.5 downgraded an objective from its source classification). Emits **zero** `POST_EDIT_CITATION_DRIFT` and **zero** AI-generation-only warnings (`NO_MODEL_CITATIONS_PROVIDED`, `STRUCTURED_OUTPUT_REPAIRED`, `PDM_RETRIEVAL_NOT_FOUND`, `ENRICHMENT_NOT_INDEXED_YET`).

---

### 2.7 Source Preservation, Parent Lineage & Superseding Independence

- **Zero mutation of source version:** On both success and failure, the source version's `content_json`, `status`, `revision_id`, `validation_report_json`, approval/rejection/archive metadata, AI provenance, `parent_version_id`, and `superseded_by_id` remain 100% untouched. On failure, zero partial rows or reports are persisted.
- **Parent lineage & DB integrity (ADR-07 §4.4, ADR-08 §1.7):** `parent_version_id = sourceVersion.id` obeys Migration `0013`'s immediate `NOT DEFERRABLE` composite same-template self-FK `(parent_version_id, session_template_id)`, `BEFORE INSERT FOR EACH ROW` parent-existence check, and post-insert immutability — guaranteeing zero cross-template cloning, zero cross-curriculum-version cloning (since the template pins the curriculum version), and strict DAG acyclicity.
- **Superseding independence:** Cloning an `approved` source **never** sets or modifies `superseded_by_id`; the approved source remains the current active approved plan until the new draft later completes a separate explicit approval transaction following ADR-06 Gates 1–4 and ADR-07 §4.9's old-first/new-second update order.

---

### 2.8 Rejected Alternatives

- **Option 2 — Hybrid `cloned_from_ai` mode carrying over ancestor `ai_run_id` / `retrieved_chunk` citations & multi-generation citation drift (Rejected):** Violates Migration `0013`'s clean `ai_assisted` vs. `manual` model and 1:1 `(ai_run_id, ai_run_retry_epoch)` constraint, creates complex multi-generation drift chains (clone of clone of AI draft) with ambiguous baselines, and falsely implies an ancestor AI run's retrieval snapshot still backs a newly branched manual revision.
- **Option 3 — Blank manual authoring only / no server-side cloning (Rejected):** Forces Formateurs to re-author entire plans from scratch to adjust an approved plan or recover from a blocked `in_review` version (ADR-07 Decision 3 Scenario B), undermining `spec4.md` §16.2's 15-minute preparation goal and AI-disabled usability (`spec4.md` §16.1 #18).

---

### 2.9 Audit, UI & Cross-ADR Consistency Boundaries

- **Domain facts supplied to ADR-09 (Audit):** Exact `parentVersionId`, `expectedSourceRevisionId` / source `revisionId`, new manual version ID, deterministic normalization outcome (including whether any objective classifications were downgraded), and confirmation that zero AI invocation occurred. Exact audit event action names, metadata envelopes, and persistence rules remain owned by **ADR-09**.
- **UI & REST boundaries owned by ADR-10:** Final REST route/payload shape (`expectedSourceRevisionId`), clone controls, side-by-side comparison, and explicit French provenance copy ensuring a manual clone is **never** displayed as AI-generated — e.g.: *« Copie manuelle créée depuis vK. La provenance IA d'origine reste consultable sur la version source. »* — with parent navigation opening the actual ancestor version and its separate read-only `aiRunProvenance`.
- **Cross-ADR consistency audit:** Reconciled against ADR-01 through ADR-08 Decision 1, `spec4.md` (§4.8, §8.4, §8.5, §14.3, §16.1 #18, §16.2), and `context/07-ui-rules.md` §6 — **zero contradictions found**.

---

## Decision 3 — Version Number Allocation, Multi-Draft Coexistence, Ticket 08 AC5 Non-Loss Preservation & Cross-Curriculum-Version Boundary

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Template-Serialized Monotonic `version_number` Allocation (`session_templates FOR UPDATE` + `COALESCE(MAX(version_number), 0) + 1`) + Uncapped Multi-Draft Coexistence + Explicit Four-Boundary AC5 Preservation + Strict Cross-Curriculum-Version Non-Cloning.**

**Rationale:** Provides deterministic, concurrent-safe, per-template monotonic `version_number` allocation with zero new Migration `0013` columns, zero counter-vs-rows drift, and zero new lock edges outside ADR-05 §5; preserves ADR-02 §2.3's non-destructive multi-draft coexistence without auto-archiving or artificial caps; defines Ticket 08 AC5 concretely across four explicit preservation boundaries (distinguishing preservation from future referential integrity and semantic compatibility); and enforces ADR-01's strict curriculum-version pinning without speculative cross-version remapping.

---

### 3.1 Concurrent-Safe Per-Template `version_number` Allocation Protocol

Every write path that creates a new `session_template_versions` row — **blank manual creation**, **manual cloning (ADR-08 Decision 2)**, **AI Stage 5 final persistence (ADR-05)**, and any future version-creating path — **must** execute the single canonical template-row serialization protocol:

1. Complete applicable authentication (`requireAuth`), role (`requireRole("formateur")`), subject/template/parent authorization (ADR-07 Decision 2), curriculum-eligibility, and concurrency (`expectedSourceRevisionId` for clone; lease/epoch fencing for Stage 5) checks.
2. Enter the ADR-05 §5-compatible transaction and acquire the required ancestor/workflow locks in ascending global order.
3. Acquire **`session_templates (FOR UPDATE)`** for the exact target `session_template_id`.
4. Re-verify template eligibility inside the locked transaction (`subjects.created_by === actorId`, pinned `curriculum_versions.status === 'approved'`, plus path-specific preconditions).
5. **Only after holding `session_templates (FOR UPDATE)`**, compute the next per-template number:
   ```sql
   SELECT COALESCE(MAX(version_number), 0) + 1
   FROM session_template_versions
   WHERE session_template_id = $1;
   ```
6. Insert the new `session_template_versions` row with the allocated `version_number`, fresh `revision_id = validated_revision_id`, `content_json`, and `validation_report_json`, and commit or roll back atomically.

**Repository comparison (non-mechanical adoption):**
- Matches the per-entity locked `MAX + 1` pattern in `services/api/src/services/curriculum-service.ts:575-599` (which locks `subjects FOR UPDATE`) and `services/api/src/services/amendment-service.ts:467-531` (which locks `subjects FOR UPDATE` + `instructor_amendments FOR UPDATE`), **adapted specifically** for Ticket 08 so numbering serializes per **`session_template` row** (`session_templates FOR UPDATE` after `subjects FOR SHARE` → `curriculum_versions FOR SHARE`) — allowing independent templates in the same subject to allocate concurrently while deliberately **omitting** Ticket 05's single-open-draft gate (`hasOpenVersion` / `one_open_per_group_idx`).

**Critical architectural distinctions & honest boundaries:**
- **Serialization protocol vs. `UNIQUE` backstop:** `UNIQUE (session_template_id, version_number)` (`spec4.md` §8.5, ADR-07 §4.4) is a **database collision backstop** preventing duplicate `(template, version_number)` tuples — it does **not** independently prove that every caller acquired `session_templates (FOR UPDATE)` before computing `MAX + 1`. Any writer bypassing the protocol is an architectural defect; any `UNIQUE` collision must fail closed (never silently retry with another number or overwrite an existing row).
- **Immutability & contiguous numbering precision:** Version rows are never deleted (ADR-07 §4.6), `version_number` is permanently immutable after `INSERT`, and allocated numbers are never reclaimed or reassigned. Under the compliant application/service transaction protocol, committed versions for a template receive contiguous numbers `1, 2, 3, …` because `MAX + 1` reads committed rows under `session_templates (FOR UPDATE)` and rolled-back inserts leave no row. *Database-role honesty:* PostgreSQL alone cannot stop an out-of-band raw SQL session using the shared application DB role from bypassing `session_templates (FOR UPDATE)` or explicitly inserting a skipped number (e.g., `version_number = 99`); contiguous numbering therefore relies on the controlled-write assumption that all `session_template_versions` writes go through authorized Node service/worker repositories obeying this protocol.
- **No mutable counter column & no global sequence:** Do **not** add `session_templates.next_version_number` (avoids mutating `session_templates` on every version insert and prevents counter-vs-rows drift) and do **not** use a global PostgreSQL `SEQUENCE` (avoids confusing cross-template gaps like `v1, v12, v29`).

---

### 3.2 Strict Separation: `version_number` vs. `parent_version_id` vs. `superseded_by_id`

Keep three orthogonal concepts strictly separate:

| Field | Authoritative Meaning |
|---|---|
| `version_number` | Per-template creation order (`1, 2, 3, …`) |
| `parent_version_id` | Immutable same-template lineage / branching DAG (ADR-08 Decision 1) |
| `superseded_by_id` | One-time approved-version superseding link (ADR-02 §2.1, ADR-07 §4.9) |

**Concrete behavioral consequences:**
- Sibling branching interleaves freely: `v3` may be cloned or regenerated from `v1` while `v2` already exists (`parent_version_id = v1.id`, `version_number = 3`).
- Approval order is completely independent of `version_number`: `v2` may be approved first, and `v1` may later be approved and supersede `v2` (`v2.superseded_by_id = v1.id`), following ADR-07 §4.9's old-first/new-second update order without altering either row's `version_number`.
- Parent lineage never implies the parent is currently approved, and creating a child never modifies the parent's `superseded_by_id`.
- Although `parent.version_number < child.version_number` holds as a consequence of existing-parent insertion order plus serialized allocation, it is **never** a substitute for Migration `0013`'s immediate `NOT DEFERRABLE` same-template composite self-FK, `BEFORE INSERT FOR EACH ROW` parent-existence check, and `parent_version_id` immutability (ADR-08 §1.7).

---

### 3.3 Multi-Draft Coexistence Policy (No Auto-Retirement, No Hard Cap)

Preserving ADR-02 §2.3 without copying Ticket 05's `one_open_per_group_idx`:
- Multiple `draft`, `in_review`, `approved` (1 current + any number of historically superseded), `rejected`, and `archived` versions may coexist under one `session_template`.
- **Zero automatic cleanup:** Regeneration and manual cloning must **never** auto-archive, auto-reject, delete, modify, or supersede any other version. Retirement occurs exclusively via explicit Formateur action (`POST .../reject` with mandatory `rejectionReason`, or `POST .../archive` with optional `archiveNote`, both requiring `expectedRevisionId` per ADR-07 Decision 3).
- **Zero artificial DB cap:** No hard maximum on open `draft`/`in_review` rows in Migration `0013`, preserving iterative AI comparison, manual branching, and stale-rule `in_review` recovery.
- **Strictly separate from active AI-run exclusivity:** ADR-07 §4.5's partial unique index `ai_runs_one_active_plan_run_per_template_uidx` limits concurrent **in-flight** `pedagogical_plan_generation` runs (`queued` / `running`) to at most one per template; it never restricts how many completed draft versions may coexist.
- **Optional non-blocking UX housekeeping (owned by ADR-10):** Future UI may display a gentle non-blocking prompt when many open drafts accumulate, without blocking valid version creation or auto-retiring any draft.

---

### 3.4 Ticket 08 AC5 — Four-Boundary Non-Loss Preservation Guarantee

**Ticket 08 AC5 formal definition:** Regenerating, manually cloning, or creating a new pedagogical plan version must **never** silently destroy, overwrite, retire, or invalidate unrelated approved content or preserved historical plan data across four explicit boundaries:

1. **Boundary 1 — Same `session_template`:**
   - Creating a new version preserves 100% of sibling versions: the current `approved` plan (`status = 'approved' AND superseded_by_id IS NULL`), all historically superseded `approved` versions, and every `draft`, `in_review`, `rejected`, and `archived` sibling.
   - Existing `content_json`, `validation_report_json`, Layer A AI provenance, and approval/rejection/archive metadata stay untouched; version creation has zero authority to change any sibling's lifecycle state or `superseded_by_id`.
2. **Boundary 2 — Sibling `session_templates`:**
   - Creating or regenerating a version on Template A never mutates, invalidates, or retires Template B — even within the same sequence, module, subject, or curriculum version.
   - Per-template version-number allocation locks only the target `session_templates` row (`FOR UPDATE`); shared ancestor rows (`subjects`, `curriculum_versions`) receive `FOR SHARE` read locks only per ADR-05 §5 (never granting permission to mutate sibling templates and never serializing unrelated templates behind one global numbering lock).
3. **Boundary 3 — Official Curriculum & Formateur Enrichment:**
   - Never mutates, deletes, or silently repins `curriculum_versions`, `modules`, `sequences`, `seances`, `competencies`, `evaluation_criteria`, `instructor_amendments`, `amendment_version_compatibilities`, official source documents, or indexed chunks.
   - AI regeneration reads authorized context freshly without modifying sources; manual cloning normalizes only the newly inserted manual row's copy.
4. **Boundary 4 — Forward-Compatible Tickets 09–13 (`artifacts`, `published_releases`, `session_deliveries`):**
   - **Fixed-version reference contract (required for future Tickets 09–13 schema decisions):** Downstream approved learning artefacts (lessons, demos, TPs, formative checks — Tickets 09–12), published releases, and cohort `session_deliveries` (Ticket 13) must reference an exact immutable `session_template_versions.id` (protected by `ON DELETE RESTRICT` when those tables are introduced), **never** a mutable "latest approved" alias.
   - Because Ticket 08 never deletes `session_template_versions`, never mutates approved rows, and keeps `status = 'approved'` even after one-time `superseded_by_id` linking, plan regeneration, post-approval cloning, superseding, or draft retirement can never overwrite, delete, or orphan downstream records.
   - *Honest scope boundary:* Migration `0013` protects `session_template_versions` only — future tables do not exist yet and must adopt this fixed-version FK contract in their own ADRs/migrations.

**Critical distinction — Preservation vs. Referential Integrity vs. Semantic Compatibility:**
1. **Data preservation:** Historical `session_template_versions` rows and their content/provenance remain intact and readable *(guaranteed by Ticket 08)*.
2. **Referential integrity:** Future downstream records continue pointing to real, protected `session_template_versions.id` rows *(architectural contract defined here; enforced by Tickets 09–13 FKs when built)*.
3. **Semantic compatibility:** Whether an older downstream artefact (e.g., a TP or quiz generated from plan `v1`) remains pedagogically aligned with a newly approved plan `v2` or a newer curriculum version *(not guaranteed by data preservation; belongs to downstream Ticket 09–13 review/compatibility workflows)*.

---

### 3.5 Cross-Curriculum-Version Non-Cloning Boundary (ADR-01 §2.5 & §4.3)

When a subject's official `curriculum_version` progresses (`v1 → superseded`, `v2 → approved`):
- **Preserved:** All `v1`-pinned `session_templates`, their `session_template_versions` (including historical approved plans), Layer A AI provenance, and Migration `0013`'s `session_template` re-review flags (`template_re_review_acknowledged`) remain permanently readable and intact without silent repinning or content alteration.
- **Blocked (`409 CURRICULUM_NOT_APPROVED`):** New blank version creation, manual cloning, draft `PATCH`, explicit `POST .../revalidate`, AI regeneration, `draft → in_review`, and `POST .../approve` on any `v1`-pinned template.
- **Permitted retirement exception (ADR-02 §2.4, ADR-07 Decision 3):** Existing `draft`/`in_review` versions on a `v1`-pinned template may still transition to `rejected` or `archived` **without content mutation**.
- **Strictly prohibited in Ticket 08 (zero cross-version cloning):**
  - Cloning a `v1`-pinned plan onto a `v2`-pinned `session_template`;
  - Mutating `session_template_versions.session_template_id` or repinning `session_templates.curriculum_version_id`;
  - Carrying `v1` official objectives, competency codes, or evaluation criteria into `v2` without an explicit approved compatibility/remapping contract.
- To plan under `v2`, the Formateur creates a new `session_template` under an approved `v2` sequence and authors or generates fresh plans against `v2`'s approved curriculum baseline. Any future cross-version migration/cloning workflow requires a dedicated future ADR.

---

### 3.6 Concurrency & Lock-Order Audit Across All Three Creation Paths

All three version-creation paths obey ADR-05 §5 / ADR-07 §4.11's verified global lock order (`background_jobs → ai_runs → subjects → curriculum_versions → instructor_amendments → amendment_version_compatibilities → session_templates → session_template_versions → curriculum_re_review_flags`):

| Creation Path | Required Lock Sequence (Prior to `MAX + 1` & `INSERT`) | Serialization Guarantee |
|---|---|---|
| **Manual blank creation** *(planned)* | `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` → `MAX + 1` → `INSERT` | Serializes on target template row only; zero lock on unrelated templates or AI runs. |
| **Manual clone (ADR-08 Decision 2)** *(planned)* | `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)` → source `session_template_versions (FOR UPDATE)` → verify `expectedSourceRevisionId` → `MAX + 1` → `INSERT` | Strictly ascending; coordinates source revision check and version numbering under `session_templates (FOR UPDATE)`. |
| **AI Stage 5 final commit (ADR-05; C2 Conflict 1 Accepted 2026-12-04)** *(planned)* | `background_jobs (FOR UPDATE)` → `ai_runs (FOR UPDATE)` → `ipa_internal.lock_and_verify_plan_stage5_context(...)` (`subjects FOR SHARE` → `curriculum_versions FOR SHARE` → `instructor_amendments FOR SHARE, id ASC` → `amendment_version_compatibilities FOR SHARE, id ASC` → `session_templates FOR UPDATE`) → `MAX + 1` → `INSERT` | Strictly ascending; derives `session_template_id` exclusively from fenced `ai_runs`; keeps `ipa_worker` `SELECT`-only on `session_templates`; any `IP501`–`IP507` exception forces TX 1 `ROLLBACK` so zero `version_number` is ever consumed on failure. |

**Pairwise race behavior on the same template (architectural analysis — not runtime-tested yet):**
- *AI Stage 5 vs. AI Stage 5 replay:* Serialized at `background_jobs (FOR UPDATE)` + lease token + epoch unique index (at most one persisted row per epoch).
- *AI Stage 5 vs. manual blank*, *AI Stage 5 vs. manual clone*, *manual blank vs. manual clone*, *two manual clones*, and *two blank creations:* All serialize cleanly at `session_templates (FOR UPDATE)`; the second waiter sees the first writer's committed row and allocates the next consecutive `version_number` with zero collisions.
- *Different templates under the same subject:* Both take compatible `subjects (FOR SHARE)` + `curriculum_versions (FOR SHARE)` and lock distinct `session_templates` rows (`FOR UPDATE`), allocating concurrently without cross-template blocking.

*Implementation gap noted honestly:* None of the three Ticket 08 version-creation services exist in the repository yet (implementation starts only after ADR-09, ADR-10, and the implementation plan are approved).

---

### 3.7 Rejected Alternatives

- **Option 2 — Dedicated mutable `session_templates.next_version_number` counter + hard DB cap on open drafts (Rejected):** Introduces a second mutable source of truth that can drift from actual version rows, forces `UPDATE session_templates` on every version insert (complicating `enforce_session_template_integrity`), adds unnecessary schema/trigger complexity, and artificially blocks legitimate Formateur iteration/comparison.
- **Option 3 — Global PostgreSQL `SEQUENCE` + auto-archiving prior drafts on regeneration + speculative cross-curriculum-version cloning (Rejected):** Global sequences produce confusing cross-template version gaps (`v1, v12, v29`), auto-archiving violates ADR-02 §2.3 by silently hiding unapproved Formateur edits, and speculative cross-version cloning violates ADR-01 §2.5/§4.3 by risking carryover of obsolete `v1` objectives, competencies, and evaluation criteria into `v2`.

---

### 3.8 Deferred Ownership Boundaries & Unresolved Implementation Prerequisites

- **ADR-09 *(Pending — Not Started)*:** Exact `audit_events` action names, regeneration/clone metadata envelopes, append-only audit persistence, and DB immutability trigger decisions for `ai_run_outputs` / `ai_run_sources`.
- **ADR-10 *(Pending — Not Started)*:** Default version-list ordering, side-by-side comparison UI, optional non-blocking open-draft housekeeping hints, final REST route contracts, automated concurrency/collision tests, and **resolution of `session_templates.code` uniqueness scope (`curriculum_version_id` vs. `sequence_id`) — Migration `0013` SQL must not be authored until this dependency is resolved**.
- **Migration `0013` & service implementation:** Not yet created or executed; ADR-08 closure confirms architectural alignment only.

---

### 3.9 Cross-ADR Consistency Audit (ADR-01 through ADR-08)

Verified all 18 invariants across ADR-01 through ADR-08 Decisions 1–3, `spec4.md` (§3.1, §3.5, §4.8, §6.5, §8.4, §8.5, §14.3, §16.1 #18, §16.2), Ticket 04 (`curriculum-service.ts`), Ticket 05 (`amendment-service.ts`), and ADR-07 Decision 4's Migration `0013` blueprint: **zero unresolved architectural contradictions remain**.

---

## ADR-08 Decision Summary *(Closed — All 3 Decisions Accepted)*

- **Decision 1:** AI regeneration strategy, prompt-grounding boundary & `parent_version_id` lineage semantics — **Accepted** *(Option 1: full-plan fresh grounded regeneration via `POST /workflows/plan`, Zero Direct Prior-Plan Prompt Recycling, unchanged `PlanGenerationInputs v1.0`, durable `input_refs_json.parentVersionId` excluded from model payloads, `NOT DEFERRABLE` composite self-FK + `BEFORE INSERT FOR EACH ROW` parent-existence DAG proof)*
- **Decision 2:** Manual cloning & post-approval / post-retirement editable draft creation — **Accepted** *(Option 1: pure-copy manual clone `creation_mode = 'manual'`, `ai_run_id = NULL`, required `expectedSourceRevisionId`, verified `has_formateur_edits = false` post-creation semantics, deterministic ADR-06 objective/structured-baseline normalization, fresh Layer B validation, 100% AI Kill Switch & index independence)*
- **Decision 3:** `version_number` allocation, multi-draft coexistence, Ticket 08 AC5 non-loss preservation & cross-curriculum-version boundary — **Accepted** *(Option 1: template-serialized `session_templates FOR UPDATE` + `COALESCE(MAX(version_number), 0) + 1` with `UNIQUE` backstop, uncapped coexisting drafts with zero auto-retirement, explicit 4-boundary AC5 preservation + fixed-version Tickets 09–13 contract, strict cross-curriculum-version non-cloning)*

---

# ADR-09 — Provenance & Audit Trail

- **Status:** **Accepted (Closed)** *(Decisions 1–3 Accepted & Cross-Audited — 2026-11-27)*
- **Last Updated:** 2026-11-27
- **Scope:** Canonical Ticket 08 `audit_events` action vocabulary, structured metadata envelopes & reconstructable draft-edit diff contract (Decision 1); Layer A AI provenance persistence (`ai_run_outputs` output-key layout, `ai_run_sources` mapping & read-only `aiRunProvenance` sibling projection — Decision 2); and PostgreSQL immutability trigger hardening for `ai_run_outputs`/`ai_run_sources` + privacy/retention boundaries (Decision 3).
- **Unchanged Upstream Guarantees:** Preserves ADR-01 through ADR-08 (ADR-02 version immutability & reconstructable edit-history semantics, ADR-06 validation reports & Layer A/Layer B separation, ADR-07 approval acknowledgements/authorization/lifecycle/Migration `0013` invariants, ADR-08 regeneration/cloning/preservation, and PostgreSQL's append-only `audit_events` table from `0001_identity_subjects.sql:41-62`).

---

## Decision 1 — Canonical Ticket 08 `audit_events` Action Vocabulary, Structured Metadata Envelopes & Reconstructable Draft-Edit Diff Contract

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Ten Explicit Domain-Specific Ticket 08 Plan Action Strings + Reused Cross-Cutting Actions (`ai_run_lifecycle`, `re_review_flag_resolved`) + Reconstructable Top-Level Canonical Field Diffs (`{ field, before, after }`) + Atomic Transactional Audit Persistence (with `{ ok: false }` Committed Refusal Pattern for `plan_approval_rejected`).**

**Rationale:** Satisfies `spec4.md` §6.5 & §13.5 and ADR-02 §2.5's reconstructable edit-history requirement using PostgreSQL's existing append-only `audit_events` table without introducing a parallel edit-history table, keeps approval-attempt refusals (`plan_approval_rejected`) strictly distinct from explicit lifecycle rejection (`plan_rejected`) and archival (`plan_archived`), preserves exact Ticket 03–07 event semantics, enforces deterministic bounded diff envelopes with zero silent truncation, and upholds strict privacy and server-derived authority.

---

### 1.1 Verified Repository Baseline (`audit_events` & `audit-service.ts`)

Direct inspection of `database/migrations/0001_identity_subjects.sql:41-62`, `services/api/src/services/audit-service.ts:1-23`, `services/api/src/services/curriculum-service.ts:1034-1066`, `services/api/src/app.ts:41`, `context/01-project-overview.md:395-426`, and `context/03-code-standards.md:206-223` confirmed:

- **`audit_events` schema (`0001:41-62`):** Columns are `(id uuid PK, actor_id uuid REFERENCES users(id) ON DELETE SET NULL, action text NOT NULL, target_type text NOT NULL, target_id uuid, occurred_at timestamptz NOT NULL DEFAULT now(), metadata jsonb NOT NULL DEFAULT '{}'::jsonb)` with `audit_events_append_only` (`BEFORE UPDATE OR DELETE`) blocking all mutation/deletion.
- **Target-type & action DB constraints:** Neither `target_type` nor `action` currently carries a PostgreSQL `CHECK` constraint or enum, so `'session_template'` and `'session_template_version'` require **zero migration change** on `audit_events`. No metadata schema-version column exists (no redundant generalized audit-versioning framework is introduced).
- **`audit-service.ts` gap:** `logAuditEvent(db: DbOrTx, event: AuditEventInput)` currently accepts arbitrary `string` values for `action` and `targetType`. Introducing a strict canonical TypeScript allowlist (`AUDIT_EVENT_ACTIONS`, `AUDIT_TARGET_TYPES`) and mirroring the ten new actions into `context/01-project-overview.md` and `context/03-code-standards.md` §13 are recorded as mandatory synchronized implementation-time tasks (§1.8).
- **Verified HTTP body ceiling:** `services/api/src/app.ts:41` configures `express.json({ limit: "100kb" })`, bounding incoming JSON request payloads to `100 KB`.

---

### 1.2 Reused Cross-Cutting Audit Actions (Preserved Unchanged)

1. **`ai_run_lifecycle` (`target_type = 'ai_run'`):**
   - Preserves existing action name, existing metadata fields, and Ticket 06/07 `source_grounding_check` / `source_index_rebuild` semantics untouched.
   - Extended metadata for `workflow = 'pedagogical_plan_generation'` (all server/DB-derived; null/omitted where not applicable to a lifecycle stage):
     - `subjectId`, `sessionTemplateId`, `curriculumVersionId` (always present)
     - `parentVersionId` (nullable UUID from durable `input_refs_json.parentVersionId`)
     - `retryEpoch` (integer `>= 1`), `lifecycle` (e.g., `queued`, `manual_retry_queued`, `running`, `needs_review`, `succeeded`, `failed`, `deferred_ai_disabled`)
     - `rejectedCitationsCount` (non-negative integer on Stage 3 / terminal states)
     - `createdVersionId` (UUID on Stage 5 success when a plan version was persisted; `null`/omitted on enqueue, retry, deferral, or failure)
   - Never stores raw LLM prompts, full provider request/response bodies, or retrieved-chunk text dumps.
   - **Co-emission on Stage 5 success:** Inside the same successful Stage 5 commit transaction, `ai_run_lifecycle` records the AI Run's terminal transition while `plan_version_created` records the resulting new `session_template_versions` row — distinct targets and distinct responsibilities, never duplicate records.
2. **`re_review_flag_resolved` (`target_type = 'curriculum_re_review_flag'`):**
   - Preserves existing amendment and structural flag semantics untouched (and keeps Ticket 05's `re_review_flags_amendment_same_subject_fk` 100% intact).
   - Extended metadata for `targetType = 'session_template'`: `subjectId`, `fromVersionId`, `toVersionId`, `targetType = 'session_template'`, `sessionTemplateId`, `targetKey`, `resolutionTrigger = 'template_re_review_acknowledged'`, `resolutionNote`. No duplicate plan action is invented for re-review flag resolution.

---

### 1.3 Ten Canonical New Ticket 08 Audit Actions & Metadata Envelopes

All ten actions use server-derived `actor_id` (from verified session claims), PostgreSQL-generated `occurred_at` (`03-code-standards.md` §9), authoritative DB IDs, and optional `requestId` (only when available from trusted `requestContext` on HTTP-initiated operations):

| # | `action` | `target_type` | Tx Boundary | Required Metadata | Optional / Conditional Metadata |
|---|---|---|---|---|---|
| 1 | `session_template_created` | `session_template` | Same tx as `INSERT` | `subjectId`, `curriculumVersionId`, `sequenceId`, `sourceSeanceId` (nullable), `code`, `plannedMinutes`, `deliveryType` | `requestId` |
| 2 | `session_template_updated` | `session_template` | Same tx as `UPDATE` (never on no-op) | `subjectId`, `curriculumVersionId`, `changedFields`, `changes` (`Array<{ field, before, after }>` over editable metadata allowlist only; excludes frozen pinning/identity columns) | `requestId` |
| 3 | `plan_version_created` | `session_template_version` | Same tx as `INSERT` (never on failed AI run) | `subjectId`, `sessionTemplateId`, `curriculumVersionId`, `versionNumber`, `revisionId`, `creationMode`, `creationOrigin` (`'manual_blank' \| 'manual_clone' \| 'ai_generated'`), `canApprove`, `blockingCount`, `warningCount` | `parentVersionId` (nullable); for `manual_clone`: `expectedSourceRevisionId`, `normalizedDowngradedObjectiveIds`; for `ai_generated`: `aiRunId`, `aiRunRetryEpoch`; `requestId` |
| 4 | `plan_draft_edited` | `session_template_version` | Same tx as `PATCH` (never on no-op or failure) | `subjectId`, `sessionTemplateId`, `versionNumber`, `previousRevisionId`, `newRevisionId`, `changedFields`, `changes` (`Array<{ field, before, after }>` per §1.4), `canApprove`, `blockingCount`, `warningCount`, `driftCount` | `requestId` |
| 5 | `plan_submitted_for_review` | `session_template_version` | Same tx as `draft → in_review` (after ADR-07 §3.2 gate passes) | `subjectId`, `sessionTemplateId`, `versionNumber`, `revisionId`, `ruleVersion`, `warningCount` | `requestId` |
| 6 | `plan_revalidated` | `session_template_version` | Same tx as explicit `POST .../revalidate` (`content_json` unchanged) | `subjectId`, `sessionTemplateId`, `versionNumber`, `status` (`'draft' \| 'in_review'`), `previousRevisionId`, `newRevisionId`, `previousRuleVersion`, `newRuleVersion`, `previousCanApprove`, `newCanApprove`, `blockingCount`, `warningCount` | `requestId` |
| 7 | `plan_approved` | `session_template_version` | Same tx as superseding + `approved` transition | `subjectId`, `sessionTemplateId`, `curriculumVersionId`, `versionNumber`, `revisionId`, `ruleVersion`, `previousStatus` (`'draft' \| 'in_review'`), `supersededVersionId` (nullable), `acknowledgedWarningCodes`, `acknowledgedFindingsCount`, `acknowledgedFindingSummary` (§1.5) | `approvalNote` (trimmed, `<= 2000`), `requestId` |
| 8 | `plan_approval_rejected` | `session_template_version` | Committed `{ ok: false }` inside approval tx (§1.6) | `subjectId`, `sessionTemplateId`, `versionNumber`, `expectedRevisionId`, `rejectionCategory` | `currentRevisionId` (when safely available), `blockingCodes`, `missingWarningCodes`, `spuriousWarningCodes`, `requestId` |
| 9 | `plan_rejected` | `session_template_version` | Same tx as `draft/in_review → rejected` | `subjectId`, `sessionTemplateId`, `versionNumber`, `previousStatus`, `revisionId`, `rejectionReason` (mandatory trimmed `1..2000`), `afterCurriculumSupersession` (`boolean`) | `requestId` |
| 10 | `plan_archived` | `session_template_version` | Same tx as `draft/in_review → archived` | `subjectId`, `sessionTemplateId`, `versionNumber`, `previousStatus`, `revisionId`, `archiveNote` (nullable, trimmed `<= 2000`), `afterCurriculumSupersession` (`boolean`) | `requestId` |

**`plan_version_created` origin rules:** `creationOrigin` is derived strictly by the trusted server operation path (never client input); never embeds the full `content_json` body; `parentVersionId` records lineage only (never claiming parent content entered an LLM prompt); `manual_clone` carries zero `aiRunId`; `ai_generated` preserves exact 1:1 `(aiRunId, aiRunRetryEpoch)`.

---

### 1.4 Reconstructable Draft-Edit Diff Contract (`plan_draft_edited`)

1. **Canonical top-level editable field allowlist (derived strictly from ADR-04 §7.2 `PedagogicalPlanContent v1.0`, lexicographically sorted — `schema_version` excluded as fixed `"1.0"`):**
   `["activities", "assessment_approach", "competency_codes", "delivery_type", "description", "learner_level", "learning_objectives", "pedagogical_methods", "planned_minutes", "prerequisites", "resources", "safety_instructions", "title"]`.
   *(For `session_template_updated`, the canonical editable metadata allowlist excludes all ADR-07 §4.3 frozen pinning/identity columns and sorts deterministically over editable metadata keys.)*
2. **Pure canonical diff computation (`computeCanonicalPlanDiff(before, after)`):**
   - Compares locked pre-update persisted `before` `content_json` against the newly validated post-update canonical `after` `content_json` — **never** trusting client-claimed changed fields.
   - Emits `changes: Array<{ field, before, after }>` containing **only** top-level fields whose canonical value actually changed (arrays preserve meaningful order; nested object keys serialize deterministically; optional absent/null values use uniform canonical JSON representation).
   - `changedFields` equals `changes.map((c) => c.field)` in deterministic lexicographical order (strict 1-to-1 bijection, zero duplicates, zero unchanged fields).
   - If `changes.length === 0` (no-op `PATCH`), emit **zero** `plan_draft_edited` event.
3. **In-transaction atomic flow:** Load locked draft → verify `expectedRevisionId` → capture canonical `before` → apply authorized `PATCH` → execute shared `validatePedagogicalPlanContent` (+ `detectPostEditCitationDrift` for AI-assisted drafts) → compute `computeCanonicalPlanDiff(before, after)` → verify metadata byte ceiling → update `session_template_versions` → insert `plan_draft_edited` via `logAuditEvent(tx, ...)` → commit atomically.
4. **Verified maximum metadata/diff size & zero silent truncation:**
   - Derived from `services/api/src/app.ts:41` (`express.json({ limit: "100kb" })`) and ADR-04 §7.2's strict per-field bounds (where a maximum-size HTTP `PATCH` replacing every canonical field produces at most ~`100 KB` `before` + ~`100 KB` `after` + envelope overhead):
     - **`plan_draft_edited` metadata ceiling:** **`256 KiB` (`262,144` UTF-8 bytes)** serialized JSON.
     - **Non-diff Ticket 08 audit events metadata ceiling:** **`16 KiB` (`16,384` UTF-8 bytes)** serialized JSON.
   - **Mandatory reconstructability invariant:** If a valid canonical edit's serialized `plan_draft_edited` metadata would exceed `256 KiB`, Node must **never** silently truncate `before`/`after` values, **never** omit a changed field, and **never** commit the draft mutation without its reconstructable audit record — it must roll back the transaction and fail closed (`422 VALIDATION_FAILED` with deterministic detail `AUDIT_METADATA_SIZE_EXCEEDED`).

---

### 1.5 `plan_approved` Compact Acknowledgement Summary vs. Authoritative Snapshot

`plan_approved` records `acknowledgedWarningCodes` (sorted unique codes), `acknowledgedFindingsCount`, and `acknowledgedFindingSummary` containing **only** compact typed identity fields present in the ADR-06 Decision 6 / ADR-07 Decision 1 finding contracts:
- For `warnings[]` findings (`PlanValidationIssue`): `{ code, fieldPath, entityId? }`
- For `postEditDrift[]` findings (`PostEditDriftFinding`): `{ code, scopeKind, targetSection, objectiveId?, fieldPath }`

The complete authoritative immutable snapshot remains exclusively in `session_template_versions.acknowledged_warnings_json` (ADR-07 Decision 1 §1.5) — never duplicated in full inside `audit_events.metadata`.

---

### 1.6 `plan_approval_rejected` Committed `{ ok: false }` Pattern & Anti-Enumeration Boundary

Mirroring Ticket 04's proven `curriculum_approval_rejected` implementation (`services/api/src/services/curriculum-service.ts:1034-1066`):

1. **Scope:** Strictly for an **authenticated, authorized Formateur's** expected business refusal on an existing accessible `session_template_version` — distinct from explicit lifecycle rejection (`plan_rejected`):
   - Tier 2 blockers (`422 VALIDATION_FAILED`, `rejectionCategory = 'blocking_validation_issues'`)
   - Missing required Tier 3 warning acknowledgements (`422 VALIDATION_FAILED`, `rejectionCategory = 'missing_warning_acknowledgements'`)
   - Unknown/duplicate warning acknowledgement codes (`422 VALIDATION_FAILED`, `rejectionCategory = 'invalid_warning_acknowledgements'` — **never** echoing arbitrary untrusted client strings into audit metadata)
   - Known stale/spurious acknowledgement codes (`409 CONFLICT`, `rejectionCategory = 'spurious_warning_acknowledgements'`)
   - Stale `expectedRevisionId`, stale `ruleVersion`, or stored/live fingerprint mismatch (`409 CONFLICT`, `rejectionCategory = 'stale_revision_or_validation'`)
   - Superseded pinned curriculum (`409 CURRICULUM_NOT_APPROVED`, `rejectionCategory = 'curriculum_not_approved'`)
2. **Committed `{ ok: false }` transaction semantics:** Inside the locked approval transaction, after Gates 1–4 / Decision 1 detect a business refusal and **before** any mutation of `session_template_versions`, insert `plan_approval_rejected` via `logAuditEvent(tx, ...)` and return `{ ok: false, error }` so the transaction **commits** the audit refusal row (never throwing inside the tx to roll it back!). Outside the transaction, map `{ ok: false, error }` to the exact HTTP `409` or `422` error envelope.
3. **Strict anti-enumeration & authorization exclusion (ADR-07 Decision 2):** Never emit `plan_approval_rejected` for unauthenticated requests (`401`), non-Formateur role denials (`403`), missing UUIDs, unowned resources, or cross-template/cross-subject IDOR attempts — preserving uniform `403 RESOURCE_NOT_ACCESSIBLE` with zero existence-oracle audit channel.
4. **Unexpected database/infrastructure failure boundary:** If a DB error rolls back the transaction or the refusal audit insert itself fails, never convert an infrastructure failure into a business refusal event and never silently drop the audit insert while returning the ordinary `409`/`422` refusal; fail closed with an error response per the established server error boundary.

---

### 1.7 Privacy, Information Minimization & Rejected Alternatives

**Privacy & minimization (`spec4.md` §14.2, `03-code-standards.md` §13):** Audit metadata never stores session cookies, auth tokens, credentials, API keys, provider secrets, raw provider request/response bodies, raw LLM prompts, hidden model reasoning, retrieved-document text dumps, untrusted `planningNotes` copies, full untouched `content_json` snapshots, full `acknowledged_warnings_json` copies, or unnecessary learner personal data. Only proportionate IDs, canonical changed-field `{ field, before, after }` diffs, allowlisted warning codes/finding identities, lifecycle context, and explicitly bounded notes (`approvalNote`, `rejectionReason`, `archiveNote`) are stored.

**Rejected alternatives:**
- **Option 2 — Coarse generic actions (`plan_lifecycle_changed` / `plan_updated`) with field-names-only metadata (Rejected):** Violates ADR-02 §2.5 (cannot reconstruct actual edits), obscures approval vs. rejection vs. archival reporting, and drops expected approval-refusal visibility.
- **Option 3 — Separate `plan_edit_history` table with full `content_json` snapshots per `PATCH` (Rejected):** Duplicates PostgreSQL's append-only `audit_events` mechanism, fragments audit history across two tables, adds unnecessary schema/trigger/retention surface, and repeatedly stores untouched sections.

---

### 1.8 Implementation Synchronization Prerequisites & Cross-ADR Audit

- **Atomic implementation-time synchronization (deferred until Ticket 08 coding):**
  1. Mirror the 10 new action names into `context/01-project-overview.md:395-426` and `context/03-code-standards.md:206-223`.
  2. Add strict TypeScript `AUDIT_EVENT_ACTIONS` and `AUDIT_TARGET_TYPES` allowlists plus metadata byte-size guards (`256 KiB` diff / `16 KiB` non-diff) in `services/api/src/services/audit-service.ts`.
  3. Implement pure `computeCanonicalPlanDiff(before, after)` in `services/api/src/domain/`.
  4. Keep REST audit/history DTOs and automated audit-emission tests owned by **ADR-10**.
- **Cross-ADR consistency audit:** Verified all 19 invariants against ADR-01 through ADR-08, `spec4.md` (§6.5, §13.5, §14.2), `0001_identity_subjects.sql`, `audit-service.ts`, `curriculum-service.ts:1034-1066`, `01-project-overview.md`, and `03-code-standards.md` — **zero contradictions found**.

**Remaining ADR-09 decisions:**
- **Decision 2:** Layer A AI provenance persistence (`ai_run_outputs` output-key layout, `ai_run_sources` mapping & read-only `aiRunProvenance` sibling projection) — **Accepted** *(below)*
- **Decision 3 *(Next — Pending)*:** Database immutability trigger hardening for `ai_run_outputs` & `ai_run_sources` + privacy/redaction & retention boundaries.

---

## Decision 2 — Layer A AI Provenance Persistence Contract, Output-Key Layout, Citation Provenance Mapping & Read-Only `aiRunProvenance` Projection

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Three Dedicated Epoch-Scoped `ai_run_outputs` Records + Unmodified Ticket 06/07 `ai_run_sources` (Verified `retrieved_chunk` Only) + Strict Read-Only `aiRunProvenance` Sibling Projection.**

**Rationale:** Closes ADR-06 Decision 5 §5.3's verified persistence gap with **zero DDL changes** to `ai_run_outputs` or `ai_run_sources`, preserves Ticket 06/07's `ai_run_sources_source_ref_xor_chk` 100% intact, separates raw validated output, canonical drift baseline, and citation provenance map into independently versioned records, keeps `uncertainties_or_gaps` single-sourced in `raw_plan_output`, and projects read-only epoch-scoped Layer A provenance strictly alongside (never inside) Layer B `validation_report_json`.

---

### 2.1 Verified Ticket 06/07 Schema Compatibility (`0011` & `0012`)

Direct inspection of `database/migrations/0011_ai_run_infrastructure.sql:45-73, 193-235`, `database/migrations/0012_grounded_retrieval_index.sql:660-708`, and `packages/contracts/src/ai-runs.ts:176-203` confirmed:

- **`ai_run_outputs` (`0011:222-235`):** Defines `output_key text NOT NULL CHECK (length(trim(output_key)) > 0)`, `output_type text NOT NULL CHECK (length(trim(output_type)) > 0)`, `schema_version text NOT NULL CHECK (length(trim(schema_version)) > 0)`, `payload_json jsonb NOT NULL`, and `CONSTRAINT ai_run_outputs_epoch_key_uidx UNIQUE (run_id, retry_epoch, output_key)`. All three proposed keys, types, and `'1.0'` schema versions are accepted cleanly by the existing table with **zero DDL changes**.
- **`ai_run_sources` (`0011:193-216`, `0012:660-708`):** Enforces `ai_run_sources_source_ref_xor_chk` (`document_version_id` XOR `amendment_id`), `ai_run_sources_chunk_provenance_chk`, `ai_run_sources_verification_scope_check` (`'identity_and_scope_only' | 'retrieved_chunk_membership'`), and dedupe unique indexes (`ai_run_sources_dedupe_uidx`, `ai_run_sources_amendment_dedupe_uidx`). Keeping `ai_run_sources` strictly for Stage 3-verified `retrieved_chunk` citations requires **zero DDL changes** and zero regression to Ticket 06 `source_grounding_check` v1.0 or Ticket 07 retrieval provenance.
- **`ai_runs` execution metadata (`0011:45-73`, `ai-runs.ts:176-203`):** Every execution field projected in `aiRunProvenance` (`id`, `retry_epoch`, `workflow`, `status`, `provider`, `model`, `runtime_version`, `is_mock`, `prompt_version`, `schema_version`, `started_at`, `completed_at`, `warnings_json`) already exists on `ai_runs`.

---

### 2.2 Three Dedicated Epoch-Scoped `ai_run_outputs` Records

Reusing `UNIQUE (run_id, retry_epoch, output_key)`, every successfully persisted `pedagogical_plan_generation` `(run_id, retry_epoch)` stores **exactly three** independently versioned immutable rows in `ai_run_outputs`:

| `output_key` | `output_type` | `schema_version` | Authoritative Payload & Contract |
|---|---|---|---|
| `raw_plan_output` | `pedagogical_plan_output` | `'1.0'` | Exact Stage 2 Pydantic-validated `PedagogicalPlanOutput v1.0` returned by Python (preserving model `proposed_classification`, original `source_references`, and `uncertainties_or_gaps`). **Not** the raw HTTP response, provider stream, or unvalidated JSON fragment. Never rewritten during canonical assembly. |
| `canonical_plan_baseline` | `pedagogical_plan_content` | `'1.0'` | Exact initial Node-assembled canonical `PedagogicalPlanContent v1.0` persisted by Stage 5 (including deterministic Node assembly & initial objective classification). Authoritative immutable baseline for `detectPostEditCitationDrift(...)` — never reconstructed from current editable `content_json` and never mutated by `PATCH`, `revalidate`, `approve`, or regeneration. |
| `citation_provenance_map` | `pedagogical_plan_citation_map` | `'1.0'` | Compact server-verified citation-to-source, citation-to-baseline, citation-to-objective, and citation-to-section provenance ledger (§2.3). |

---

### 2.3 `pedagogical_plan_citation_map v1.0` Contract

1. **Citation coverage (`citationCoverage: 'cited' | 'none'`):**
   - `'cited'` whenever `verifiedChunkCitations.length > 0` **OR** `verifiedBaselineCitations.length > 0`.
   - `'none'` **only** when both arrays are empty.
   - Never derived solely from `ai_run_sources.length`: a plan with verified `structured_baseline` citations and zero retrieved-chunk citations has `citationCoverage = 'cited'` while legitimately having zero `ai_run_sources` rows.
2. **Retrieval bucket statuses (`retrievalBucketStatuses`):**
   - Captures all four ADR-03 buckets (`pdm`, `guide_pedagogique`, `guide_evaluation`, `instructor_enrichment`) using ADR-03 §2.1's exact status vocabulary (`'sufficient' | 'source_not_found' | 'document_not_provided' | 'no_scoped_enrichment' | 'excluded_by_request'`) plus any applicable ADR-03 warning codes — never inventing replacement enums and never conflating missing official documents, empty retrieval, unindexed manifests, or uncited retrieved chunks.
3. **Verified retrieved-chunk citations (`verifiedChunkCitations[]`):**
   - Each entry binds the accepted model citation to its persisted `ai_run_sources` row for the exact same `(run_id, retry_epoch)`:
     `citationId`, `aiRunSourceId` (exact persisted `ai_run_sources.id`), `chunkId`, `origin`, `documentCategory`, `documentVersionId` (nullable per XOR), `amendmentId` (nullable per XOR), `location`, `pageNumber`, `section`, `chunkContentSha256`, `claimType`, `targetSection`, `linkedObjectiveIds[]`, `claim`.
   - All provenance fields (`aiRunSourceId`, `documentVersionId`, `amendmentId`, `origin`, `documentCategory`, `chunkContentSha256`, `location`) are strictly server-resolved from Checkpoint #1 and Stage 3/Stage 5 persistence — never trusted from the LLM.
   - **Duplicate citation mapping & implementation prerequisite (C2 Conflict 1 Accepted, 2026-12-04):** Multiple model citations sharing the same `(chunkId, locationKey, claimHash)` dedupe key legitimately resolve to **one** deduplicated `ai_run_sources` row (`aiRunSourceId`), while every original `citationId` remains represented in `verifiedChunkCitations[]`. *Verified code gap (`services/api/src/domain/citation-verifier.ts:304-330, 486-490`):* existing `verifyRetrievedChunkCitations` omits `citationId` and drops duplicates without returning a `citationId → dedupeKey` map; Ticket 08's Stage 3 citation verifier must preserve this mapping during implementation.
4. **Verified structured-baseline citations (`verifiedBaselineCitations[]`):**
   - Each entry records server-resolved structured baseline authority per ADR-06 Decisions 2 & 4:
     `citationId`, `baselineRef`, `baselineKind` (`'module' | 'sequence' | 'seance' | 'objective' | 'competency' | 'criterion'`), `origin` (`'official' | 'instructor_defined'`), `curriculumVersionId`, resolved entity ID, relevant `curriculum_source_links` provenance metadata, `claimType`, `targetSection`, `linkedObjectiveIds[]`, `claim`.
   - Never fabricates `document_version_id`, `chunk_id`, or `ai_run_sources` rows; never coerces `instructor_defined` origin to `official`; membership and role alignment do not claim machine-verified semantic entailment.
5. **Initially downgraded objectives (`initialDowngradedObjectiveIds[]`):**
   - Exact list of `objective_id`s initially downgraded by Stage 4, preserved immutably to drive ADR-06 §5.4A's phantom-free current-revision downgrade checks after Formateur edits, deletions, or replacements.
6. **Zero duplication of `uncertainties_or_gaps`:**
   - `citation_provenance_map` does **not** duplicate `uncertainties_or_gaps`. Model-reported observations live solely in `raw_plan_output` and are projected directly from `raw_plan_output` into `aiRunProvenance`.

---

### 2.4 Strict `ai_run_sources` Non-Regression & Atomic Stage 5 Persistence

1. **`ai_run_sources` non-regression:**
   - Schema, `ai_run_sources_source_ref_xor_chk`, and Ticket 06/07 contracts remain **100% unchanged** (no plan-only columns added).
   - Stage 5 inserts rows into `ai_run_sources` **exclusively** for Stage 3-verified `retrieved_chunk` citations (`verification_scope = 'retrieved_chunk_membership'`) with Checkpoint #1 authoritative provenance.
   - **Zero `ai_run_sources` rows persisted** when `source_references = []`, when only `structured_baseline` citations were emitted (`citationCoverage = 'cited'`, `ai_run_sources.length = 0`), on Stage 3 citation rejections, on Tier 1 integrity failures, or on any uncommitted Stage 5 transaction.
   - **Mixed citations:** Verified `retrieved_chunk` rows persist to `ai_run_sources` and `verifiedChunkCitations[]`; verified `structured_baseline` refs persist solely to `verifiedBaselineCitations[]`.
2. **Atomic Stage 5 persistence (including Tier 2-blocked `needs_review` drafts):**
   - Inside one locked Stage 5 transaction (ADR-05 §5), Node commits atomically: (1) new `session_template_versions` row, (2) `raw_plan_output`, (3) `canonical_plan_baseline`, (4) `citation_provenance_map`, (5) all applicable verified `retrieved_chunk` `ai_run_sources` rows (resolving exact `aiRunSourceId`s), (6) `ai_runs` terminal `succeeded` / `needs_review` state, and (7) `ai_run_lifecycle` + `plan_version_created` audit events (ADR-09 Decision 1).
   - **Valid Tier 2-blocked drafts (`needs_review`):** When Stages 2 & 3 succeed and Stage 4 emits fixable Tier 2 blockers (`canApprove = false`), Stage 5 still persists the draft and **all three** Layer A output records atomically (`ai_runs.status = 'needs_review'`); `canApprove = false` never suppresses Layer A persistence.
   - **Idempotency & retry epochs:** `UNIQUE (run_id, retry_epoch, output_key)` guarantees at most one row per key per epoch; manual retries increment `retry_epoch` and never overwrite prior epoch outputs; failed Stage 3 / Tier 1 epochs persist zero `session_template_versions`, zero `ai_run_outputs`, and zero `ai_run_sources`.

---

### 2.5 Read-Only `aiRunProvenance` Sibling DTO, Corrupted-Provenance Fail-Closed & MVCC Lock Boundary

1. **Strict sibling projection (`AiRunProvenanceSummary | null`):**
   - Returned alongside (never embedded inside) Layer B `validationReport` (`validation_report_json`) on `session_template_versions` reads.
   - **Manual versions (`creation_mode = 'manual'`, including blank plans and manual clones):** Strictly `aiRunProvenance = null`. Ancestor AI provenance remains accessible exclusively on the ancestor AI-assisted version (ADR-08 Decision 2).
   - **AI-assisted versions (`creation_mode = 'ai_assisted'`):** Scoped strictly to exact **`(version.ai_run_id, version.ai_run_retry_epoch)`** (never `ai_run_id` alone — zero cross-epoch bleed), projecting:
     - *Execution metadata:* `runId`, `retryEpoch`, `workflow`, `status`, `provider` (nullable), `model` (nullable), `runtimeVersion` (nullable), `isMock`, `promptVersion` (nullable), `schemaVersion` (nullable), `startedAt` (nullable), `completedAt` (nullable)
     - *Grounding summary:* `citationCoverage`, `retrievalBucketStatuses`, `verifiedChunkCitations`, `verifiedBaselineCitations` (from `citation_provenance_map`)
     - *Immutable Layer A warnings:* `historicalWarnings` directly from `ai_runs.warnings_json` (`NO_MODEL_CITATIONS_PROVIDED`, `STRUCTURED_OUTPUT_REPAIRED`, historical `OBJECTIVE_CLASSIFICATION_DOWNGRADED`, `PDM_RETRIEVAL_NOT_FOUND`, `ENRICHMENT_NOT_INDEXED_YET` — never mutated on `PATCH`/`revalidate`/`approve` and never forcing Layer B acknowledgement of `NO_MODEL_CITATIONS_PROVIDED`)
     - *Model observations:* `uncertaintiesOrGaps` projected from `raw_plan_output` (explicitly marked as unverified model observations)
   - **Immutable-layer disclaimer:** `aiRunProvenance` describes the **original unedited AI generation only** — never merged into Layer B, never mutated by subsequent edits/lifecycle transitions, and never claiming semantic entailment of Formateur-edited text.
2. **Missing, corrupted, or incomplete AI provenance — fail closed (never masquerade as `null`):**
   - `aiRunProvenance = null` means **only** `creation_mode = 'manual'`.
   - For an `ai_assisted` version, missing `ai_run_id` / `ai_run_retry_epoch`, missing any of the three required `ai_run_outputs` rows for that exact `(ai_run_id, ai_run_retry_epoch)`, mismatched `output_type`/`schema_version`, or corrupted payload must **fail closed** (`PLAN_INTEGRITY_FAILED` on `PATCH` drift detection & approval Gate 4; explicit data-integrity error on read projection) — never returning `aiRunProvenance = null`, never fabricating provenance from `ai_run_sources` alone, and never guessing a baseline from editable `content_json`.
3. **Ordinary MVCC reads & selective drift reads (preserving ADR-05 §5 lock hierarchy):**
   - Version reads and drift lookups execute ordinary PostgreSQL MVCC `SELECT` queries (acquiring standard table-level `AccessShareLock` only, with **zero explicit row locks** on `ai_runs`, `background_jobs`, `ai_run_outputs`, or `ai_run_sources`, and zero writes/repairs during projection).
   - `PATCH` and approval Gate 4 `detectPostEditCitationDrift(...)` load **only** `canonical_plan_baseline` + `citation_provenance_map` (skipping `raw_plan_output` unless full AI generation inspection is requested), validating expected `output_type`/`schema_version` and failing closed if missing/corrupted. Zero new lock-order edges are introduced.

---

### 2.6 Rejected Alternatives & Ownership Boundaries

- **Option 2 — Single monolithic `plan_bundle` output (Rejected):** Couples three independently evolving schemas under one version, forces `PATCH` and approval Gate 4 to deserialize unrelated `raw_plan_output`, and complicates selective reads and schema evolution.
- **Option 3 — Extend `ai_run_sources` for structured baseline citations (Rejected):** Weakens Ticket 07's `ai_run_sources_source_ref_xor_chk`, pollutes a shared cross-workflow table with plan-specific columns, conflates retrieved chunks with structured DB baseline entities, and adds unnecessary migration risk to Tickets 06/07.
- **Cross-ADR consistency audit:** Reconciled all 14 invariants across ADR-03 through ADR-09 Decision 1, `spec4.md` §6.5, and migrations `0011`–`0012` — **zero contradictions found**.
- **Deferred ownership:**
  - **ADR-09 Decision 3:** Database immutability trigger hardening for `ai_run_outputs` & `ai_run_sources`, runtime privilege separation, privacy/secret-redaction & retention boundaries — **Accepted** *(below)*
  - **ADR-10 *(Pending)*:** TypeScript DTO placement in `packages/contracts`, UI rendering of `aiRunProvenance` vs. `validationReport`, read-projection API wiring, and offline projection/drift tests.

---

## Decision 3 — Database Immutability Hardening for `ai_run_outputs` & `ai_run_sources`, Privacy, Secret Redaction & Retention Boundaries

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Full Append-Only PostgreSQL Immutability (`BEFORE UPDATE OR DELETE` on `ai_run_outputs` and `ai_run_sources`) + Unchanged Retention Policy (Zero Hardcoded TTLs) + Explicit Multi-Channel Privacy, Secret-Redaction, and Runtime Database Privilege Boundaries.**

**Rationale:** Closes ADR-02 §4 and ADR-06 §5.3's verified PostgreSQL immutability gap consistently with `audit_events_append_only` (`0001`) and Ticket 05 append-only triggers (`0009`), prevents accidental mutation or deletion of Layer A drift baselines (`canonical_plan_baseline`, `citation_provenance_map`, `raw_plan_output`) and verified citations (`ai_run_sources`), separates Runtime Role privileges from table ownership and `TRUNCATE` authority, preserves `spec4.md` §13.4's prohibition against unconfirmed hardcoded retention periods, and establishes verifiable privacy, secret-detection, and structured Pino logging boundaries.

---

### 3.1 PostgreSQL Append-Only Immutability Triggers (Migration `0013`)

Add two narrow append-only triggers across **all** workflows sharing these tables (never filtered to Ticket 08 output keys only), with **zero** column or FK changes to `ai_run_outputs` or `ai_run_sources`:

1. **`ai_run_outputs_immutable` (`BEFORE UPDATE OR DELETE` on `ai_run_outputs`):**
   - Rejects every `UPDATE` and every `DELETE` with a deterministic database exception (no silent ignore, no timestamp update, no ordinary application GUC bypass).
   - Protects `raw_plan_output`, `canonical_plan_baseline`, `citation_provenance_map`, and all existing Ticket 06/07 workflow outputs (`source_grounding_check`, `index_rebuild_summary`).
2. **`ai_run_sources_immutable` (`BEFORE UPDATE OR DELETE` on `ai_run_sources`):**
   - Rejects every `UPDATE` and every `DELETE` with a deterministic database exception (no silent mutation of source/chunk identity, hashes, location, claim, or verification scope; no ordinary application bypass).
3. **Existing Ticket 06 triggers untouched:** `ai_run_checkpoints_no_update` (`0011:155`) and `ai_run_events_no_update` (`0011:185`) remain completely unchanged.
4. **C2 Conflict 1 Stage 3/5 Provenance Safeguards (Accepted — Closed, 2026-12-04; zero column/FK changes to `ai_run_sources` or `ai_run_outputs`):**
   - **`enforce_plan_run_source_snapshot_membership` (`BEFORE INSERT` on `ai_run_sources`, `SECURITY INVOKER`):** For `ai_runs.workflow = 'pedagogical_plan_generation'` only (zero impact on Ticket 06/07 workflows), validates every inserted row — both official-document (`document_version_id`) and instructor-enrichment (`amendment_id`) — against the exact `(run_id, retry_epoch)` immutable Checkpoint #1 (`context_snapshot_assembled`) `retrievedChunks` entry (matching `chunk_id`, `origin`, `document_version_id`/`amendment_id`, `document_category`, `chunk_content_sha256`, `location`, and `scopedAmendmentIds` for enrichment), raising `IP504` on any mismatch.
   - **`verify_plan_stage5_provenance_completeness` (`AFTER INSERT` on `ai_run_outputs`, `DEFERRABLE INITIALLY DEFERRED`, `SECURITY INVOKER`):** Fires at TX 1 `COMMIT` when `NEW.output_key = 'citation_provenance_map'` and parent `ai_runs.workflow = 'pedagogical_plan_generation'`; enforces bidirectional completeness for the exact `(run_id, retry_epoch)` across immutable Checkpoint #2 (`model_output_validated`), `raw_plan_output`, `citation_provenance_map`, and `ai_run_sources` (all 3 ADR-09 Decision 2 outputs present; every `retrieved_chunk` citation in Checkpoint #2/`raw_plan_output` represented in `verifiedChunkCitations[]` and mapped to a persisted, field-matching `ai_run_sources` row for the same `(run_id, retry_epoch)`, allowing duplicate `citationId`s to share one deduped `aiRunSourceId`; every persisted `ai_run_sources` row referenced by at least one `verifiedChunkCitations[*].aiRunSourceId`; `structured_baseline` citations represented strictly in `verifiedBaselineCitations[]` with zero fabricated `ai_run_sources` rows; empty `verifiedChunkCitations` requiring 0 `ai_run_sources` rows), raising `IP504` on any violation.
   - Preserves `ai_run_outputs_immutable` and `ai_run_sources_immutable` (`BEFORE UPDATE OR DELETE`) completely unchanged.

---

### 3.2 `ON DELETE CASCADE` Interaction & Intentional Cascade Protection

Existing FK declarations remain unchanged:
- `ai_run_outputs.run_id REFERENCES ai_runs (id) ON DELETE CASCADE` (`0011:224`)
- `ai_run_sources.run_id REFERENCES ai_runs (id) ON DELETE CASCADE` (`0011:195`)

**Verified runtime effect:**
- Whenever a parent `DELETE FROM ai_runs` (or an indirect `DELETE FROM subjects` cascading into `ai_runs`) cascades into any row in `ai_run_outputs` or `ai_run_sources`, PostgreSQL executes the child table's `BEFORE DELETE` trigger, which rejects the delete and aborts the entire parent deletion transaction.
- This is **intentional historical provenance protection** (identical to Ticket 05's `instructor_amendments`, `amendment_version_compatibilities`, and `curriculum_re_review_flags` triggers in `0009:208, 280, 460, 612`), not an FK defect. No normal runtime bypass is introduced.

---

### 3.3 `TRUNCATE`, Runtime Privilege Separation & Verified Repository Role Gap

Because PostgreSQL `TRUNCATE` is a table-level operation that **does not execute row-level `BEFORE DELETE` triggers**, runtime privilege separation is mandatory:

- **Table ownership & migration role:** Protected tables (`ai_run_outputs`, `ai_run_sources`, `audit_events`, `session_templates`, `session_template_versions`, etc.) must be owned by a dedicated administrative/migration role separate from the normal application/worker connection.
- **Runtime Database Role restrictions:** The application/worker Runtime Role must **not** own the protected tables, must **not** be a PostgreSQL superuser, must **not** hold `TRUNCATE` on `ai_run_outputs` or `ai_run_sources`, must **not** hold `ALTER TABLE`/trigger-disabling or schema-ownership privileges, and must hold only the minimum `SELECT`/`INSERT` (and required non-protected `UPDATE`) privileges needed by runtime services.
- **Honest trust-boundary limitation:** Triggers and runtime privilege controls protect against accidental or buggy ordinary application/worker writes — they are **not** an absolute security boundary against a PostgreSQL superuser, table owner, or privileged database administrator who can alter ownership, disable triggers, or execute privileged maintenance.
- **Verified repository deployment gap (concrete implementation prerequisite):** Inspection of `docker-compose.yml:11-15, 112, 153`, `services/api/src/db/client.ts:12-18`, and `services/api/test/global-setup.ts:14-32` confirmed that the current stack connects both migrations and API/worker runtime pools using the same single `DATABASE_URL` / `POSTGRES_USER` owner role. Merely omitting `GRANT TRUNCATE` is **insufficient** while the runtime connects as the table owner/superuser; splitting migration/owner credentials from a least-privilege non-owner Runtime Role is recorded as a concrete deployment & implementation prerequisite before claiming runtime `TRUNCATE`/trigger-tampering protection.

---

### 3.4 Verified Ticket 06/07 Test Teardown & Required Regression Checks

Direct inspection of `services/api/test/global-setup.ts:1-41`, `services/api/test/fixtures.ts:1-62`, `services/api/test/ai-run-infrastructure.test.ts:437-452`, and `services/api/test/grounded-retrieval-e2e.test.ts` confirmed:
- Integration tests launch an ephemeral `pgvector/pgvector:0.8.0-pg17` Docker container (`ipa-test-pg`), run isolated per-test fixtures, reset only `ai_runtime_settings.ai_enabled = true` in `beforeEach`, and tear down via `docker rm -f ipa-test-pg` — **zero** `DELETE FROM ai_runs`, `DELETE FROM subjects`, or `TRUNCATE` calls exist in Ticket 06/07 teardown.

**Mandatory Ticket 06/07 acceptance checks (to be executed in ADR-10 once Migration `0013` is built — never claimed executed here):**
1. Existing `ai_run_outputs` and `ai_run_sources` inserts and `ON CONFLICT DO NOTHING` remain compatible (zero `ON CONFLICT DO UPDATE` paths).
2. `UPDATE` and `DELETE` on both `ai_run_outputs` and `ai_run_sources` are rejected deterministically.
3. `DELETE FROM ai_runs` and `DELETE FROM subjects` cascading into protected outputs/sources fail and roll back cleanly.
4. Existing `ai_run_checkpoints_no_update`, `ai_run_events_no_update`, and Ticket 06/07 workflows remain unchanged.
5. Test suites never grant `TRUNCATE` to the application Runtime Role; any privileged administrative test cleanup stays isolated from the Runtime Role.

---

### 3.5 Retention Policy — Zero Hardcoded TTLs (`spec4.md` §13.4, `AGENTS.md`)

- **Zero hardcoded retention periods in Ticket 08:** No 1-year or 5-year deletion deadlines, no automatic TTL purges, no scheduled deletion cron jobs, and no ordinary runtime delete endpoints for `ai_run_outputs`, `ai_run_sources`, `audit_events`, `session_templates`, or `session_template_versions`.
- **Future governed retention/erasure (Phase 0 / Ticket 19):** Only after institutional retention policy is formally confirmed will a dedicated, separately authorized, audited privileged administrative workflow execute lawful retention/erasure, emitting canonical `data_deleted` (`context/01-project-overview.md:423`) without retaining deleted personal content unnecessarily (`spec4.md` §13.4). Decision 3 intentionally does **not** invent a GUC bypass, trigger-disable flag, or runtime delete endpoint.

---

### 3.6 Multi-Channel Secret Redaction, Input/Output Secret Handling & Learner Personal-Data Boundary

1. **Prohibited credentials & secrets across every channel (`ai_runs.input_refs_json`, `warnings_json`, `rejected_citations_json`, `ai_run_outputs`, `ai_run_sources`, `audit_events.metadata`, error records, Pino logs):**
   `ipa_session` cookies, `SESSION_SECRET`, passwords, credential-bearing `DATABASE_URL`/connection strings, provider API keys, `Authorization` headers, Bearer/OAuth tokens, private keys, provider secrets, raw HTTP provider request/response dumps, and raw LLM prompts.
2. **Input & output secret-detection boundaries (with explicit honesty on detection limits):**
   - *Formateur free-text inputs (`PlanGenerationInputs v1.0`: `targetLearnerLevel`, `localConstraints`, `planningNotes`):* Apply bounded pre-persistence/pre-provider high-confidence credential/secret detection (rejecting high-confidence secret patterns without echoing the detected secret in error details, `audit_events`, or logs, and without silently rewriting educational meaning). Regex/pattern detection cannot catch every possible secret; operational secret management must remain strictly outside free-text inputs.
   - *Model-generated output (`PedagogicalPlanOutput v1.0`):* Inspect validated model output for high-confidence secrets/credentials **before** Stage 5 persistence. If detected, **reject the output fail-closed** (persisting zero `session_template_versions`, zero `ai_run_outputs`, zero `ai_run_sources`, and zero echoed secret text) rather than silently mutating `raw_plan_output` and falsely claiming verbatim model-output fidelity. *(If a dedicated error code beyond existing `PLAN_INTEGRITY_FAILED` is introduced, document it cleanly during implementation without breaking ADR-05's non-auto-retryable failure classification.)*
   - *Retrieved source content:* Preserved strictly within immutable Checkpoint #1 and verified `ai_run_sources`; never dumped into logs or unrelated metadata; always treated as untrusted data.
3. **Strict Learner personal-data minimization:** Ticket 08 is Formateur-only (ADR-07 §2.10). Never persist unnecessary learner personal data (full names, national IDs, personal contacts, health/disability data, individual performance records, private discussions) in plan inputs, AI run metadata, `ai_run_outputs`, `ai_run_sources`, `audit_events`, or Pino logs; use cohort-level/generalized pedagogical framing only.

---

### 3.7 Structured Pino Logging Allowlist, Safe Error Serialization & Verified Pino Gap

- **Structured logging allowlist:** `request_id`, `run_id`, `retry_epoch`, `session_template_id`, `version_id`, `workflow`, `status`, `error_code`, `duration_ms` / `duration`, bounded provider/model identifiers, and safe stage/checkpoint keys.
- **Strictly prohibited in Pino logs:** Full `content_json`, `raw_plan_output`, `canonical_plan_baseline`, `citation_provenance_map`, raw prompts, provider request/response bodies, `Authorization` headers, cookies, API keys, credential-bearing DB URLs, full HTTP request bodies, unnecessary learner personal data, unbounded retrieved text, and secret-bearing raw exception messages/causes.
- **Safe error serialization:** Map internal/provider exceptions to stable error codes and bounded safe messages; strip headers/credentials; never recursively serialize arbitrary provider/network `Error.cause` objects or raw payloads into Pino logs or HTTP error envelopes.
- **Verified repository Pino gap (concrete implementation prerequisite):** Inspection of `services/api/src/index.ts:9-15`, `services/api/src/worker.ts:15-21`, and `services/api/src/http/errors.ts:74-78` confirmed Pino currently redacts only `["password", "passwordHash", "req.headers.cookie", "req.headers.authorization"]` with **no custom safe `serializers.err`** while `errors.ts:74` logs `{ err, ...err.logContext }` directly. Hardening Pino with a shared safe `err` serializer and expanded redaction paths (`*.token`, `*.apiKey`, `*.secret`, `*.authorization`, `*.cookie`, `err.cause` scrubbing) is recorded as a required Ticket 08 implementation task (with automated assertions owned by **ADR-10**).

---

### 3.8 Migration `0013` Blueprint Synchronization & Rejected Alternatives

- **Migration `0013` synchronization:** Synchronized with ADR-07 Decision 4 §4.12 to include `ai_run_outputs_immutable` and `ai_run_sources_immutable` (`BEFORE UPDATE OR DELETE`, zero column/FK alterations on `ai_run_outputs`/`ai_run_sources`, unchanged `ON DELETE CASCADE`, no runtime `TRUNCATE`, no hardcoded retention TTL). Actual SQL migration remains unauthored until ADR-10 resolves `session_templates.code` uniqueness and implementation begins.
- **Rejected alternatives:**
  - *Option 2 (`BEFORE UPDATE` only on `ai_run_outputs` & `ai_run_sources`):* Rejected because leaving `DELETE` unguarded lets a single accidental delete wipe `canonical_plan_baseline`, `citation_provenance_map`, or verified `ai_run_sources` for an active `ai_assisted` plan version, breaking drift detection and provenance integrity.
  - *Option 3 (Application-layer `ON CONFLICT DO NOTHING` only):* Rejected because it provides zero PostgreSQL defense-in-depth against accidental `UPDATE`/`DELETE`, falling short of `audit_events` (`0001`) and Ticket 05 (`0009`) immutability standards.

---

### 3.9 Cross-ADR Consistency Audit & Deferred Boundaries

- **Cross-ADR audit (ADR-01 through ADR-09):** Verified all 20 invariants across ADR-01 through ADR-09 Decisions 1–3, `spec4.md` (§6.5, §13.4, §14.2), `AGENTS.md`, `03-code-standards.md` (§13, §15), `0001`/`0009`/`0011`/`0012`, `docker-compose.yml`, `index.ts`, `worker.ts`, `errors.ts`, and `services/api/test/` — **zero architectural contradictions remain**, with both concrete repository gaps (Runtime vs. Migration/Owner DB role separation and Pino safe `err` serializer hardening) documented explicitly as implementation prerequisites.
- **Deferred boundaries:**
  - **Phase 0 / Ticket 19:** Institutional retention & erasure policy confirmation and governed administrative erasure design.
  - **ADR-10 *(Pending — Not Started)*:** REST API/UI contracts, Pino redaction & error-serialization tests, DB trigger & Runtime Role privilege tests, Ticket 06/07 regression suite, and `session_templates.code` uniqueness scope resolution.

---

## ADR-09 Decision Summary *(Closed — All 3 Decisions Accepted)*

- **Decision 1:** Canonical Ticket 08 `audit_events` action vocabulary, metadata envelopes & reconstructable draft-edit diff contract — **Accepted** *(Option 1: 10 new plan action strings + reused `ai_run_lifecycle`/`re_review_flag_resolved`, atomic tx emission, `{ ok: false }` committed `plan_approval_rejected`, reconstructable canonical `{ field, before, after }` diffs bounded at `256 KiB`/`16 KiB` with zero silent truncation)*
- **Decision 2:** Layer A AI provenance persistence (`ai_run_outputs` output-key layout, `ai_run_sources` mapping & read-only `aiRunProvenance` sibling projection) — **Accepted** *(Option 1: 3 epoch-scoped `ai_run_outputs` rows — `raw_plan_output`, `canonical_plan_baseline`, `citation_provenance_map` — unmodified `ai_run_sources` for verified `retrieved_chunk` only, single-sourced `uncertainties_or_gaps`, epoch-scoped MVCC read-only `aiRunProvenance` sibling DTO failing closed on corrupted AI provenance)*
- **Decision 3:** Database immutability hardening for `ai_run_outputs` & `ai_run_sources`, privacy, secret redaction & retention boundaries — **Accepted** *(Option 1: `BEFORE UPDATE OR DELETE` triggers `ai_run_outputs_immutable` & `ai_run_sources_immutable` in Migration `0013`, Runtime vs. Migration/Owner DB role & `TRUNCATE` separation prerequisite, zero hardcoded TTLs awaiting Phase 0/Ticket 19 institutional policy, multi-channel secret/learner-PII boundaries & Pino safe error-serializer prerequisite)*

---

# ADR-10 — API, UI & Test Strategy

- **Status:** **Accepted (Closed)** *(Decisions 1–3 Accepted & Cross-Audited — 2026-11-27; Decisions 4–12 Accepted & Closed — 2026-12-02)*
- **Last Updated:** 2026-12-02
- **Scope:** Canonical Ticket 08 Formateur REST API surface, `packages/contracts` layout, middleware ordering & `session_templates.code` uniqueness resolution (Decision 1); Formateur UI architecture, AI-Draft Visual Grammar & comparison UX (Decision 2); deterministic offline CI test pyramid, supplementary local Ollama evaluation & Ticket 08 Definition of Done (Decision 3); curriculum hierarchy & template-scoped planning baseline read APIs resolving Readiness Audit condition C1 (Decision 4); dedicated migration container & owner-vs-runtime credential boundary for Readiness Audit condition C2 — Decision 1 (Decision 5); separate `ipa_api` / `ipa_worker` non-owner Runtime Role topology for Readiness Audit condition C2 — Decision 2 (Decision 6); declarative role definition + idempotent credential provisioning for Readiness Audit condition C2 — Decision 3 (Decision 7); PostgreSQL runtime privilege model for Readiness Audit condition C2 — Decision 4 (Decision 8: Parts 1 & 2 Closed); PostgreSQL 17 four-connection test-harness wiring for Readiness Audit condition C2 — Decision 5 (Decision 9); backup/restore reconciliation & role-specific environment/local-dev contract for Readiness Audit condition C2 — Decision 6 (Decision 10: Parts 1 & 2 Closed); hybrid GitHub Actions + local offline CI platform & execution model for Readiness Audit condition C3 — Decision 1 (Decision 11); and four-job sequential fail-fast CI workflow topology, shared `ci:layer1`–`ci:layer4` targets & SHA/lockfile pinning for Readiness Audit condition C3 — Decision 2 (Decision 12).
- **Unchanged Upstream Guarantees:** Preserves ADR-01 through ADR-09 without modification (curriculum-version pinning, 5-state lifecycle & optimistic concurrency, role-partitioned retrieval, canonical `PedagogicalPlanContent v1.0` & `PlanGenerationInputs v1.0`, async `POST /workflows/plan` orchestration & ADR-05 §5 lock hierarchy, 3-tier Layer B validation, Layer A provenance & append-only audit contracts, strict Formateur-only isolation, and zero Learner-facing routes/DTOs/retrieval exposure).

---

## Decision 1 — REST API Surface, `packages/contracts` Layout, Middleware Ordering & `session_templates.code` Uniqueness Resolution

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Dedicated Formateur-Only `/api/session-templates` Router + Dedicated `packages/contracts/src/pedagogical-plan.ts` Module + Corrected Router-Scoped Middleware Ordering + Curriculum-Version-Wide Restricted-ASCII `session_templates.code` Uniqueness.**

**Rationale:** Resolves Migration `0013`'s last open schema dependency (`session_templates.code` uniqueness) with unambiguous curriculum-version-wide ASCII normalization, keeps every lifecycle transition an explicit command matching Ticket 04/05 REST conventions (`curriculum-routes.ts`), keeps Ticket 06's `POST /api/ai/runs` (`source_grounding_check`) untouched while reusing `/api/ai/runs/*` read/retry and `/api/curriculum/re-review-flags/:flagId/resolve`, fixes `app.ts:41`'s auth-before-body-parse gap cleanly across all routers, and keeps all Ticket 08 contracts strictly typed and modular.

**Rejected alternatives:**
- *Option 2 (Sequence-scoped `UNIQUE (sequence_id, code)` + multiplexing plan generation through `POST /api/ai/runs`):* Rejected because duplicate codes across sequences in one curriculum version create ambiguity in planner tables, audit logs, re-review flags, and future deliveries/exports, and multiplexing widens Ticket 06's strict `createAiRunRequestSchema` while tangling diagnostic vs. template-scoped anti-enumeration checks.
- *Option 3 (Generic `PATCH .../versions/:versionId` handling content edits plus all lifecycle transitions via a `status` field):* Rejected because conflating draft edits, `submit-review`, GUC-fenced `revalidate`, warning-acknowledged `approve`, mandatory-reason `reject`, and `archive` behind one `PATCH` increases state-machine bug risk and diverges from Ticket 04/05 explicit action endpoints.

---

### 1.1 `session_templates.code` Uniqueness & Canonical ASCII Grammar (Unblocking Migration `0013`)

1. **Uniqueness scope:** Unique across the **entire `curriculum_version_id`** (not merely within a single `sequence_id`):
   - Database enforcement (Migration `0013` Phase 2): unique expression index `session_templates_version_code_uidx` implementing logical **`UNIQUE (curriculum_version_id, upper(trim(code)))`** (specifically `CREATE UNIQUE INDEX session_templates_version_code_uidx ON session_templates (curriculum_version_id, upper(code))` paired with the strict ASCII `CHECK` below).
   - Two sequences under the same `curriculum_version_id` cannot share normalized codes; templates in **different** curriculum versions may reuse the same code.
   - Duplicate normalized code within the same `curriculum_version_id` returns **`409 CONFLICT`** (`"Ce code de séance est déjà utilisé dans cette version du curriculum."`).
2. **Canonical storage & JS/PostgreSQL-compatible ASCII grammar:**
   - To eliminate JavaScript Unicode whitespace (`\s`) vs. PostgreSQL ASCII `btrim`/`trim` divergence, `code` uses a **restricted ASCII identifier grammar**:
     - Trim leading/trailing ASCII space (`0x20`) only (rejecting any non-ASCII whitespace, control characters, or internal whitespace).
     - Length strictly **1 to 40 characters** inclusive.
     - Regex: **`^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$`** (ASCII letters, digits, hyphens `-`, underscores `_`, starting with alphanumeric, zero internal whitespace).
   - **Reject, never silently transform:** Invalid codes fail edge validation with `400 VALIDATION_FAILED` rather than being silently slugified or stripped of internal characters.
   - **Parity DB constraint:** Migration `0013` enforces `CHECK (length(code) BETWEEN 1 AND 40 AND code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$')` alongside `session_templates_version_code_uidx` so API validation and PostgreSQL uniqueness semantics match 1-to-1.

---

### 1.2 Dedicated `/api/session-templates` Router & Target Middleware Ordering

Mount a dedicated Formateur-only Express router at **`/api/session-templates`** (`services/api/src/routes/session-template-routes.ts`).

**Target middleware order for protected Ticket 08 routes (aligned with `03-code-standards.md` §5 and ADR-07 §2.2):**
`requestContext` → request logging → `requireAuth(deps.env)` → `requireRole("formateur")` → `express.json({ limit: "100kb" })` → Zod `validate(...)` → centralized `subject-access.ts` ownership/tuple checks → locked ADR-05 §5 transaction.

**Verified current route & parser inventory (`services/api/src/app.ts` & existing routers — implementation gap vs. target):**
Direct inspection confirmed `app.ts:41` currently installs global `app.use(express.json({ limit: "100kb" }))` *before* `requestContext(deps.logger)` (`line 42`) and *before* router auth/role checks:
- `/api/auth` (`auth-routes.ts`): public `POST /login` requires JSON body parsing; `GET /me` uses `requireAuth`; `POST /logout` requires no body.
- `/api/subjects` (`subject-routes.ts`): Formateur-only (`requireAuth` + `requireRole("formateur")`); JSON bodies on `POST /`, `PATCH /:subjectId`.
- `/api/curriculum` (`curriculum-routes.ts`): Formateur-only (`requireAuth` + `requireRole("formateur")`); uses route-local `express.raw({ type: () => true, limit: deps.env.MAX_UPLOAD_BYTES })` on binary source upload/replacement (`lines 177, 472`) and JSON bodies on review/correction/amendment/re-review routes.
- `/api/ai` (`ai-routes.ts`): Formateur-only (`requireAuth` + `requireRole("formateur")`); JSON bodies on `PATCH /status`, `POST /runs`, `POST /retrieval/query`, `POST /subjects/:subjectId/reindex`.
- `/api` (`health-routes.ts`): public `GET /health` & `GET /ready` (no body parser).
- *Webhooks:* No webhook routes exist today; moving JSON parsing to router/route scope guarantees any future webhook route preserves raw-body access for signature verification.

**Required implementation refactor (not yet implemented):**
1. Move `app.use(requestContext(deps.logger))` ahead of all body parsers and routers so every `400`/`401`/`403`/`413` envelope carries a real `request_id`.
2. Replace global `app.use(express.json({ limit: "100kb" }))` with router/route-scoped `express.json({ limit: "100kb" })`: keep `POST /api/auth/login` parsed, preserve `express.raw(...)` on `curriculum-routes.ts:177, 472`, preserve public `/api/health` and `/api/ready`, and mount `express.json({ limit: "100kb" })` **strictly after** `requireAuth` + `requireRole("formateur")` on `/api/session-templates` (and compatible protected non-raw routes).

**Authorization & anti-enumeration (preserving ADR-07 Decision 2):**
- Every Ticket 08 endpoint is Formateur-only (`401 UNAUTHENTICATED`, `403 RESOURCE_NOT_ACCESSIBLE` for non-Formateurs).
- Ownership derives solely from PostgreSQL `subjects.created_by === session.sub` via `subject-access.ts` (`assertSubjectAccess`, `assertVersionAccess`, `assertSequenceAccess`, `assertSessionTemplateAccess`, `assertSessionTemplateVersionAccess`).
- List query filters (`subjectId`, `curriculumVersionId`, `sequenceId`) are selection criteria, never authorization grants: filtering by a missing or unowned UUID returns uniform `403 RESOURCE_NOT_ACCESSIBLE`; omitting filters scopes results strictly to `subjects.created_by === session.sub`.
- Malformed UUID syntax fails Zod param/query validation with `400 VALIDATION_FAILED`; valid-UUID missing, unowned, or cross-template/cross-subject IDs return uniform `403 RESOURCE_NOT_ACCESSIBLE`.
- Historical versions remain readable after curriculum supersession (subject to ownership); mutations enforce ADR-02 §2.4 / ADR-07 §3.1 supersession rules.

---

### 1.3 Canonical Ticket 08 REST Endpoint Inventory (`/api/session-templates`)

| Method & Path | Status | Request Contract / Concurrency | Authoritative Behavior & Error Semantics |
|---|---|---|---|
| `POST /api/session-templates` | `201` | `{ sequenceId, sourceSeanceId?, code, title, description?, plannedMinutes, deliveryType }` | Creates template under approved sequence (`assertSequenceAccess`, optional `sourceSeanceId` verified in same sequence); enforces ASCII `code` uniqueness (`409 CONFLICT`) & `curriculum_versions.status = 'approved'` (`409 CURRICULUM_NOT_APPROVED`); emits `session_template_created`. |
| `GET /api/session-templates` | `200` | Query: `subjectId?`, `curriculumVersionId?`, `sequenceId?` | Lists owned templates (`assertSubjectAccess`/`assertVersionAccess`/`assertSequenceAccess` when filtered; otherwise `subjects.created_by = actorId`). |
| `GET /api/session-templates/:sessionId` | `200` | Param: `sessionId` | Returns template metadata, pinned curriculum version + status, current approved version summary (if any), active AI plan run summary (if any), and version summaries. |
| `PATCH /api/session-templates/:sessionId` | `200` | Editable subset only: `{ code?, title?, description?, plannedMinutes?, deliveryType? }` (non-empty) | Rejects immutable pinning fields (`subjectId`, `curriculumVersionId`, `sequenceId`, `sourceSeanceId`) via `.strict()`; enforces `curriculum_versions.status = 'approved'` (`409 CURRICULUM_NOT_APPROVED`) & `code` uniqueness (`409 CONFLICT`); emits `session_template_updated` (no-op emits no event). |
| `POST /api/session-templates/:sessionId/versions` | `201` | Complete canonical `content: PedagogicalPlanContent v1.0` | **Complete manual draft only** (never persists an empty/incomplete shell; empty editor state stays client-side). Sets `creation_mode = 'manual'`, `ai_run_id = NULL`, `parent_version_id = NULL`, `has_formateur_edits = false`; 100% AI Kill Switch & index independent; runs ADR-06 validation synchronously (`Tier 1` → `400 VALIDATION_FAILED`, zero row; `Tier 2` → persists editable blocked draft `canApprove = false`; `Tier 3` → persists warnings); allocates `version_number` per ADR-08 Decision 3; emits `plan_version_created` (`creationOrigin = 'manual_blank'`). |
| `GET /api/session-templates/:sessionId/versions` | `200` | Param: `sessionId` | Lists all versions for template: `id`, `versionNumber`, `status`, `creationMode`, `parentVersionId`, `supersededById`, `isCurrentApproved`, `revisionId`, `hasFormateurEdits`, validation summary (`canApprove`, `blockingCount`, `warningCount`), `aiRunId`, timestamps. |
| `GET /api/session-templates/:sessionId/versions/:versionId` | `200` | Params: `sessionId`, `versionId` | Returns full version detail: canonical `content`, Layer B `validationReport`, sibling read-only `aiRunProvenance` (`null` strictly for `manual`; missing/corrupted AI provenance on `ai_assisted` fails closed with integrity error — never returns `null`), `acknowledgedWarnings` (when approved), lineage & lifecycle metadata. |
| `PATCH /api/session-templates/:sessionId/versions/:versionId` | `200` | `{ expectedRevisionId, content }` (editable canonical plan fields) | Draft-only (`curriculum_versions.status = 'approved'`); verifies `expectedRevisionId` inside locked tx (`409 CONFLICT`); rotates `revisionId`; recomputes Layer B `validationReport` (+ `detectPostEditCitationDrift` for AI-assisted drafts) synchronously; persists atomically with `plan_draft_edited` diff (ADR-09 §1.4; fails closed if `> 256 KiB` without truncation). |
| `POST /api/session-templates/:sessionId/versions/:versionId/clone` | `201` | `{ expectedSourceRevisionId }` | Pure-copy manual clone (`creation_mode = 'manual'`, `ai_run_id = NULL`, `parent_version_id = versionId`, `has_formateur_edits = false`); eligible from any of the 5 source states on same template while pinned curriculum is `approved`; checks `expectedSourceRevisionId` inside locked tx (`409 CONFLICT`); 100% AI Kill Switch & index independent; re-evaluates `official_requirement` & `officially_derived` against pinned baseline (ADR-08 Decision 2); persists fresh Layer B report & emits `plan_version_created` (`creationOrigin = 'manual_clone'`). |
| `POST /api/session-templates/:sessionId/versions/:versionId/submit-review` | `200` | `{ expectedRevisionId }` | `draft → in_review` only; enforces all 10 ADR-07 §3.2 conditions (`canApprove === true`, current `ruleVersion`, semantic fingerprint match — never silently refreshes); freezes `content_json`; emits `plan_submitted_for_review`. |
| `POST /api/session-templates/:sessionId/versions/:versionId/revalidate` | `200` | `{ expectedRevisionId }` | Report-only revalidation on `draft` or `in_review` (`curriculum_versions.status = 'approved'`); preserves `content_json` identically; rotates `revisionId`; sets transaction-local `ipa.plan_version_op = 'revalidate'`; refreshes Layer B report; emits `plan_revalidated`. |
| `POST /api/session-templates/:sessionId/versions/:versionId/approve` | `200` | `{ expectedRevisionId, acknowledgedWarningCodes?, approvalNote? }` | Direct `draft → approved` or `in_review → approved`; executes ADR-06 Gates 1–4 + ADR-07 Decision 1 live warning-code verification (`422` missing/unknown/duplicate, `409` spurious/stale, `409 CURRICULUM_NOT_APPROVED`); old-first/new-second superseding (ADR-07 §4.9); persists immutable `acknowledged_warnings_json`; emits `plan_approved` atomically (or committed `{ ok: false }` `plan_approval_rejected` per ADR-09 §1.6). |
| `POST /api/session-templates/:sessionId/versions/:versionId/reject` | `200` | `{ expectedRevisionId, rejectionReason }` (`1..2000` trimmed) | Retires `draft` or `in_review` → `rejected` without content mutation (permitted after curriculum supersession); emits `plan_rejected`. |
| `POST /api/session-templates/:sessionId/versions/:versionId/archive` | `200` | `{ expectedRevisionId, archiveNote? }` (`<= 2000` trimmed) | Retires `draft` or `in_review` → `archived` without content mutation (permitted after curriculum supersession); emits `plan_archived`. |
| `POST /api/session-templates/:sessionId/generate-plan` | `202` | Header: `Idempotency-Key` (recommended/supported per `03-code-standards.md` §5); Body: `{ planInputs: PlanGenerationInputs v1.0, parentVersionId?, mockScenario? }` | Canonical template-scoped route (no `:versionId` in path because generation creates a **new** version rather than mutating an existing one, and initial generation has no prior version). Enqueues async `pedagogical_plan_generation` via transactional outbox + BullMQ → Python `POST /workflows/plan` (zero inline LLM calls); stores `parentVersionId` as Node-only lineage in `input_refs_json` (never passing prior `content_json` to Python/LLM); enforces Kill Switch, approved curriculum, source-index readiness, single-active-run exclusivity; `mockScenario` gated strictly server-side to non-production MockProvider (`400` otherwise). Returns `CreateAiRunResponse` (`202` + `runId`). |
| `GET /api/session-templates/:sessionId/versions/:versionId/history` | `200` | Params: `sessionId`, `versionId` | Read-only audit timeline strictly for `target_type = 'session_template_version' AND target_id = versionId` (`plan_version_created`, `plan_draft_edited`, `plan_submitted_for_review`, `plan_revalidated`, `plan_approved`, `plan_approval_rejected`, `plan_rejected`, `plan_archived`). AI-run-targeted `ai_run_lifecycle` events remain on `/api/ai/runs/:runId` (linked via `version.aiRunId`, never rewritten into fake version-targeted audit rows). |

---

### 1.4 Reuse of Existing AI-Run & Curriculum Re-Review APIs

1. **Existing AI-run endpoints (`services/api/src/routes/ai-routes.ts` — no parallel AI-run API):**
   - Reuse `GET /api/ai/runs`, `GET /api/ai/runs/:runId`, `GET /api/ai/runs/:runId/events`, and `POST /api/ai/runs/:runId/retry`.
   - Additive support for `workflow = 'pedagogical_plan_generation'`, optional `sessionTemplateId` filter on `GET /api/ai/runs`, nullable `sessionTemplateId` in `AiRunSummary`/`AiRunDetail`, and plan-run retry preflight on `POST /api/ai/runs/:runId/retry` following ADR-05 §5 & ADR-07 §4.11 (`ai_runs FOR UPDATE` → `subjects FOR SHARE` → `curriculum_versions FOR SHARE` → `session_templates FOR UPDATE`, verifying approved curriculum, index readiness, single-active-run exclusivity, and preserving durable `input_refs_json.parentVersionId`).
2. **Existing curriculum re-review flag resolution (`POST /api/curriculum/re-review-flags/:flagId/resolve`, verified at `curriculum-routes.ts:581`):**
   - Dispatch strictly by `flag.targetType` inside the locked transaction:
     - `module | sequence | seance` → `resolutionTrigger = 'structural_acknowledged'` (unchanged Ticket 05 behavior).
     - `session_template` → `resolutionTrigger = 'template_re_review_acknowledged'` with mandatory trimmed `resolutionNote` (`1..2000`), preserving `session_template_id` same-subject integrity (ADR-07 §4.10) and emitting `re_review_flag_resolved` (ADR-09 §1.2).
     - `amendment` → preserves existing Ticket 05 behavior (refuses manual structural/template resolution; amendment flags continue resolving exclusively via Ticket 05 compatibility confirmation or superseding approved amendment workflows, keeping `re_review_flags_amendment_same_subject_fk` 100% untouched).

---

### 1.5 Shared Contracts Package Layout (`packages/contracts/src/`)

- **New dedicated module:** `packages/contracts/src/pedagogical-plan.ts` (re-exported via `packages/contracts/src/index.ts`) containing strict `.strict()` Zod schemas and aligned TypeScript DTOs (`camelCase` API edge, French validation copy):
  - `PedagogicalPlanContent v1.0` (canonical plan body + strict objective/method/activity/resource/assessment schemas)
  - `PlanGenerationInputs v1.0` (`targetLearnerLevel`, `localConstraints`, `planningNotes`, `includeEnrichment`)
  - `PedagogicalPlanValidationReport v1.0` (Layer B findings, `ruleVersion`, `canApprove`, counts, `postEditDrift`, `evaluationReviewReasons`)
  - `AiRunProvenanceSummary` (read-only Layer A sibling DTO)
  - Session Template & Version create/update/clone/lifecycle/generate/history request & response schemas, reusing `error.ts` primitives with zero circular imports.
- **Additive extension to `packages/contracts/src/ai-runs.ts`:** Add `'pedagogical_plan_generation'` to `AI_RUN_WORKFLOWS`, versioned NDJSON frame union supporting `"1.0"` (unchanged Ticket 06 `source_grounding_check`) and `"1.1"` (`pedagogical_plan_generation`), `BASELINE_REF_NOT_FOUND` & `DOCUMENT_CATEGORY_ROLE_MISMATCH` in `CITATION_REJECTION_REASONS`, and nullable `sessionTemplateId` on `aiRunSummarySchema` + `aiRunListQuerySchema`.
- **Additive extension to `packages/contracts/src/curriculum.ts`:** Add `'session_template'` to `RE_REVIEW_TARGET_TYPES`, `'template_re_review_acknowledged'` to `RE_REVIEW_RESOLUTION_TRIGGERS`, and nullable `sessionTemplateId` on `curriculumReReviewFlagSchema`.

---

### 1.6 Cross-ADR Consistency Audit & Remaining ADR-10 Decisions

Verified all 18 consistency requirements across ADR-01 through ADR-09, `services/api/src/app.ts`, all five existing route modules, and `packages/contracts/src/index.ts`: **zero unresolved architectural conflicts found**.
- With `session_templates.code` uniqueness (`UNIQUE (curriculum_version_id, upper(code))` + strict ASCII `CHECK`) now finalized, all Migration `0013` schema decisions are architecturally complete (SQL authoring remains deferred until ADR-10 closes and implementation is authorized).
- Concrete implementation prerequisites carried forward: `app.ts:41` middleware/JSON-parser refactor, `retryAiRun` lock-prefix extension (ADR-07 §4.11), Runtime vs. Migration/Owner DB role separation & Pino safe `err` serializer (ADR-09 §3.3/§3.7), and context audit catalog synchronization (ADR-09 §1.8).

**Remaining ADR-10 decisions:**
- **Decision 2:** Formateur UI architecture (`/formateur/sessions` Séance Planner & `/formateur/sessions/:sessionId` Pedagogical Plan Studio), AI-Draft Visual Grammar, Layer A/B UX & side-by-side comparison — **Accepted** *(below)*
- **Decision 3 *(Next — Pending)*:** Deterministic offline test pyramid, security/IDOR/concurrency/DB-trigger/Pino-redaction matrix, Ticket 06–07 non-regression checks & Ticket 08 Definition of Done.

---

## Decision 2 — Formateur UI Architecture, Pedagogical Plan Studio, AI-Draft Visual Grammar & Version Comparison

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Dedicated Two-Route Formateur Workspace (`/formateur/sessions` Séance Planner + `/formateur/sessions/:sessionId` Pedagogical Plan Studio) with Two-Column Review Layout, Strict Layer A / Layer B Separation, Explicit Tier 3 Warning Acknowledgements, Complete Manual Authoring Parity, Async `202` Generation Polling & Pure Client-Side Side-by-Side Comparison.**

**Rationale:** Replaces the existing `/formateur/sessions` stub (`apps/web/src/routes.tsx:65-73`) with the exact Formateur workspace specified by `spec4.md` §5.1 and `context/01-project-overview.md:112-123`, enforces `context/07-ui-rules.md` §6 AI-draft grammar and Layer A/Layer B boundaries visually, preserves 100% non-AI usability when the AI Kill Switch is OFF or source indexing is unready (`spec4.md` §16.1 #18), avoids adding a backend diff endpoint by performing pure client-side comparison over cached DTOs, and establishes a clean extension point for Tickets 09–11 Course/TP/Assessment tabs without building them prematurely.

**Rejected alternatives:**
- *Option 2 (Inline plan editing inside Curriculum Studio `/formateur/curriculum/:versionId`):* Rejected because it mixes official curriculum review with pedagogical séance planning (`spec4.md` §3.5 / §5.1), leaves `/formateur/sessions` as a stub, and blocks clean Tickets 09–11 tab expansion.
- *Option 3 (AI-only wizard without complete manual editor, cloning parity, or side-by-side comparison):* Rejected because it violates `spec4.md` §16.1 #18 (non-AI operation), prevents fixing Tier 2 blockers or recovering from blocked `in_review` versions (ADR-07 Decision 3 Scenario B), and defeats ADR-08's multi-draft comparison workflow.

---

### 2.1 Route Architecture & Feature Module Organization

- **Routes (lazy-loaded under existing `FormateurLayout` + `requireFormateurSession` guard in `apps/web/src/routes.tsx`; zero Learner UI routes or DTOs):**
  1. `/formateur/sessions` → **`SessionPlannerPage`** (replaces existing `StubPage`)
  2. `/formateur/sessions/:sessionId` → **`SessionPlanStudioPage`**
- **Feature & API client layout (one named exported React component per file per `03-code-standards.md` §4 & §7):**
  - Typed API client: `apps/web/src/api/session-templates.ts` (built on existing `apps/web/src/api/api-client.ts`, parsing `@ipa/contracts` schemas).
  - Focused feature components under `apps/web/src/features/sessions/`:
    - `SessionPlannerPage.tsx` (context selectors, re-review banner, sequence-grouped list)
    - `SessionTemplateList.tsx` (filters & grouped template cards/rows)
    - `CreateSessionTemplateDialog.tsx` (on-demand template creation with ASCII `code` validation)
    - `SessionPlanStudioPage.tsx` (two-column studio shell + future Tickets 09–11 tab extension point, zero speculative lesson/TP/assessment editors)
    - `PedagogicalPlanEditor.tsx` (RHF + Zod canonical `PedagogicalPlanContent v1.0` editor/viewer + official objective picker)
    - `PlanValidationPanel.tsx` (Layer B Tier 1/2/3 findings, duration reconciliation, explicit `Réévaluer` action)
    - `PlanAiProvenanceDrawer.tsx` (Layer A read-only provenance panel/drawer)
    - `PlanVersionSidebar.tsx` (ordered version list, lineage badges, non-blocking housekeeping hint)
    - `PlanVersionCompareDialog.tsx` (pure client-side side-by-side comparison)
    - `GeneratePlanDialog.tsx` (`PlanGenerationInputs v1.0`, optional `parentVersionId`, async `202` status/retry)
    - `ApprovePlanDialog.tsx` (explicit per-code Tier 3 warning acknowledgements & `approvalNote`)

---

### 2.2 Séance Planner (`/formateur/sessions`)

- **Context & listing:** Subject selector, approved curriculum-version selector, sequence-grouped session template listing, clear distinction between extracted official `seances` (curriculum baseline reference only, ADR-01) and independently created `session_templates`, and clear empty states when no templates exist.
- **Explicit on-demand creation (`« Créer une séance »`):** Supports creating directly under an approved `sequence` or optionally linking an extracted official `sourceSeanceId`; enforces ADR-10 §1.1 restricted ASCII `code` grammar (`^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$`, `1..40`) with actionable French feedback on `409 CONFLICT` (duplicate code in curriculum version) or `409 CURRICULUM_NOT_APPROVED`. Never auto-materializes templates upon curriculum approval (ADR-01 §2.4).
- **Lifecycle status display:** Uses neutral design-system badges from `context/08-ui-registry.md` (zero traffic-light status chips) distinguishing `draft`, `in_review`, `approved`, `rejected`, `archived`, and superseded approved versions without conflating lifecycle state with AI vs. manual creation origin.
- **Curriculum supersession re-review flags:** Displays a non-destructive explanatory banner when a `session_template` has a pending re-review flag after curriculum supersession, offering explicit acknowledgement via `POST /api/curriculum/re-review-flags/:flagId/resolve` (`resolutionTrigger = 'template_re_review_acknowledged'`, mandatory `resolutionNote`, preserving Ticket 05 amendment/structural behavior untouched).

---

### 2.3 Pedagogical Plan Studio (`/formateur/sessions/:sessionId`) & AI-Draft Visual Grammar (`07-ui-rules.md` §6)

- **Responsive two-column layout:** Main column holds the structured canonical plan editor/viewer (objectives, competencies, methods, activities & timing, resources, safety, assessment); right review rail holds Layer B validation, Layer A provenance (when AI-assisted), version list, and lifecycle actions — stacking cleanly on narrower viewports rather than forcing a fixed desktop rail on small screens.
- **Strict four-state visual grammar & explicit precedence (token-only classes from `06-ui-tokens.md` / `08-ui-registry.md`, zero raw hex):**

| Precedence | Condition | Visual Treatment & French Label |
|---|---|---|
| 1 | `status === 'approved'` | Solid `border-border`, settled appearance, **zero** dashed border and **zero** AI-draft tag; immutable acknowledgement snapshot & read-only AI provenance (if `ai_assisted`) inspectable on demand. |
| 2 | `status ∈ {'rejected', 'archived'}` | Read-only muted neutral badge (`Rejeté` / `Archivé`) showing rejection reason or archive note; **never** presented as an active AI proposal. |
| 3 | `creationMode === 'manual'` & `status ∈ {'draft', 'in_review'}` | Solid `border-border` from birth, **zero** AI tag. When cloned (`parentVersionId != null`), shows explicit French lineage banner: *« Copie manuelle créée depuis vK. La provenance IA d'origine reste consultable sur la version source. »* with direct link to `vK` (never fabricating AI provenance). |
| 4a | `creationMode === 'ai_assisted'`, `hasFormateurEdits === false`, `status ∈ {'draft', 'in_review'}` | `border-dashed border-synthesis-purple-border bg-synthesis-purple-light/40` + badge **`[Proposition IA — À valider]`**. |
| 4b | `creationMode === 'ai_assisted'`, `hasFormateurEdits === true`, `status ∈ {'draft', 'in_review'}` | Same dashed purple visual language + badge **`[Proposition IA — Modifiée]`** (`hasFormateurEdits` reflects edits to *this* version since its own creation only, ADR-08 §2.4). |

---

### 2.4 Layer B Validation Panel (`PedagogicalPlanValidationReport v1.0`)

- **Tier 1 (non-persistable structural/referential errors):** Rendered as actionable submission validation errors (`400 VALIDATION_FAILED`), never disguised as editable Tier 2 draft blockers.
- **Tier 2 (blocking findings):** Lists every blocking issue with exact field/entity location and remediation guidance, hard-disables the approval CTA with the blocking reason visible adjacent to it (zero Formateur override), and keeps `canApprove === true` strictly separate from Tier 3 human acknowledgement.
- **Tier 3 (review warnings):** Driven dynamically from the API's live `validationReport` (`warnings[]` + `postEditDrift[]` where `requiresInstructorReview === true`, e.g., `POST_EDIT_CITATION_DRIFT`, `RESOURCE_FEASIBILITY_UNVERIFIED`, `PRACTICAL_RESOURCES_MISSING`, `SAFETY_INSTRUCTIONS_MISSING`, `GUIDE_EVALUATION_NOT_AVAILABLE`, `OFFICIAL_DURATION_DEVIATION`, current-revision `OBJECTIVE_CLASSIFICATION_DOWNGRADED`), showing exact affected sections/objectives without hardcoding an independent client warning source of truth.
- **Three-way duration reconciliation:** Displays activity total vs. `plannedMinutes` (delta highlighted; mismatch = Tier 2), authoritative PDM duration alignment (mismatch = Tier 2, read-only), and optional linked `source_seance.plannedMinutes` (read-only context; deviation alone = Tier 3).
- **Explicit `« Réévaluer »` action:** Calls `POST /api/session-templates/:sessionId/versions/:versionId/revalidate` with `expectedRevisionId` whenever `ruleVersion` is stale or an `in_review` version needs report refresh — never silently refreshing as an approval side effect.

---

### 2.5 Layer A Read-Only AI Provenance Panel (`aiRunProvenance !== null`)

Rendered **exclusively** when `aiRunProvenance !== null` (never shown as an alternative validation panel and never showing a misleading missing-provenance error on `manual` versions where `null` is expected):
- **Execution metadata:** `provider`, `model`, `promptVersion`, `schemaVersion`, `retryEpoch`, run status & timestamps.
- **Retrieval & citation provenance:** ADR-03 per-bucket statuses (`pdm`, `guide_pedagogique`, `guide_evaluation`, `instructor_enrichment`), verified `retrieved_chunk` citations with distinct `origin` + `documentCategory` badges (`PDM`, `Guide Pédagogique`, `Guide d'Évaluation`, vs. `Enrichissement Formateur`), and verified `structured_baseline` citations rendered in a distinct section (never implying structured baseline entries were retrieved chunks).
- **Immutable Layer A `historicalWarnings`:** Prominently displays **`« Aucune citation explicite fournie par le modèle. »`** when `NO_MODEL_CITATIONS_PROVIDED` is present (ADR-06 §1.6) — never converting it into a Layer B finding, never putting it in the approval acknowledgement checklist, and never erasing it on edit.
- **Model-reported `uncertaintiesOrGaps`:** Explicitly labeled as unverified model observations (projected from `raw_plan_output`), accompanied by the mandatory visible disclaimer:
  *« Cette provenance décrit exclusivement la génération IA initiale. Elle ne représente pas l'état de validation actuel du plan. »*
- **Integrity failure handling:** If the backend returns an integrity error for an `ai_assisted` version with missing/corrupted provenance, surfaces the API integrity error explicitly — never silently hiding the panel or substituting an empty object.

---

### 2.6 Explicit Tier 3 Acknowledgement & Approval Dialog (ADR-07 Decision 1)

- Derives required acknowledgements strictly from current Layer B `validationReport` findings with `requiresInstructorReview === true`, grouped by warning code showing every affected section/objective.
- Renders unchecked-by-default explicit confirmation per required warning code (never pre-checked, never including Layer A-only `NO_MODEL_CITATIONS_PROVIDED`) + optional `approvalNote` (`<= 2000` chars). When zero reviewable Layer B findings exist, shows a clean approval confirmation with zero artificial checkboxes.
- Submits exact `{ expectedRevisionId, acknowledgedWarningCodes, approvalNote }` to `POST .../approve`.
- **Stale revision (`409 CONFLICT`):** Never silently retries against a newer `revisionId`; reloads the latest version and Layer B report and requires fresh Formateur review/acknowledgement. Cannot bypass Tier 2 blockers, ownership, curriculum eligibility, or Gate 4 live recomputation.

---

### 2.7 Structured Manual Plan Editor (RHF + Zod)

- **Client-side empty editor shell:** Empty unsaved editor state lives strictly client-side until a structurally valid `PedagogicalPlanContent v1.0` is submitted to `POST /api/session-templates/:sessionId/versions` (ADR-10 §1.3).
- **Canonical section parity:** Edits all `PedagogicalPlanContent v1.0` sections separately (framing/duration, objectives, competencies, pedagogical methods, timed activities, resources, safety instructions, assessment approach) — never collapsing into generic free-text.
- **Official curriculum objective picker:** Allows selecting authoritative approved `baseline:objective:*` entries preserving exact canonical `officialText` (ADR-06 §4.3), displaying backend-authoritative classification badges (`Exigence officielle`, `Dérivé du PDM`, `Défini par le formateur`) without client-side semantic guessing.
- **Optimistic concurrency & read-only enforcement:** Sends `expectedRevisionId` on every draft `PATCH`. On `409 CONFLICT`, preserves unsaved local edits where possible, explains the server change clearly, and offers explicit reload/review — never silently overwriting server data or discarding local edits. Locks all inputs read-only on `in_review`, `approved`, `rejected`, `archived`, and superseded-curriculum versions.

---

### 2.8 Asynchronous AI Generation, Polling & Kill Switch Degradation

- **Template-scoped generation (`POST /api/session-templates/:sessionId/generate-plan`, never `:versionId` in path):** Collects `PlanGenerationInputs v1.0` (`targetLearnerLevel`, `localConstraints`, `planningNotes`, `includeEnrichment`) + optional `parentVersionId` lineage metadata, generates a stable client `Idempotency-Key`, and submits asynchronously (`202 Accepted`).
- **Non-blocking polling:** Polls existing `GET /api/ai/runs/:runId` via TanStack Query v5 (`refetchInterval` while `queued | running`, halting on terminal state) while keeping existing drafts/approved plans navigable and visible.
- **Kill Switch OFF / `409 SOURCE_INDEX_NOT_READY` graceful degradation:** Disables **only** the AI generation CTA with actionable French recovery guidance while keeping manual blank creation, manual cloning, permitted draft editing, explicit revalidation, and approval (subject to authoritative curriculum & validation gates) 100% operational (`spec4.md` §16.1 #18).
- **Failure & manual retry:** Surfaces structured failure details and an explicit **« Relancer »** CTA calling `POST /api/ai/runs/:runId/retry` (never auto-retrying terminal non-retryable failures).

---

### 2.9 Version Ordering, Multi-Draft Ergonomics & Pure Client-Side Side-by-Side Comparison

- **Default version-list ordering:** (1) Current `approved` plan pinned first (if present), (2) Open `in_review` and `draft` versions ordered `versionNumber DESC`, (3) Collapsible historical group (`superseded` approved, `rejected`, `archived` with distinct badges) ordered `versionNumber DESC`.
- **Optional non-blocking housekeeping hint:** When `>= 5` open `draft`/`in_review` versions accumulate, displays a subtle informational hint suggesting archival of unused candidates — never blocking creation or auto-archiving (ADR-08 §3.3).
- **Pure client-side side-by-side comparison (`PlanVersionCompareDialog`):** Compares any two versions on the **same `session_template`** (zero cross-template/cross-curriculum comparison, zero new backend diff endpoint) across all canonical `PedagogicalPlanContent v1.0` sections (added/removed/changed content, objectives & classifications, competencies, methods, activities, duration, resources, safety, assessment). Loads full details on demand via existing detail endpoints (never pre-fetching every full body to render the version list) and keeps each version's Layer A provenance, Layer B report, and canonical content visually distinct without mutating either version.

---

### 2.10 TanStack Query Keys, UI Registry & Accessibility Standards

- **Structured TanStack Query v5 key factories (`apps/web/src/api/session-templates.ts`, object syntax only):**
  - `sessionTemplateKeys.list(filters)` → `["session-templates", filters]`
  - `sessionTemplateKeys.detail(sessionId)` → `["session-template", sessionId]`
  - `sessionTemplateKeys.versions(sessionId)` → `["session-template-versions", sessionId]`
  - `sessionTemplateKeys.version(sessionId, versionId)` → `["session-template-version", sessionId, versionId]`
  - `sessionTemplateKeys.versionHistory(sessionId, versionId)` → `["session-template-version-history", sessionId, versionId]`
  - **Precise invalidation:** Mutations invalidate only affected scopes (template creation → `list`; metadata update → `list` + `detail`; manual create/clone/AI terminal completion → `detail` + `versions`; draft edit/submit/revalidate/approve/reject/archive → `detail` + `versions` + targeted `version` + `versionHistory`; re-review flag resolution → `list` + `detail` + curriculum re-review flags) without wiping unrelated queries or clobbering active unsaved editor state.
- **Tokens & `/imprint` discipline:** Strictly approved `06-ui-tokens.md` / `08-ui-registry.md` token classes (zero raw hex); register each newly implemented component in `context/08-ui-registry.md` only **after** implementation via `/imprint`.
- **Accessibility & responsiveness:** Keyboard-accessible dialogs/menus, visible focus rings, accessible labels, screen-reader text announcing AI/manual/approved states (never relying on dashed purple border color alone), accessible validation/warning summaries, confirmation dialogs for irreversible transitions (`approve`, `reject`, `archive`), and responsive stacking for the two-column workspace and side-by-side comparison on narrow screens.

---

### 2.11 Cross-ADR Consistency Audit & Remaining ADR-10 Decision

Verified all 15 consistency checks across ADR-01 through ADR-10 Decision 1, `spec4.md` (§5.1, §16.1, §16.2), `01-project-overview.md`, `03-code-standards.md`, `06-ui-tokens.md`, `07-ui-rules.md` §6, `08-ui-registry.md`, and `apps/web/src/routes.tsx` — **zero contradictions found**.

---

## Decision 3 — Mandatory Deterministic Offline CI Test Strategy, Supplementary Local Ollama Evaluation & Ticket 08 Definition of Done

- **Status:** **Accepted** (2026-11-27)
- **Adopted Direction:** **Option 1 — Four-Layer Mandatory Deterministic Offline CI Test Pyramid (Python Pure Unit/Static + Real PostgreSQL 17 Integration/Concurrency + MockProvider E2E/Security/Pino-Redaction + React RTL/Build), Paired with a Separate Non-CI Local Ollama Smoke & Quality Evaluation Stage.**

**Rationale:** Enforces `spec4.md` §15 & §20 and `03-code-standards.md` §1 & §12 so Ticket 08 is 100% deterministically verifiable in offline CI without GPU, live LLM provider, or external network access; tests every Migration `0013` trigger, multi-row cycle guard, lock-order concurrency scenario, adversarial IDOR/middleware boundary, and Pino redaction contract against real PostgreSQL 17 and Express; preserves Ticket 04–07 regression suites untouched; and cleanly decouples empirical local Ollama quality evaluation from CI gating.

**Rejected alternatives:**
- *Option 2 (Live-LLM-only integration tests):* Rejected because it violates `spec4.md` §20 and `03-code-standards.md` §1/§12, is non-deterministic and GPU-dependent, and cannot reliably trigger edge failure/concurrency paths in CI.
- *Option 3 (Unit tests + minimal happy-path integration only):* Rejected because it leaves Migration `0013` triggers, multi-row parent cycles, concurrency races, Runtime Role `TRUNCATE` restrictions, middleware ordering, Pino redaction, and Ticket 04–07 non-regression unverified.

---

### 3.1 Existing Test Baseline vs. Proposed Future Test Suites

- **Existing repository test infrastructure (verified — untouched by this ADR):**
  - Python: `services/ai-engine/tests/` (`fixtures.py`, `test_ai_infrastructure.py`, `test_embeddings.py`, `test_multi_provider_architecture.py`, `test_parsers.py`) using `pytest`, `mypy`, `ruff`.
  - Node API & PostgreSQL 17: `services/api/test/` (`global-setup.ts` pinning `pgvector/pgvector:0.8.0-pg17`, `fixtures.ts`, `curriculum-*.test.ts`, `amendments-version-progression.test.ts`, `migration-0009-constraints.test.ts`, `ai-run-infrastructure.test.ts`, `grounded-retrieval-e2e.test.ts`, `retrieval-pg17-security-concurrency.test.ts`, `authorization.test.ts`) via `vitest run --config vitest.unit.config.ts` and `vitest run`.
  - Web UI: `apps/web/test/` (`curriculum-studio.test.tsx`, `curriculum-ticket05.test.tsx`, `ai-runs-settings.test.tsx`, `subject-list.test.tsx`, `subject-form.test.tsx`) via `vitest run` (React Testing Library + `jsdom`) and `tsc -p tsconfig.json && vite build`.
- **Proposed future Ticket 08 test suites (architectural specification only — none exist or have run yet):**
  - `services/ai-engine/tests/test_pedagogical_plan_workflow.py`
  - `services/api/test/pedagogical-plan-domain.unit.test.ts` *(plus unit suites for Stage 3 citations, drift, canonical diff & redaction/serializer)*
  - `services/api/test/migration-0013-constraints.test.ts`
  - `services/api/test/pedagogical-plan-e2e.test.ts`
  - `services/api/test/pedagogical-plan-security.test.ts`
  - `apps/web/test/session-planner.test.tsx` & `apps/web/test/session-plan-studio.test.tsx`

---

### 3.2 Four Mandatory Deterministic Offline CI Layers

#### Layer 1 — Pure Domain & Contract Tests (Zero DB, Zero Network, Zero GPU)
- **Python (`pytest`, `mypy`, `ruff`):** Strict Pydantic v2 schemas (`PedagogicalPlanOutput v1.0`, `PlanGenerationInputs v1.0`, `extra="forbid"`, `PlanSourceCitation` XOR validator), NDJSON `frame_schema_version = "1.1"` streaming, `mode = "generate"` vs. `mode = "repair"` (`SCHEMA_VALIDATION_REPAIRABLE`), untrusted prompt delimiters, zero DB credentials, and rejection of prior-plan `content_json` in inputs using deterministic fixtures/fakes.
- **Node / TypeScript (`vitest.unit.config.ts`):** Canonical plan assembly, `PedagogicalPlanContent v1.0` / `PedagogicalPlanOutput v1.0` / `PedagogicalPlanValidationReport v1.0` contracts, Stage 3 citation verifier (all 8 rejection reasons, 1-to-1 documentary-role matrix, `OFFICIAL_CLAIM_REQUIRES_OFFICIAL_ORIGIN` precedence, 4-condition `baseline:criterion:*`, `source_references = []` → `citationCoverage = 'none'`), shared pure `validatePedagogicalPlanContent` (Tier 1/2/3, 3-way duration reconciliation, verbatim `baseline:objective:*`, mixed-origin precedence, independent `requires_evaluation_guide_review`, zero auto-mutations), `detectPostEditCitationDrift` (scoped section/objective drift, statement vs. competency-code edit rules, idempotency, manual zero drift), `computeCanonicalPlanDiff` (`256 KiB`/`16 KiB` fail-closed without silent truncation), semantic warning fingerprint equality, authorization policy helpers, bounded input/output secret screening, and Pino safe `err` serializer unit tests.

#### Layer 2 — Real PostgreSQL 17 Integration, Trigger, Privilege & Concurrency Tests
Runs against pinned local Docker image **`pgvector/pgvector:0.8.0-pg17`** (`global-setup.ts`, zero remote DB or network access) validating Migration `0013`:
- **Schema & integrity:** Composite hierarchical FKs (`curriculum_versions`, `seances (id, sequence_id)`, 3-part `ai_runs (session_template_id, subject_id, curriculum_version_id)`, `session_template_versions (ai_run_id, session_template_id)`), `session_templates.code` restricted ASCII `CHECK` + curriculum-version-wide `UNIQUE (curriculum_version_id, upper(trim(code)))`, approved/superseded curriculum hierarchy immutability (`modules`/`sequences`/`seances` mutable in `draft` for `persistNormalizedProposal`, immutable in `approved`/`superseded`), lifecycle trigger (`draft`-only insert, terminal metadata exclusivity, mandatory `rejection_reason`, forbidden `in_review → draft`, forbidden `DELETE`), `version_number` uniqueness & immutability, active AI-run partial unique index, safe `jsonb_typeof` approval guard (malformed/mistyped JSON fails closed), GUC-discriminated `in_review → in_review` revalidation (honestly noting GUC is not a security capability), and `curriculum_re_review_flags` same-subject `session_template_id` + untouched `re_review_flags_amendment_same_subject_fk`.
- **Parent-cycle integrity (behavioral proof, not trigger-existence check):** Execute real SQL tests proving rejection of (a) direct self-parent `INSERT`, (b) 2-node and 3-node multi-row same-statement `INSERT ... VALUES (A, B), (B, A)` / `(A, B), (B, C), (C, A)` cycle attempts, and (c) concurrent transactions attempting cycles. If PostgreSQL 17 execution exposes any edge case not caught by ADR-08 §1.7's `BEFORE INSERT FOR EACH ROW` check, Migration `0013` must add a verified `DEFERRABLE INITIALLY DEFERRED` cycle-verification constraint trigger or equivalent mechanism before shipping.
- **Approved-version superseding order:** Verify exact old-first/new-second sequence — (1) set prior approved row's one-time `superseded_by_id` first, (2) approve replacement candidate second, (3) verify deferred commit trigger passes at `COMMIT` (including approving `v2` first and later approving `v1` to supersede `v2`) — and prove the reversed order fails cleanly against `session_template_versions_one_current_approved_uidx`.
- **Immutable AI provenance & Runtime Role privilege separation *(aligned with ADR-09 Decision 3)*:** Verify `UPDATE` and `DELETE` fail on `ai_run_outputs` and `ai_run_sources` (both directly and via cascaded `DELETE FROM ai_runs`/`subjects`), and — using separate migration/table-owner vs. non-owner Runtime Role connections — verify the Runtime Role cannot `TRUNCATE`, disable/drop triggers, alter schema, or exercise owner privileges. *(Note: if ADR-09 Decision 3 is reopened before implementation, these tests remain conditional on its final approved policy.)*
- **Controlled concurrency (deterministic barriers — zero arbitrary sleeps):** Use explicit synchronization barriers/hooks across parallel PostgreSQL connections to test: (1) concurrent `version_number` allocation (manual blank + manual clone + AI Stage 5 on same template → distinct contiguous numbers), (2) `PATCH` vs. `approve` (`409 CONFLICT`), (3) `approveCurriculumVersion` vs. template creation / plan approval / Stage 5 persistence (`409 CURRICULUM_NOT_APPROVED`), (4) `createPlanRun` vs. concurrent `createPlanRun` (single active run), and (5) `retryAiRun` vs. competing retry or worker claim. Verify actual ADR-05 §5 / ADR-07 §4.11 lock-order compliance, detecting unexpected deadlocks, partial writes, or inconsistent committed states (without claiming universal deadlock freedom for out-of-band SQL).
- **Ticket 04–07 regression protection:** Execute all existing Ticket 04, 05, 06, and 07 unit & PostgreSQL 17 integration suites **completely unchanged**; any incompatibility is a release blocker, never masked by weakening existing tests.

#### Layer 3 — API, Worker, Adversarial Security & Pino-Redaction End-to-End Tests
Uses real Express routers, services, outbox/worker, and PostgreSQL 17 with deterministic `MockProvider`:
- **Full Ticket 08 lifecycle & manual creation consistency:** Session template CRUD, **complete canonical manual draft submission** (`POST .../versions` — verifying client-side empty shell is not persisted, Tier 1 creates zero row, Tier 2 persists blocked editable draft `canApprove = false`), async `202` `POST .../generate-plan` with `Idempotency-Key`, worker claim/checkpoint/retrieval/Stage 3/Stage 4/Stage 5 persistence (including durable max-1 schema repair across restart, Stage 3 fail-closed `CITATION_VERIFICATION_FAILED`, Tier 2-blocked `needs_review` with all 3 `ai_run_outputs` rows, and `source_references = []` uncited draft with `NO_MODEL_CITATIONS_PROVIDED` in Layer A only), draft `PATCH` (`plan_draft_edited` diff + `POST_EDIT_CITATION_DRIFT`), `submit-review`, `revalidate`, `approve` (live Gate 4 + `acknowledgedWarningCodes` + `acknowledged_warnings_json` + committed `{ ok: false }` `plan_approval_rejected`), `reject`, `archive`, manual `clone` (`expectedSourceRevisionId`), regeneration preserving approved plan (AC5), curriculum supersession (`sessionTemplateReReviewMarker` → `'template_re_review_acknowledged'`, post-supersession retirement allowed, mutations blocked `409 CURRICULUM_NOT_APPROVED`), corrupted AI provenance failing closed (never returning `aiRunProvenance = null`), and Kill Switch OFF / `409 SOURCE_INDEX_NOT_READY` recovery.
- **Adversarial security, authorization & middleware suite (`03-code-standards.md` §12):** `401` / non-Formateur `403` enforced **before** JSON parsing (even on malformed JSON or `> 100kb` bodies), preservation of `/api/auth/login`, `/api/health`, `/api/ready`, and `express.raw` upload routes, complete ownership chain & uniform `403 RESOURCE_NOT_ACCESSIBLE` anti-enumeration (missing UUIDs, unowned filters, same-Formateur cross-template tuple mismatch) with zero `plan_approval_rejected` oracle emission, worker claim & Stage 5 live ownership revalidation, zero Ticket 08 Learner routes/DTOs/retrieval exposure, server-side `mockScenario` rejection in production (`400`), and manual operations remaining operational with AI Kill Switch OFF (subject to normal curriculum & validation gates).
- **Real Pino log capture & redaction verification:** Capture real Pino output across expected failures and unexpected exceptions (including nested `err.cause`), proving structured allowlisted logging and zero leakage of credentials, cookies, `Authorization` headers, tokens, provider secrets, `DATABASE_URL`, raw prompts, unnecessary learner data, full `content_json`, or `raw_plan_output` — documenting input/output secret screening honestly as bounded high-confidence detection, never perfect secret detection.

#### Layer 4 — React UI & Build Verification (`apps/web/test/`)
Uses React Testing Library + Vitest (`jsdom`) + `tsc -p tsconfig.json && vite build` testing behavior and semantics (never snapshot-only):
- `/formateur/sessions` Séance Planner & `/formateur/sessions/:sessionId` Studio, version ordering & pure client-side comparison, 4-state AI-draft visual grammar & state precedence, Layer A vs. Layer B separation (`NO_MODEL_CITATIONS_PROVIDED` visible in Layer A and never an approval checkbox), Tier 1/2/3 rendering & disabled approval CTA on blockers, unchecked-by-default Tier 3 acknowledgement dialog + `409` reload flow, manual vs. AI presentation & clone lineage copy, editor validation & complete-body submission, Kill Switch OFF disabling only AI generation while preserving manual workflows, and loading/empty/error/recovery states.

---

### 3.3 Separate Supplementary Local Ollama Smoke & Quality Evaluation (Non-CI)

Local Ollama testing is **strictly a supplementary local evaluation stage — never a fifth mandatory CI layer** and never a GPU prerequisite for CI:
- Executed manually/locally against the Ticket 02-configured local Ollama model on deterministic pedagogical fixtures to measure empirical generation reliability, schema-valid output rate, bounded 1-attempt repair behavior, citation validity & unsupported-claim handling, latency, pedagogical structure quality, and median Formateur editing time (`spec4.md` §16.2).
- Every local evaluation report records exact model name, model version/digest, runtime configuration, hardware context, fixture dataset, and evaluation criteria — explicitly acknowledging that LLM output quality is stochastic even when the surrounding harness is deterministic.

---

### 3.4 Architectural Closure vs. Implementation Definition of Done

1. **ADR-10 Architectural Closure Criteria (satisfied by this document):** Decisions 1–3 documented and accepted, four mandatory offline CI layers specified unambiguously, local Ollama separated cleanly from CI, cross-ADR consistency reviewed, and open boundaries documented honestly without pretending any code or test has run.
2. **Ticket 08 Implementation Definition of Done (future gate — NOT yet satisfied):** Implementation is complete **only** when:
   - All four mandatory offline CI layers pass green with zero skipped security/DB tests;
   - Static checks (`tsc`, `vite build`, `mypy`, `ruff`) pass cleanly;
   - Existing Ticket 04–07 regression suites pass unchanged;
   - All **six canonical Ticket 08 acceptance criteria** (verbatim source: `.scratch/pedagogical-ai-copilot/issues/08-pedagogical-plan-approval.md:9-14`) are verified end-to-end:
     1. **AC1:** Formateur selects an approved séance template; workflow loads only authorized Formateur-scoped curriculum context and retrieved approved sources preserving `document_category` (`pdm`, `guide_pedagogique`, `guide_evaluation`; `NULL` for `instructor_defined`) and `origin` (`official` / `instructor_defined`), grounding official requirements/competencies/objectives in `pdm`, pedagogical methods/structure/activities in `guide_pedagogique`, and assessment methods/criteria in `guide_evaluation` when relevant.
     2. **AC2:** Generated plan is schema-validated against a versioned typed output model; malformed output triggers one bounded repair attempt, then a recoverable error preserving the existing draft.
     3. **AC3:** Deterministic validation checks activity timing against séance duration, required fields, competency mapping, and resource constraints.
     4. **AC4:** Plan is visibly marked AI-assisted and unapproved until the Formateur reviews and approves it as final authority; run provenance (model, prompt/schema versions, sources with `document_category` and `origin`) is recorded, and instructor-defined enrichment is never presented as an official curriculum requirement.
     5. **AC5:** Formateur can regenerate the plan without losing unrelated approved content.
     6. **AC6:** No plan can be generated from an unapproved curriculum version.
   - `context/01-project-overview.md`, `context/03-code-standards.md` §13, `context/08-ui-registry.md`, and `context/09-progress-tracker.md` are updated with truthful execution evidence. *(A documented test plan is never evidence that tests ran.)*

---

### 3.5 Cross-ADR Consistency Review (ADR-01 through ADR-10)

Reviewed every boundary across ADR-01 through ADR-10 without modifying any previously accepted ADR:
- **ADR-01 through ADR-08:** 100% consistent across curriculum pinning, 5-state lifecycle & optimistic concurrency, role-partitioned retrieval & Stage 5 live recheck, canonical contracts, async worker/Kill Switch/lock hierarchy, Tier 1–3 Layer B validation & Layer A/B separation, authorization/anti-enumeration/revalidation/Migration `0013` blueprint, and regeneration/cloning/version-number allocation/AC5 preservation.
- **ADR-09 status verification note (explicit cross-ADR boundary):** In this document, ADR-09 Decisions 1–3 were previously recorded as **Accepted (Closed)** on 2026-11-27 following explicit prior user finalization prompts; ADR-10 does **not** alter ADR-09's status or re-approve it. Layer 2's `ai_run_outputs`/`ai_run_sources` immutability and Runtime Role `TRUNCATE`/owner-separation tests remain aligned with (and conditional upon) ADR-09 Decision 3's final confirmed policy.
- **ADR-08 §1.7 vs. Layer 2 parent-cycle verification note:** Layer 2 explicitly requires real multi-row and concurrent cycle execution tests against PostgreSQL 17 rather than relying solely on theoretical assumptions; if PostgreSQL 17 execution uncovers any multi-row cycle edge case, Migration `0013` must reinforce it with a verified deferred constraint trigger before implementation sign-off.

---

## Decision 4 — Curriculum Hierarchy & Template-Scoped Planning Baseline Read APIs (Readiness Audit Condition C1 Resolution)

- **Status:** **Accepted — Closed** (2026-12-02)
- **Readiness Audit Condition:** **C1 — Resolved Architecturally (Closed).** *(This additive clarification closes C1 without reopening or altering ADR-01 through ADR-09 or ADR-10 Decisions 1–3. Readiness conditions C2, C3, and C4 remain open unless separately resolved through authorized decisions.)*
- **Adopted Direction:** **Option A — Two Cleanly Separated Read Surfaces (`GET /api/curriculum/versions/:versionId/hierarchy` + Template-Scoped `planningBaseline` Embedded on `GET /api/session-templates/:sessionId`), Bound by Four Mandatory Clarifications.**

**Rationale:** Resolves the implementation-readiness gap (C1) where `GET /api/curriculum/versions/:versionId` returns only code/title-based `proposal_json` without persisted hierarchy UUIDs and where ADR-10 Decision 1's 16-endpoint inventory omitted normalized hierarchy and template-scoped official-baseline reads required by the Séance Planner (`POST /api/session-templates`) and Pedagogical Plan Studio (`PedagogicalPlanEditor` official objective picker). Keeping the normalized hierarchy read in the curriculum domain preserves clean domain ownership for future features (such as Ticket 13 cohorts), embedding `planningBaseline` inside `GET /api/session-templates/:sessionId` enforces strict server-side template scoping with zero extra Studio round-trips, and leaving `GET /api/curriculum/versions/:versionId` untouched avoids Ticket 04/05 contract-regression risk.

---

### 4.1 Exact Responsibilities of the Two Read Surfaces

1. **Curriculum Hierarchy Endpoint — `GET /api/curriculum/versions/:versionId/hierarchy` (additive route on existing Formateur-only `/api/curriculum` router):**
   - Returns the normalized, ID-bearing persisted curriculum hierarchy (`modules → sequences → seances`, ordered by `sort_order`) required by the Formateur Séance Planner (`/formateur/sessions`) to create `session_templates` against a valid `sequenceId` and optional `sourceSeanceId`.
   - Returns **actual persisted PostgreSQL UUIDs** from `modules`, `sequences`, and `seances` — never IDs derived or fabricated from `proposal_json`, extraction DTOs, or frontend-generated values.
   - Belongs to the `/api/curriculum` domain router because `modules`, `sequences`, and `seances` are official curriculum entities independently useful to future features (including Ticket 13 cohorts/deliveries), protected by existing Formateur authentication (`requireAuth` + `requireRole("formateur")`) and ownership (`assertVersionAccess`).
2. **Template-Scoped Planning Baseline — Embedded `planningBaseline` on existing `GET /api/session-templates/:sessionId` (additive DTO extension to ADR-10 Decision 1 §1.3):**
   - Extends `GET /api/session-templates/:sessionId` with a server-assembled `planningBaseline` read object containing the official planning vocabulary scoped strictly to that `session_template`:
     - **Official objectives:** backend-issued authoritative `baseline:objective:*` keys paired with verbatim canonical `officialText` and resolution provenance;
     - **Authorized official competencies:** official competency vocabulary applicable to the template's pinned curriculum context;
     - **Official evaluation criteria:** approved official evaluation criteria applicable to the template's pinned curriculum context;
     - **Official duration context:** persisted official duration baseline (parent module/sequence official hours, optional linked `source_seance.planned_minutes`, optional D-15 `approvedTotalsHours`, and official `curriculum_version_sources` document-category availability).
   - Scoping is performed **exclusively by the backend** from the template's authoritative `(session_template_id, curriculum_version_id, sequence_id)` tuple (and parent `module` / optional `source_seance_id`). The frontend never downloads an entire curriculum version's baseline vocabularies to filter them locally, and the Pedagogical Plan Studio requires zero additional read endpoints to populate its editor and official objective picker.

---

### 4.2 Four Mandatory Binding Clarifications

#### Clarification 1 — Stable, Persisted Hierarchy Identities & Curriculum Version Status Eligibility

- **Persisted database UUIDs only:** `GET /api/curriculum/versions/:versionId/hierarchy` must query and return persisted primary keys from normalized PostgreSQL tables (`modules.id`, `sequences.id`, `seances.id`; `0002_curriculum.sql:49-82`, `services/api/src/db/schema.ts:212-268`). It must never return frontend-generated IDs, IDs derived from `proposal_json`, temporary extraction identifiers, or IDs whose stability depends on a mutable extraction draft.
- **Verified Ticket 04/05 persistence baseline:** In `services/api/src/services/curriculum-service.ts:378-558`, `persistNormalizedProposal` runs exclusively for `draft` curriculum versions and deletes normalized `modules` (cascading to `sequences` and `seances`) before reinserting fresh rows with newly generated UUIDs on each correction. Once a curriculum version transitions to `approved` (and later `superseded`), `curriculum_versions_immutability` (`0009`) together with Migration `0013`'s `enforce_approved_modules_immutability`, `enforce_approved_sequences_immutability`, and `enforce_approved_seances_immutability` triggers (ADR-07 §4.2) permanently freeze those normalized rows and their UUIDs.
- **Eligibility and behavior by `curriculum_versions.status` (evaluated strictly *after* `requireAuth`, `requireRole("formateur")`, and `assertVersionAccess` uniform `403 RESOURCE_NOT_ACCESSIBLE` ownership verification):**
  1. **`approved` curriculum versions — Eligible:** Returns `200 OK` with the immutable persisted `modules → sequences → seances` hierarchy and stable database UUIDs eligible for on-demand `session_template` creation (`POST /api/session-templates`).
  2. **`superseded` curriculum versions — Eligible (Read-Only Historical Inspection):** Consistent with ADR-01 §2.5, ADR-02 §2.4, and ADR-10 Decision 1 §1.2, historical readability is preserved: returns `200 OK` with the frozen persisted hierarchy UUIDs and explicit `status = 'superseded'` metadata so historical `session_templates` pinned to that version remain inspectable in the Planner. Read eligibility never grants mutation eligibility — creating new `session_templates`, editing drafts, or generating/approving plans against a `superseded` version continues to fail closed with `409 CURRICULUM_NOT_APPROVED`.
  3. **`draft` (or any other non-`approved`, non-`superseded`) curriculum versions — Ineligible (Fail Closed):** Rejected with `409 CURRICULUM_NOT_APPROVED`. Exposing mutable `draft` hierarchy UUIDs through this planning-read endpoint would violate ADR-01 §2.1 (*"planning identities must never depend on the persistence of draft extraction UUIDs"*). **Implementation constraint:** If any future non-`approved`, non-`superseded` curriculum version status is ever introduced, this endpoint must fail closed consistently with existing curriculum authorization and lifecycle rules rather than exposing unstable hierarchy IDs.

#### Clarification 2 — Strict Server-Side Planning-Baseline Scoping & Verified Schema Relationships

- **Zero client-side filtering of unrelated curriculum data:** The backend resolves `session_template_id` → pinned `(curriculum_version_id, sequence_id, parent module, optional source_seance_id)` and returns strictly the official baseline applicable to that template context. It must not dump unrelated objectives, competencies, or evaluation criteria from other sequences or modules for frontend filtering.
- **Verified heterogeneous relationship model (do not assume identical FKs across baseline categories):** Direct inspection of `0002_curriculum.sql`, `services/api/src/db/schema.ts`, `curriculum-service.ts:378-558`, and `packages/contracts/src/curriculum.ts:91-160` established four distinct persistence shapes that server-side scoping must respect honestly:
  1. **Official objectives:** No separate normalized database table exists; objectives reside in `curriculum_versions.proposal_json` (`sequences[j].objectives[]` and `modules[i].objectives[]`) with provenance links in `curriculum_source_links` (`field_path = 'sequences[j].objectives[k]'` / `'modules[i].objectives[k]'`). Server scoping returns strictly the official objectives attached to the template's parent `sequence` and parent `module` (explicitly indicating scope level), excluding objectives of sibling sequences or unrelated modules.
  2. **Authorized official competencies:** The normalized `competencies` table (`schema.ts:270-287`) is keyed by `(curriculum_version_id, subject_id)` and carries `origin IN ('official', 'instructor_defined')`, with **no** `sequence_id` or `module_id` FK column; sequence/module code associations live in `proposal_json` (`sequences[j].competencyCodes[]`, `modules[i].competencyCodes[]`, and optional `competencies[].moduleNumber`). Server scoping must include **only `origin = 'official'`** competencies (never `instructor_defined` competencies — preserving ADR-04 §5.1 and ADR-06 §2.3) scoped to the template's pinned `curriculum_version_id` and its sequence / parent module context without exposing codes bound exclusively to unrelated sequences or modules. **Implementation constraint:** Where an approved curriculum version carries version-level `origin = 'official'` competencies without sequence/module code-list mappings, exact resolution must remain consistent with ADR-03 §2.1/§3.2 and ADR-04 §5.1 without ever coercing or exposing `instructor_defined` records or unrelated sequences' mapped codes.
  3. **Official evaluation criteria:** The normalized `evaluation_criteria` table (`schema.ts:289-302`) is keyed by `curriculum_version_id` with **no** `sequence_id` FK, **no** `module_id` FK, and **no** `origin` column; optional module linkage resides in `proposal_json` (`modules[i].evaluationCriteriaCodes[]`, `evaluationCriteria[].moduleNumber`), while official status and source backing derive from `curriculum_version_sources` / `curriculum_source_links` per ADR-06 §2.1 & §2.3. Server scoping filters to approved official criteria applicable to the template's pinned `curriculum_version_id` (and parent module when module-level mappings exist) without fabricating a nonexistent sequence FK or presenting non-official text as official criteria.
  4. **Official duration & source-category context:** Assembled strictly from persisted official baseline records — parent `module.planned_hours`, parent `sequence.planned_hours`, optional linked `source_seance.planned_minutes` (only when `session_template.source_seance_id IS NOT NULL`), optional D-15 `proposal_json.approvedTotalsHours`, and `curriculum_version_sources` official category availability (`pdm`, `guide_pedagogique`, `guide_evaluation`) — keeping official duration strictly separate from `session_template.planned_minutes` and activity timing (ADR-01 §2.3, ADR-04 §3.1).
- **Official vs. Enrichment boundary (`spec4.md` §3.5):** `planningBaseline` contains official curriculum baseline data **exclusively** — zero `instructor_amendments` or `instructor_defined` enrichment content may appear inside `planningBaseline`.

#### Clarification 3 — Backend-Issued Authoritative Source Keys

- **Backend sole authority:** The backend is the sole authority for issuing opaque official baseline reference keys (including `baseline:objective:*`), using the exact same canonical server-side baseline projection shared with ADR-03 Checkpoint #1 and ADR-06 deterministic validation/classification.
- **Required per-objective payload:** Every official objective returned in `planningBaseline` must include:
  1. Its backend-issued authoritative key (`baseline:objective:*`);
  2. Its verbatim canonical approved `officialText`;
  3. Sufficient authoritative identity and provenance metadata (e.g., `baselineKind = "objective"`, `origin = "official"`, scope level `sequence | module`, and traceable `curriculum_source_links` provenance) to resolve it unambiguously against the pinned curriculum baseline.
- **Zero client-side key derivation:** The frontend must never construct, infer, or derive official baseline keys (`baseline:objective:*` or any other `baseline:*` key) from database UUIDs, labels, text, or array positions.
- **ADR-04 & ADR-06 compatibility preserved intact:** Backend-issued keys remain 100% compatible with ADR-04 §3.3–§3.4 and ADR-06 Decisions 2 & 4. Selecting an objective via the picker never bypasses deterministic classification: `official_requirement` still requires an eligible `baseline:objective:*` key (`origin = "official"`), zero `instructor_enrichment` citations, and exact trimmed single-space equality between `statement` and canonical `officialText`; editing wording beyond trivial whitespace normalization deterministically downgrades to `instructor_defined`.

#### Clarification 4 — Baseline Identity, Read-Model Boundary & Authorization Integrity

- **Explicit official context identity:** The `planningBaseline` payload must explicitly identify its pinned official context — at minimum `curriculumVersionId`, `curriculumVersionStatus`, `sequenceId`, parent `moduleId`, optional `sourceSeanceId`, and an explicit discriminator confirming that the payload represents **official curriculum baseline data** (`origin = "official"`), never Formateur enrichment.
- **Read model only — never an authorization grant:** `planningBaseline` is strictly a read model to inform UI rendering and manual authoring. It is never an authorization token, capability proof, or trusted substitute for server-side validation.
- **Live server-side enforcement unchanged:** Every mutation, AI generation, retry, revalidation, submission, and approval operation (`POST`/`PATCH` templates or versions, `clone`, `submit-review`, `revalidate`, `approve`, `generate-plan`, `POST /api/ai/runs/:runId/retry`) must continue enforcing live PostgreSQL Formateur ownership (`subjects.created_by`), `curriculum_versions.status = 'approved'`, source-index readiness, enrichment authorization, and live ADR-06 Gate 4 / ADR-05 Stage 5 revalidation (ADR-03 §4.2–§4.3, ADR-05 §5, ADR-06 §6, ADR-07 Decisions 1–3).
- **No indefinite freshness assumption:** Clients and services must never assume that a previously fetched `planningBaseline` remains valid indefinitely (for example, after curriculum version supersession or validation `ruleVersion` advancement).

---

### 4.3 Explicit Rejection of Alternatives

- **Option B (`GET /api/session-templates/curriculum-hierarchy?curriculumVersionId=...`) — Rejected:** Conflates curriculum-domain hierarchy reads (`modules → sequences → seances`) with session-template planning responsibilities under `/api/session-templates`, pushes template-specific baseline filtering onto the frontend, and unnecessarily exposes unrelated curriculum baseline vocabularies across other sequences/modules.
- **Option C (Modifying existing `GET /api/curriculum/versions/:versionId` extraction response) — Rejected:** `GET /api/curriculum/versions/:versionId` (`extractionResponseSchema`) serves Ticket 04/05 Curriculum Studio workflows including mutable `draft` versions whose normalized `modules`/`sequences`/`seances` records are deleted and recreated during corrections via `persistNormalizedProposal` (`curriculum-service.ts:378-558`). Attaching normalized hierarchy UUIDs or planning baseline keys onto that DTO would blur ADR-01's three-entity separation and create avoidable Ticket 04/05 contract-regression risk. Keep `GET /api/curriculum/versions/:versionId` completely unchanged.

---

### 4.4 Explicit Relationship to Upstream ADRs & ADR-10 Decisions 1–3

| ADR | Relationship / Preserved Boundary |
|---|---|
| **ADR-01** | Preserves three-entity separation (`seances` vs. `session_templates` vs. `session_template_versions`), keeps `draft` extraction UUIDs out of planning APIs, preserves historical read-only access after curriculum supersession without repinning, and keeps `GET /api/curriculum/versions/:versionId` unchanged. |
| **ADR-03** | Reuses the exact same server-side structured approved curriculum baseline semantics and `curriculum_version_sources` / `origin = 'official'` boundaries as Checkpoint #1; `planningBaseline` is never treated as an authorization grant or enrichment carrier. |
| **ADR-04** | Preserves `PedagogicalPlanContent v1.0` canonical `competency_codes` / `evaluation_criteria_codes` official-only restrictions (§5.1) and backend-issued opaque `baseline:objective:*` keys (§3.3–§3.4) with zero client-side key synthesis. |
| **ADR-05** | Leaves async `202` `POST /workflows/plan`, outbox/worker orchestration, Checkpoint #1 snapshot isolation, and Stage 5 live authorization recheck completely untouched. |
| **ADR-06** | Preserves Stage 3 documentary-role alignment (Decision 2), strict verbatim `baseline:objective:*` `official_requirement` classification (Decision 4), and live Gate 4 recomputation on every mutation/approval (Decision 6). |
| **ADR-07** | Preserves Formateur-only `subject-access.ts` ownership & uniform `403 RESOURCE_NOT_ACCESSIBLE` anti-enumeration (Decision 2), approved-hierarchy immutability triggers in Migration `0013` (Decision 4 §4.2), and live transactional eligibility checks across all transitions. |
| **ADR-10 D1–D3** | Preserves D1, D2, and D3 as **Accepted & Closed** without reopening: adds one curriculum-domain read (`GET /api/curriculum/versions/:versionId/hierarchy`), extends `GET /api/session-templates/:sessionId` additively with `planningBaseline`, unblocks D2's Séance Planner & official objective picker, and aligns with D3's future Layer 2/3/4 test coverage once implementation is authorized. |

---

### 4.5 Readiness Audit Status Update

- **C1 (Missing ID-bearing hierarchy & official-baseline read API):** **Resolved Architecturally — Accepted & Closed** under ADR-10 Decision 4 (Option A + four mandatory clarifications). C1 is no longer an open architectural readiness condition.
- **Remaining Readiness Audit Conditions (Unchanged — Still Open):** **C2** (Runtime vs. Owner DB role separation in compose/env/test harness), **C3** (offline CI pipeline runner), and **C4** (Ticket 02 local model selection for supplementary Ollama evaluation) are **not** resolved by this decision and remain open pending separate authorization/execution.
- **Documentation-only boundary:** Recording Decision 4 does not authorize or imply any endpoint, schema, migration, code, or test implementation changes in this step.

---

## Decision 5 — Dedicated Migration Container & Owner-vs-Runtime Credential Boundary (Readiness Audit Condition C2 — Decision 1)

- **Status:** **Accepted — Closed** (2026-12-02)
- **Readiness Audit Condition:** **C2 — Decision 1 Accepted & Closed** *(container and credential boundary finalized)*. **Condition C2 overall remains open** pending subsequent C2 decisions on PostgreSQL role attributes/naming, credential provisioning across fresh and upgraded volumes, table-level grant/privilege matrix & `ipa_learner_reader` interaction, PG17 test-harness role wiring, and `restore-database.ps1` / local dev handling. *(ADR-09 Decision 3 and ADR-10 Decisions 1–4 remain **Accepted — Closed** and untouched; C3 and C4 remain open.)*
- **Adopted Direction:** **Option 1 — Dedicated One-Shot `migrate` Service in `docker-compose.yml` (`service_completed_successfully`), with Strict Container-Level Owner-vs-Runtime Credential Isolation and Five Binding Mandatory Clarifications.**

**Rationale:** Inspection of `docker-compose.yml:11-15, 96-171`, `services/api/Dockerfile:42`, `.env.example:5-10`, `services/api/scripts/migrate.ts:57-65`, and `services/api/scripts/seed.ts:34-35` verified that the current deployment runs `migrate.js && seed.js && index.js` inside the `api` container using a single owner/superuser `DATABASE_URL` shared with `worker`. Moving migrations and seeding into a dedicated one-shot `migrate` service ensures that neither the `api` nor the `worker` container ever receives owner-privileged credentials, providing the container-level boundary required to realize ADR-09 Decision 3's runtime `TRUNCATE`/ownership protection without transferring startup-order responsibility to manual operator runs.

---

### 5.1 Architectural Responsibility & Credential Matrix

| Service | Database Credentials | Responsibility |
|---|---|---|
| `migrate` | Owner-privileged credentials **only** | One-shot execution of database migrations (`migrate.js`) and idempotent seeding (`seed.js`), exiting on completion |
| `api` | Non-owner Runtime `DATABASE_URL` **only** | Long-running HTTP/API application operations (zero migration or seeding execution) |
| `worker` | Non-owner Runtime `DATABASE_URL` **only** | Long-running background job/outbox/worker operations (zero migration or seeding execution) |

**Explicit scope boundary:**
- `migrate` is a one-shot administrative service, not a long-running application service.
- Neither `api` nor `worker` executes migrations or seeding.
- This decision establishes **only** the container and credential boundary. It does **not** decide PostgreSQL role names/attributes, credential provisioning mechanisms, exact table/sequence grants, `ipa_learner_reader` membership mechanics, privilege matrices, or restore-script updates — those belong to subsequent C2 decisions.

---

### 5.2 Five Mandatory Binding Clarifications

#### Clarification 1 — Strict Credential Isolation

- Owner-privileged database credentials must be supplied **exclusively** to the dedicated `migrate` service.
- Owner credentials must **never** be exposed to:
  - `api` environment variables or container environment files;
  - `worker` environment variables or container environment files;
  - Shared environment configuration inherited by `api` or `worker`;
  - Application or worker process configuration and runtime connection pools.
- Both `api` and `worker` receive **only** the non-owner runtime `DATABASE_URL`.
- Keeping two separate environment variable names (e.g., `MIGRATION_DATABASE_URL` alongside `DATABASE_URL`) inside the same `api` or `worker` container is **not** sufficient isolation and is prohibited.

#### Clarification 2 — Startup Dependency (`service_completed_successfully`)

- Both `api` and `worker` in `docker-compose.yml` must declare a startup dependency on `migrate` using Docker Compose's:
  `depends_on: { migrate: { condition: service_completed_successfully } }`
  *(alongside existing `postgres` / `redis` / `ai-engine` health dependencies)*.
- A migration or seeding failure must block both `api` and `worker` from starting.
- Implementations must **never** weaken this dependency to `service_started` or `service_healthy` in place of `service_completed_successfully`.

#### Clarification 3 — Seeding Policy & Verified `seed.ts` Inspection

- Seeding executes inside the dedicated `migrate` service, **never** inside the `api` container startup command.
- Seeding must be idempotent and must never destructively reset or overwrite existing operational data.
- **Verified baseline from repository inspection (`services/api/scripts/seed.ts:1-100`, compiled to `services/api/dist/scripts/seed.js` via `services/api/package.json`):**
  - *What already satisfies non-destructive idempotency:* `seed.ts` contains zero `DELETE`, `TRUNCATE`, or `UPDATE` statements; inserts `formateur`/`apprenant` roles via `.onConflictDoNothing({ target: roles.name })`; checks `SELECT id FROM users WHERE username = $1` and exits `0` immediately without modifying existing user credentials, roles, or operational records if the username already exists.
  - *Verified implementation gaps to address during C2 implementation (never assumed already resolved):*
    1. **Env coupling (`migrate.ts:58-59`, `seed.ts:34-35`, `src/env.ts:29-54`):** Both `migrate.ts` and `seed.ts` currently call `loadEnv()` and connect via `env.DATABASE_URL`, which also requires unrelated API runtime variables (`SESSION_SECRET`, `MAX_PAGES`). Under the dedicated `migrate` container, migration and seeding scripts must accept the owner-privileged migration connection configuration cleanly without forcing `api` runtime secrets into `migrate` or owner credentials into `api`.
    2. **Non-transactional multi-step user creation (`seed.ts:68-97`):** On first creation of the seeded Formateur account, `seed.ts` executes three separate statements (`INSERT INTO users`, `INSERT INTO user_roles`, `INSERT INTO audit_events`) outside a single transaction and without conflict handling on `users.username`. Wrapping first-time account creation in a single atomic transaction (with idempotent conflict handling) is recorded as a concrete implementation hardening gap so partial failures cannot leave a half-seeded account without its `formateur` role or audit trail.

#### Clarification 4 — Failure Behavior & Operator Recovery

- If either migrations or seeding fails inside `migrate`:
  - The `migrate` service exits with a non-zero exit code;
  - `api` must **not** start;
  - `worker` must **not** start;
  - The failure remains explicitly visible in Docker Compose service status and `migrate` container logs;
  - Zero fallback may start `api` or `worker` using owner-privileged credentials.
- **Expected recovery path:** Operator inspects `migrate` logs, fixes the root cause (configuration, migration, or database state), restores from a verified backup (`infra/scripts/restore-database.ps1`) only if explicitly required by operator judgment, and re-runs Compose startup. No automatic destructive database reset or rollback is permitted.

#### Clarification 5 — Runtime Role Verification in the PG17 Test Harness

- The PostgreSQL 17 integration test harness (`services/api/test/global-setup.ts`, `services/api/test/test-env.ts`, and Layer 2/3 suites) must verify the **actual PostgreSQL session identity and enforced privileges** used by API and Worker connections — checking environment variable names alone is **not** sufficient proof.
- Required behavioral assertions once C2 is fully designed and implemented:
  - API connections authenticate as the non-owner Runtime Role (`current_user` / `session_user`);
  - Worker connections authenticate as the non-owner Runtime Role;
  - Neither runtime connection holds PostgreSQL `SUPERUSER` (`rolsuper = false`);
  - Neither runtime connection owns protected tables (`ai_run_outputs`, `ai_run_sources`, `audit_events`, `session_templates`, `session_template_versions`, etc.);
  - Runtime connections fail deterministically on prohibited owner-level operations, including `TRUNCATE` on protected provenance tables (`ai_run_outputs`, `ai_run_sources`).
- Exact PostgreSQL role attributes, grants, and full per-table privilege matrix remain deferred to subsequent C2 decisions.

---

### 5.3 Rejected Alternatives

- **Option 2 — Keep `migrate.js && seed.js && index.js` inside the `api` container with both `MIGRATION_DATABASE_URL` and runtime `DATABASE_URL` — REJECTED:** Even with distinct environment variable names, placing owner credentials inside the `api` container violates the container/credential boundary and enlarges the blast radius of an API process compromise. Consequently, `services/api/Dockerfile:42`'s current `CMD` (`migrate.js && seed.js && index.js`) **must** be updated during implementation so the `api` image/container starts only the API server while migrations and seeding execute in the dedicated `migrate` service.
- **Option 3 — Manual migrations via external CLI outside Compose startup — REJECTED as the default startup architecture:** Although technically compatible with runtime-only `api`/`worker` containers, relying on manual CLI execution shifts startup-order enforcement onto operators/developers and increases the risk of starting application services against an unmigrated schema. External CLI execution may remain an optional administrative tool in the future, but is not the accepted default Compose startup architecture.

---

### 5.4 Relationship to ADR-09 Decision 3 & Remaining Open C2 Decisions

- **Preserves ADR-09 Decision 3 (**Accepted — Closed**, untouched):** Directly establishes the container-level separation prerequisite identified in ADR-09 Decision 3 §3.3 so protected `ai_run_outputs` and `ai_run_sources` remain append-only and unreachable via runtime `TRUNCATE` or trigger-tampering. Does not reopen, weaken, or modify ADR-09 Decision 3 or ADR-10 Decisions 1–4.
- **Remaining open C2 decisions (not decided here):**
  1. PostgreSQL Runtime Role topology, naming, and attributes (shared runtime role vs. separate API/worker roles);
  2. Idempotent role/password provisioning across both fresh databases and existing upgraded `pgdata` volumes (with zero secrets in Git or SQL migrations);
  3. Exact per-table/sequence privilege matrix and PG17 `ipa_learner_reader` membership/interaction (`0012_grounded_retrieval_index.sql`, `learner-retrieval-repository.ts`);
  4. PG17 test-harness role strategy across Ticket 03–08 suites (`global-setup.ts`, `test-env.ts`);
  5. `infra/scripts/restore-database.ps1` grant re-assertion after `--no-owner` restore and local developer workflow (`npm run dev:api` / `.env.example`).
- **Documentation-only boundary:** No `docker-compose.yml`, `Dockerfile`, `.env.example`, script, migration, application code, or test harness change is implemented or tested by this decision record.

---

## Decision 6 — Separate API and Worker Runtime Roles (Readiness Audit Condition C2 — Decision 2)

- **Status:** **Accepted — Closed** (2026-12-02)
- **Readiness Audit Condition:** **C2 — Decision 2 Accepted & Closed** *(three-role topology and PostgreSQL runtime role attributes finalized)*. **Condition C2 overall remains open** pending **C2 Decisions 3–6** (password provisioning/sync, exact table/sequence grants & `ipa_learner_reader` membership, PG17 test-harness connection wiring, and restore/local-dev wiring). *(ADR-09 Decision 3, ADR-10 Decisions 1–5, and C2 Decision 1 remain **Accepted — Closed** and untouched; C3 and C4 remain open.)*
- **Adopted Direction:** **Option 2 — Two Separate Non-Owner Runtime Roles (`ipa_api` and `ipa_worker`) Alongside the Migration Owner Role, Bound by Six Mandatory Clarifications.**

**Rationale:** Deliberately prioritizes stronger service-level least-privilege isolation over the operational simplicity of a single shared Runtime Role. Separating `ipa_api` (HTTP/application operations) from `ipa_worker` (background job execution and trusted AI provenance/index persistence) narrows the blast radius of an API compromise without reopening the dedicated `migrate` container boundary established in C2 Decision 1 or weakening ADR-09 Decision 3's immutability guarantees.

---

### 6.1 Accepted Three-Role Topology

| Role | Used By | Trust Boundary |
|---|---|---|
| **Owner Role** | Dedicated one-shot `migrate` service only (C2 Decision 1) | Privileged schema ownership, migrations, and idempotent seeding |
| **`ipa_api`** | API container only | Least-privilege HTTP/application database operations |
| **`ipa_worker`** | Worker container only | Least-privilege background processing, retrieval indexing, and provenance persistence |

**Mandatory separation requirements:**
- `api` and `worker` must use **separate database credentials**, **separate environment variables**, **independent connection pools**, and **independent runtime connection verification**.
- Neither `ipa_api` nor `ipa_worker` may receive Owner Role privileges.
- The dedicated `migrate` service remains governed strictly by C2 Decision 1 (ADR-10 Decision 5).

---

### 6.2 Six Mandatory Binding Clarifications

#### Clarification 1 — Exact Runtime Role Attributes

Both `ipa_api` and `ipa_worker` must be provisioned with the exact PostgreSQL attributes:
- `LOGIN`
- `NOSUPERUSER`
- `NOCREATEDB`
- `NOCREATEROLE`
- `NOINHERIT`
- `NOBYPASSRLS`

Neither runtime role may own application tables, schemas, sequences, or protected provenance objects, nor disable/bypass immutability triggers or acquire owner-level capabilities. `NOINHERIT` is **not** treated as sufficient protection by itself — explicit role membership and `SET ROLE` semantics are finalized separately in **C2 Decision 4**.

#### Clarification 2 — No Table Ownership or Owner-Level Capabilities

Neither `ipa_api` nor `ipa_worker` may:
- Own application tables or protected provenance tables (`ai_run_outputs`, `ai_run_sources`, `audit_events`, `session_templates`, `session_template_versions`, etc.);
- Own protected sequences or schemas (including schema `public`);
- Create or alter database roles;
- Alter schemas or disable/drop protective triggers;
- Execute prohibited owner-level operations, including `TRUNCATE` on protected provenance tables.

The migration Owner Role remains strictly isolated to the dedicated `migrate` service (C2 Decision 1).

#### Clarification 3 — API Provenance Write Restrictions

- `ipa_api` must **not** receive write privileges on provenance or index-storage tables — specifically `ai_run_outputs`, `ai_run_sources`, and `source_chunks` — unless repository inspection proves a concrete, necessary API code path that cannot remain Worker-owned.
- **Architectural default:** Provenance creation/persistence (`ai_run_outputs`, `ai_run_sources`) and chunk indexing (`source_chunks`) are Worker (`ipa_worker`) responsibilities.
- **Verified current codebase baseline (read-only inspection):**
  - `services/api/src/services/ai-runs-service.ts` (`lines 449-455, 529-545`) performs `SELECT`-only reads on `ai_run_outputs` and `ai_run_sources`;
  - `services/api/src/services/ai-worker-service.ts` (`lines 797, 1243, 1285`) performs all `INSERT` operations into `ai_run_outputs` and `ai_run_sources`;
  - `services/api/src/repositories/source-index-repository.ts` (invoked from Worker indexing execution via `source-indexing-service.ts`) performs all writes to `source_chunks`, whereas API retrieval reads `source_chunks`.
- If any future or existing API path genuinely requires a write privilege on these tables, it must document: (1) exact code path, (2) exact operation, (3) why the operation cannot remain Worker-owned, and (4) the narrowest privilege required. Never grant broad write access merely for convenience or because the legacy stack used one shared credential.
- Exact table/sequence grants are deferred to **C2 Decision 4**.

#### Clarification 4 — Worker Least Privilege

- `ipa_worker` receives strictly the minimum privileges justified by actual Worker background-job and repository code paths across AI runs, background jobs, outbox records, checkpoints, events, provenance, retrieval sources, curriculum reads, and plan-version persistence.
- `ipa_worker` must **not** receive Owner privileges or unrestricted table-level DML merely because it executes background jobs.
- Exact per-table `SELECT` / `INSERT` / `UPDATE` / `DELETE` grants are audited against actual Worker repositories and finalized in **C2 Decision 4**.

#### Clarification 5 — `ipa_learner_reader` Membership

- Do **not** automatically grant `ipa_learner_reader` membership to both `ipa_api` and `ipa_worker`.
- Preserve the intended PostgreSQL 17 explicit-activation membership pattern:
  `GRANT ipa_learner_reader TO <runtime_role> WITH INHERIT FALSE, SET TRUE`
- **Verified current codebase baseline (`services/api/src/repositories/learner-retrieval-repository.ts:64-96`, `services/api/src/services/learner-retrieval-service.ts`):** `LearnerRetrievalRepository` executes `SET LOCAL ROLE ipa_learner_reader` inside a `READ ONLY` transaction querying `learner_eligible_source_chunks`; currently it is invoked only by `learner-retrieval-service.ts` (with zero learner HTTP routes in Ticket 07/08).
- **C2 Decision 4** must explicitly inspect and settle: (a) which runtime role(s) actually execute learner retrieval queries, (b) whether explicit `SET LOCAL ROLE` remains required, and (c) that existing learner isolation and view/privilege boundaries stay intact — without assuming `NOINHERIT` or role membership alone produces the intended access behavior.

#### Clarification 6 — Independent PG17 Runtime Verification

- The PostgreSQL 17 test harness must verify `ipa_api` and `ipa_worker` identities and enforced privileges **independently** (never through one shared connection and never by checking environment variable names alone):
  - API connections verify `current_user = 'ipa_api'`;
  - Worker connections verify `current_user = 'ipa_worker'`;
  - Both roles verify `rolsuper = false`;
  - Neither role owns protected tables or schemas;
  - Neither role can execute `TRUNCATE` on `ai_run_outputs` or `ai_run_sources`;
  - Neither role can disable, drop, or bypass immutability triggers.
- Detailed dual-pool test-harness wiring (including how existing Ticket 03–07 tests and in-process Worker helpers connect) is deferred to **C2 Decision 5**.

---

### 6.3 Rejected Alternative

- **Option 1 — One Shared Non-Owner Runtime Role (`ipa_runtime`) — REJECTED:** Although a shared Runtime Role would simplify `.env`, restore scripts, migration grants, and in-process Worker test harnesses, it collapses API and Worker into one database authority, weakening service isolation and widening the blast radius of an API compromise. The project explicitly selects separate `ipa_api` and `ipa_worker` roles to enforce distinct least-privilege boundaries. Do not reopen this alternative unless the project owner explicitly requests a new architectural review.

---

### 6.4 Relationship to Upstream Decisions & Remaining Open C2 Decisions

- **Preserves all accepted decisions (zero conflicts detected):**
  - **ADR-09 Decision 3** remains **Accepted — Closed** and untouched (`ai_run_outputs` / `ai_run_sources` immutability, checkpoint/event immutability, runtime `TRUNCATE` denial, and Owner-vs-Runtime boundary preserved intact).
  - **ADR-10 Decisions 1–5** and **C2 Decision 1** remain **Accepted — Closed** and untouched.
- **Explicit separation — remaining open C2 decisions requiring approval:**
  - **C2 Decision 3 *(Open)*:** Idempotent role & password provisioning/synchronization across fresh databases and existing upgraded `pgdata` volumes (zero secrets in Git or SQL migrations).
  - **C2 Decision 4 *(Open)*:** Exact per-table/sequence grant & privilege matrix for `ipa_api` and `ipa_worker`, plus exact `ipa_learner_reader` membership assignment.
  - **C2 Decision 5 *(Open)*:** PG17 test-harness dual-role connection wiring (`global-setup.ts`, `test-env.ts`, Ticket 03–08 suites).
  - **C2 Decision 6 *(Open)*:** Backup/restore (`infra/scripts/restore-database.ps1` post-`--no-owner` grant re-assertion) and local development workflow (`.env.example`, `npm run dev:api` / `dev:worker`).
- **Documentation-only boundary:** No PostgreSQL role, grant, migration, Docker, Dockerfile, `.env.example`, script, application, or test-harness change is implemented or tested by this decision record.

---

## Decision 7 — Runtime Role & Password Provisioning (Readiness Audit Condition C2 — Decision 3)

- **Status:** **Accepted — Closed** (2026-12-02)
- **Readiness Audit Condition:** **C2 — Decision 3 Accepted & Closed** *(declarative role definition + idempotent runtime credential provisioning finalized)*. **Condition C2 overall remains open** pending **C2 Decisions 4–6** (exact table/sequence privilege matrix & `ipa_learner_reader` membership, PG17 dual-role test-harness connection wiring, and backup/restore grant re-assertion & local dev workflow). *(ADR-09 Decision 3, ADR-10 Decisions 1–6, and C2 Decisions 1–2 remain **Accepted — Closed** and untouched; C3 and C4 remain open.)*
- **Adopted Direction:** **Option 1 — Two-Part Declarative + Idempotent Synchronization (Migration `0013` Declarative `NOLOGIN` Role/Grant Definition + Dedicated `provision-roles` Step Inside the `migrate` Service), Bound by Seven Mandatory Clarifications.**

**Rationale:** Separates Git-tracked SQL schema/role structure from runtime secrets so zero passwords ever enter SQL migrations or version control, while providing one uniform, repeatable, non-destructive provisioning and rotation path that works identically on brand-new databases, existing upgraded `pgdata` volumes, and intentional password rotations without manual DBA intervention.

---

### 7.1 Two-Part Provisioning Architecture

#### Part A — Declarative Role Definition Through Migration `0013`

Migration `0013` ensures that:
- `ipa_api` and `ipa_worker` exist (idempotent `IF NOT EXISTS` creation safe for both fresh database initialization and existing upgraded PostgreSQL volumes).
- Both roles receive the exact non-owner security attributes accepted in C2 Decision 2 (with `LOGIN` explicitly **not** enabled by SQL migration):
  - `NOLOGIN` *(remains disabled until credential synchronization succeeds in Part B)*
  - `NOSUPERUSER`
  - `NOCREATEDB`
  - `NOCREATEROLE`
  - `NOINHERIT`
  - `NOBYPASSRLS`
- **Zero passwords or password hashes** are embedded in SQL migration files.
- Migration `0013` applies the declarative role grants and database privilege structure, subject to the exact per-table/sequence privilege matrix and `ipa_learner_reader` membership finalized in **C2 Decision 4**.

#### Part B — Idempotent Credential Synchronization Through `provision-roles`

A dedicated `provision-roles` step executes inside the one-shot `migrate` container (C2 Decision 1), using its Owner-level provisioning authority on every startup of the `migrate` service:
- Reads the dedicated API (`ipa_api`) and Worker (`ipa_worker`) passwords from their respective distinct environment variables.
- Validates and synchronizes credentials independently for `ipa_api` and `ipa_worker`.
- Enables `LOGIN` on each role **only** after its required credential validation and synchronization have succeeded.
- Operates identically across fresh databases, existing upgraded `pgdata` volumes, and intentional password rotations.
- Is strictly idempotent: repeated execution with unchanged configuration leaves both roles in the same valid state.
- Preserves C2 Decision 1 & 2 credential isolation: `api` and `worker` containers continue receiving only their own individual runtime credentials and never Owner credentials.

---

### 7.2 Seven Binding Security & Operational Clarifications

#### Clarification 1 — Secret Confidentiality

- Never print passwords or password hashes in application logs, migration logs, `provision-roles` output, or error messages.
- Never pass passwords as command-line arguments.
- Never commit passwords or password hashes to Git.
- Never embed credentials in SQL migration files.
- Keep credential values out of generated diagnostic output and `audit_events` records.
- Use the existing `.env` / environment-variable secret configuration boundary; do not introduce a new secret-management platform as part of this decision.

#### Clarification 2 — Validate Credentials Before Enabling Login

- Validate the presence and acceptability of **both** dedicated runtime password environment variables before enabling either `ipa_api` or `ipa_worker`.
- Never silently substitute empty, default, hardcoded, or shared credentials.
- Never enable `LOGIN` for a role whose credential synchronization has not succeeded.
- **Expected failure behavior on missing or invalid configuration:** Validation fails fast inside `provision-roles` before any role credential mutation or `LOGIN` enablement occurs, returning a non-zero exit code with a clear secret-free remediation message naming only the missing/invalid configuration requirement.

#### Clarification 3 — Fail Closed

If `provision-roles` fails for any reason:
- The `migrate` service exits with a non-zero exit code;
- The Docker Compose `service_completed_successfully` dependency chain prevents both `api` and `worker` from starting;
- Runtime roles must not be left in a newly enabled (`LOGIN`) but unprovisioned or misprovisioned state;
- Existing valid credentials must never be replaced by empty or invalid values;
- The operator receives an actionable remediation message containing zero secret values.
- *(Honest engineering boundary: this specification does not claim that every possible PostgreSQL failure can be rolled back automatically unless the implementation explicitly proves transactional behavior for that failure class.)*

#### Clarification 4 — Strict Owner / Runtime Separation

- Only the dedicated one-shot `migrate` service may receive Owner credentials.
- `ipa_api` and `ipa_worker` must never receive Owner credentials.
- Neither runtime role may ever receive `CREATEROLE`, `SUPERUSER`, schema-owner, or other Owner-level capabilities.
- Credential synchronization must strictly preserve the three-role topology accepted in C2 Decision 2.

#### Clarification 5 — Independent Runtime Credentials

- `ipa_api` and `ipa_worker` must use **distinct environment variables** and **distinct passwords**.
- API must authenticate exclusively as `ipa_api`; Worker must authenticate exclusively as `ipa_worker`.
- Zero shared runtime password or cross-role credential fallback is permitted.
- Separate connection pools and independent runtime identity verification remain mandatory (C2 Decision 2 Clarification 6).

#### Clarification 6 — Idempotent Synchronization & Password Rotation

- Running `provision-roles` repeatedly with unchanged environment credentials is safe and non-destructive.
- Rotating the API password updates **only** `ipa_api`; rotating the Worker password updates **only** `ipa_worker`.
- Password rotation never requires destructive volume deletion, database reset, or manual DBA intervention.
- A failed rotation must fail visibly (non-zero exit, blocking runtime startup) and never report successful provisioning.
- Existing upgraded `pgdata` volumes follow the exact same provisioning path as fresh volumes.
- **Operational rotation workflow:** Update the target runtime credential in `.env` and restart the Compose stack so the one-shot `migrate` service runs `provision-roles` to synchronize the rotated password before the `api` and `worker` containers start/recreate using the synchronized credentials.

#### Clarification 7 — Startup Ordering

The mandatory Compose startup dependency chain is:
1. PostgreSQL becomes healthy (`service_healthy`).
2. The dedicated `migrate` service completes SQL migrations (`migrate.js`).
3. `provision-roles` completes successfully inside the `migrate` service *(alongside idempotent seeding per C2 Decision 1)*.
4. The `migrate` service exits with status `0`.
5. `api` and `worker` start via `depends_on: { migrate: { condition: service_completed_successfully } }`, authenticating with their independent runtime credentials (`ipa_api` and `ipa_worker`).

Any migration, seeding, or provisioning failure must prevent `api` and `worker` startup. Owner-level provisioning must never be moved into API or Worker entrypoints.

---

### 7.3 Rejected Alternatives

- **Option 2 — `docker-entrypoint-initdb.d/` Init Script + Manual Provisioning Runbook — REJECTED:** PostgreSQL initialization scripts run only on an empty `pgdata` volume. Existing upgraded `pgdata` volumes and subsequent password rotations would require a separate manual `psql` runbook, creating operational inconsistency and drift across deployments.
- **Option 3 — Manual DBA / Operator Provisioning Outside Compose — REJECTED:** Makes fresh setup, upgrades, recovery, and password rotation dependent on manual server intervention, weakening deployment reproducibility and increasing configuration-error risk on local Windows Server LAN deployments.

Option 1 provides a single repeatable, idempotent provisioning path across fresh installs, upgraded volumes, and password rotations.

---

### 7.4 Explicit Boundaries & Preserved Upstream Decisions

- **Preserves all previously accepted decisions (zero reopenings or modifications):**
  - **ADR-09 Decision 3** remains **Accepted — Closed**.
  - **ADR-10 Decisions 1–6** (including **C2 Decision 1** and **C2 Decision 2**) remain **Accepted — Closed**.
- **Remaining open C2 decisions (NOT resolved here):**
  - **C2 Decision 4 *(Open)*:** Exact per-table and per-sequence privilege matrix for `ipa_api` and `ipa_worker`, including exact `ipa_learner_reader` membership assignment.
  - **C2 Decision 5 *(Open)*:** PostgreSQL 17 dual-role test-harness connection wiring (`global-setup.ts`, `test-env.ts`, Ticket 03–08 suites).
  - **C2 Decision 6 *(Open)*:** Backup/restore (`infra/scripts/restore-database.ps1` post-`--no-owner` grant re-assertion) and local developer workflow (`.env.example`, `npm run dev:api` / `dev:worker`).
- **Architectural-record boundary:** This decision records the accepted provisioning architecture only; runtime role provisioning, password synchronization, and password rotation are **not** yet implemented or tested.

---

## Decision 8 — PostgreSQL Runtime Privilege Model (Readiness Audit Condition C2 — Decision 4)

### Part 1 — Strict Per-Table Deny-by-Default Privilege Matrix

- **Status:** **Accepted — Closed** (2026-12-02)
- **Readiness Audit Condition:** **C2 — Decision 4, Part 1 Accepted & Closed** *(per-table privilege philosophy and verified baseline matrices for `ipa_api` and `ipa_worker` finalized)*. **C2 Decision 4, Part 2** (exact sequence privilege grants and `ipa_learner_reader` role membership assignment), **C2 Decision 5** (PG17 dual-role test-harness connection wiring), and **C2 Decision 6** (backup/restore grant re-assertion & local dev workflow) remain **open**. *(ADR-09 Decision 3, ADR-10 Decisions 1–7, and C2 Decisions 1–3 remain **Accepted — Closed** and untouched; C3 and C4 remain open.)*
- **Adopted Direction:** **Option 1 — Strict Per-Table Deny-by-Default Privilege Matrix, Bound by Eight Mandatory Clarifications.**

**Governing principle:**
> Every runtime privilege must be justified by an actual, verified SQL operation in the corresponding API or Worker code path. No privilege is granted merely because it is convenient, conventional, or shared by a broad table category.

**Core migration-architecture mandates:**
- Explicitly revoke unintended default privileges for newly created objects via `ALTER DEFAULT PRIVILEGES ... REVOKE ALL` under the relevant migration/object-owner roles.
- Explicitly audit and revoke inappropriate existing grants on already-created tables and sequences (default-privilege statements alone never remove pre-existing grants).
- Grant strictly the exact verified SQL verbs required by each runtime role (`ipa_api` and `ipa_worker`).
- Never grant `TRUNCATE`, `TRIGGER`, or `REFERENCES` on application tables to either runtime role.
- Never grant table, schema, sequence, or protected provenance object ownership to either runtime role.
- Keep all Owner-level operations exclusively inside the dedicated one-shot `migrate` service (C2 Decision 1).

---

#### 8.1 API Role (`ipa_api`) — Complete 33-Table Accepted Privilege Matrix *(C2 Conflict 3 Accepted — Closed — Option A, 2026-12-04)*

*All 32 application tables (30 existing in `0001`–`0012` + 2 planned Ticket 08 tables in `0013`) plus Owner-only `schema_migrations` = 33 tables total. `TRUNCATE`, `TRIGGER`, `REFERENCES`, DDL, and ownership remain denied on all 33 tables; zero blanket `GRANT ... ON ALL TABLES` runtime grants.*

| # | Table | Migration | Allowed `ipa_api` Privileges | Architectural Justification & Verified SQL Paths |
|---|---|---|---|---|
| 1 | `users` | `0001` | `SELECT` | Login & session lookup (`auth-service.ts:28`); seeding runs as Owner in `migrate` |
| 2 | `roles` | `0001` | `SELECT` | RBAC lookup (`auth-service.ts:38`) |
| 3 | `user_roles` | `0001` | `SELECT` | RBAC lookup (`auth-service.ts:37`) |
| 4 | `subjects` | `0001` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | Subject CRUD and empty-subject deletion (`subjects-service.ts:87-296`) |
| 5 | `audit_events` | `0001` | `SELECT`, `INSERT` *(Micro-Decision 1.1)* | Read and append audit events (`audit-service.ts:16`); guarded by `audit_events_append_only` (`0001`) |
| 6 | `source_documents` | `0002` | `SELECT`, `INSERT`, `UPDATE` | Official source upload & pointer management (`curriculum-service.ts`; zero `DELETE`) |
| 7 | `source_document_versions` | `0002` | `SELECT`, `INSERT`, `UPDATE (parser_version, page_count, extraction_status, extracted_at, updated_at)` *(Micro-Decision 1.3; column-level `UPDATE` only; zero table-level `UPDATE`)* | Source version upload/history & extraction metadata update (`curriculum-service.ts:640-648`); preserves `source_document_versions_immutability` (`0009`) |
| 8 | `curriculum_versions` | `0002` | `SELECT`, `INSERT`, `UPDATE` | Curriculum version lifecycle (`curriculum-service.ts`; zero `DELETE`); guarded by `curriculum_versions_immutability` (`0009`) |
| 9 | `curriculum_version_sources` | `0009` | `SELECT`, `INSERT` | Version source manifest reads/inserts (`curriculum-service.ts:627,926`; zero `UPDATE`/`DELETE`) |
| 10 | `modules` | `0002` | `SELECT`, `INSERT`, `DELETE` | Draft rebuild (`curriculum-service.ts:386,399`; zero `UPDATE`) & T08 C1 hierarchy read; guarded by planned `0013` `enforce_approved_modules_immutability` |
| 11 | `sequences` | `0002` | `SELECT`, `INSERT` *(zero `DELETE` — FK cascade from `modules` subject to PG17 empirical gate #1)* | Draft insert (`curriculum-service.ts:462`) & T08 C1 read; guarded by planned `0013` `enforce_approved_sequences_immutability` |
| 12 | `seances` | `0002` | `SELECT`, `INSERT` *(zero `DELETE` — FK cascade from `modules → sequences` subject to PG17 empirical gate #1)* | Draft insert (`curriculum-service.ts:498`) & T08 C1 read; guarded by planned `0013` `enforce_approved_seances_immutability` |
| 13 | `competencies` | `0002` | `SELECT`, `INSERT`, `DELETE` | Draft rebuild (`curriculum-service.ts:387,518`; zero `UPDATE`) & T08 validation read |
| 14 | `evaluation_criteria` | `0002` | `SELECT`, `INSERT`, `DELETE` | Draft rebuild (`curriculum-service.ts:388,533`; zero `UPDATE`) & T08 validation read |
| 15 | `curriculum_source_links` | `0002` | `SELECT`, `INSERT`, `DELETE` | Draft rebuild (`curriculum-service.ts:384,549,948`; zero `UPDATE`) |
| 16 | `curriculum_issues` | `0002` | `SELECT`, `INSERT`, `UPDATE` | Extraction review & issue resolution (`curriculum-service.ts`, `subjects-service.ts:236`; zero `DELETE`) |
| 17 | `curriculum_corrections` | `0003` | `SELECT`, `INSERT` | Correction ledger (`curriculum-service.ts:802,1516`; zero `UPDATE`/`DELETE`) |
| 18 | `instructor_amendments` | `0009` | `SELECT`, `INSERT`, `UPDATE` | Formateur enrichment lifecycle (`amendment-service.ts`; zero `DELETE`); guarded by `0009`/`0010` triggers |
| 19 | `amendment_version_compatibilities` | `0009` | `SELECT`, `INSERT`, `UPDATE` | Version compatibility lifecycle (`amendment-service.ts:904-1043`; zero `DELETE`); guarded by `0009` trigger |
| 20 | `curriculum_re_review_flags` | `0009` | `SELECT`, `INSERT`, `UPDATE` | Re-review flag creation/resolution (`curriculum-service.ts`, `amendment-service.ts`, extended in T08; zero `DELETE`) |
| 21 | `ai_runtime_settings` | `0011` | `SELECT`, `INSERT`, `UPDATE` | AI Kill Switch read/update (`ai-status-service.ts:155-195`; zero `DELETE`) |
| 22 | `ai_runs` | `0011` | `SELECT`, `INSERT`, `UPDATE` | Enqueue, inspect, cancel, retry AI runs (`ai-runs-service.ts`, `source-indexing-service.ts:226,270`; zero `DELETE`) |
| 23 | `ai_run_checkpoints` | `0011` | `SELECT` | Read AI run checkpoints (`ai-runs-service.ts:548`) |
| 24 | `ai_run_events` | `0011` | `SELECT`, `INSERT` *(Micro-Decision 1.1)* | Read and append AI run events (`ai-runs-service.ts:212,358,553`, `source-indexing-service.ts:328`) |
| 25 | `ai_run_sources` | `0011` | `SELECT` | Read verified AI source provenance (`ai-runs-service.ts:453,534`) |
| 26 | `ai_run_outputs` | `0011` | `SELECT` | Read AI run outputs, provenance & T08 drift baseline (`ai-runs-service.ts:543`) |
| 27 | `background_jobs` | `0011` | `SELECT`, `INSERT` | Create and inspect background job records (`ai-runs-service.ts:183,329`, `source-indexing-service.ts:299`; zero `UPDATE`/`DELETE`) |
| 28 | `job_outbox` | `0011` | `SELECT`, `INSERT`, `UPDATE` | Read, enqueue, and best-effort publish outbox records through verified API paths (zero `DELETE`) |
| 29 | `source_index_manifests` | `0012` | `SELECT`, `INSERT (subject_id)`, `UPDATE (status, last_error, updated_at)` *(column-level `INSERT` & `UPDATE` only; zero table-level `INSERT`/`UPDATE`; C2 Conflict 2 Accepted — Option A1, 2026-12-04)* | Read manifest state, initialize subject manifest (`ensureManifestForSubject`), and persist `indexed → reembed_required` mismatch flag (`markManifestReembedRequired`) under mandatory DB state-transition protection |
| 30 | `source_chunks` | `0012` | `SELECT` | Read indexed source chunks (`formateur-retrieval-repository.ts`) |
| 31 | `session_templates` | `0013` *(T08)* | `SELECT`, `INSERT`, `UPDATE` | Create/update templates and `FOR UPDATE` serialization (zero `DELETE`); guarded by `enforce_session_template_integrity` |
| 32 | `session_template_versions` | `0013` *(T08)* | `SELECT`, `INSERT`, `UPDATE` | Manual/clone draft, `PATCH`, submit-review, revalidate, approve, reject, archive (zero `DELETE`); guarded by `0013` lifecycle & superseding triggers |
| 33 | `schema_migrations` | `migrate.ts` | **DENIED** | Migration Owner **only** |

**Database, Schema & Non-Table Privileges (Accepted — C2 Conflict 3 Option A & G1, 2026-12-04):**
- **Database `CONNECT`:** Revoked from `PUBLIC` (`has_database_privilege('public', db, 'CONNECT') = false`); granted explicitly to `v_verified_migration_owner`, `ipa_api`, `ipa_worker`, and `ipa_learner_reader` (`NOLOGIN`, preserved from `0012:59`) in production, plus directly to test-only **`ipa_t8_learner_test`** on the **isolated test database only** (absent in production).
- **Database `TEMP` & `CREATE` (Micro-Decision 1.4):** Explicitly revoked from `PUBLIC`, `ipa_api`, `ipa_worker`, `ipa_lock_helper_owner`, `ipa_learner_view_owner`, `ipa_learner_reader`, and test-only `ipa_t8_learner_test` (Migration Owner retains database-owner privileges).
- **Schema `public` (Approved G1 Policy):** `PUBLIC USAGE` preserved (`has_schema_privilege('public', 'public', 'USAGE') = true`); `PUBLIC CREATE` and non-owner `CREATE` revoked (`false`); grants zero additional object-level privileges.
- **Schema `ipa_internal` (Approved G1 Policy):** Both `PUBLIC USAGE` and `PUBLIC CREATE` revoked (`false`); `USAGE` granted strictly to `ipa_lock_helper_owner`, `ipa_api`, and `ipa_worker`; `CREATE` revoked from all non-owner roles (granted transiently to `ipa_lock_helper_owner` only during `ALTER FUNCTION ... OWNER TO` and immediately revoked in the same transaction).
- **View `public.learner_eligible_source_chunks`:** Owned by `ipa_learner_view_owner` (`security_barrier = true, security_invoker = false`); `SELECT` granted strictly to `ipa_learner_reader` (`REVOKE ALL FROM PUBLIC`; zero access for `ipa_api` and `ipa_worker`).
- **Functions in `ipa_internal`:** Owned by `ipa_lock_helper_owner` (`SECURITY DEFINER`, `SET search_path = pg_catalog, pg_temp`, `REVOKE ALL FROM PUBLIC`); `EXECUTE` strictly `lock_and_verify_plan_stage5_context(...)` → `ipa_worker` only, `assert_curriculum_version_approved_for_share(uuid)` → `ipa_api, ipa_worker` only.
- **Closed `pg_auth_members` allowlist:** Only `(ipa_lock_helper_owner, v_verified_migration_owner)`, `(ipa_learner_view_owner, v_verified_migration_owner)`, and test-harness-only `(ipa_learner_reader, ipa_t8_learner_test)` — all with exact **`INHERIT FALSE, SET TRUE, ADMIN FALSE`**. Zero memberships for `ipa_api`, `ipa_worker`, `ipa_lock_helper_owner`, `ipa_learner_view_owner`, or `ipa_learner_reader`.

**Binding restrictions for `ipa_api`:**
1. `ipa_api` must **not** receive `INSERT`, `UPDATE`, or `DELETE` privileges on `ai_run_outputs`, `ai_run_sources`, `ai_run_checkpoints`, or `source_chunks`.
2. AI provenance and source-index persistence remain Worker-owned, subject to exact verified repository operations and existing immutable-provenance protections (ADR-09 Decision 3).
3. The API privileges on `source_index_manifests` (`INSERT (subject_id)` via `source-indexing-service.ts:266` `ensureManifestForSubject` and `UPDATE (status, last_error, updated_at)` via `markManifestReembedRequired` in `source-index-repository.ts:612-630`, called from `source-indexing-service.ts:178`, `formateur-retrieval-service.ts:145`, and `learner-retrieval-service.ts:104`) and `job_outbox` (`UPDATE` via best-effort `publishPendingOutboxBatch` in `ai-runs-service.ts:247,390` and `ai-routes.ts:64,192`) are explicit, narrowly scoped exceptions supported by the inspected API code paths.
   - **C2 Conflict 2 Resolution — Option A1 (Accepted — Closed, 2026-12-04):** On `public.source_index_manifests`, `ipa_api` holds strictly table-level `SELECT`, column-level `INSERT (subject_id)` only, and column-level `UPDATE (status, last_error, updated_at)` only — with **no** table-level `INSERT`, **no** table-level `UPDATE`, and **no** `DELETE`, `TRUNCATE`, `TRIGGER`, or `REFERENCES`. Two database-level safeguards are mandatory (never replaced by application-only validation) while leaving `0012`'s `source_index_manifests_activation_fence` untouched: (a) `source_index_manifests_api_update_guard` (`BEFORE UPDATE`, `SECURITY INVOKER`, `SET search_path = pg_catalog, pg_temp`, checking `pg_catalog.current_user = 'ipa_api'`, permitting only `OLD.status = 'indexed' AND NEW.status = 'reembed_required' AND OLD.active_generation > 0`, rejecting any other API update including metadata-only updates with SQLSTATE `IP510`, and never blocking `ipa_worker` lifecycle operations); and (b) `source_index_manifests_indexed_requires_gen_chk` (`CHECK (status <> 'indexed' OR active_generation > 0)`, verifying 0 violating existing rows before adding and failing closed if any exist).
   - **Mandatory narrow repository prerequisite (approved future implementation change — NOT yet implemented):** Inspection of `node_modules/drizzle-orm/pg-core/dialect.js:356-401` (`PgDialect.buildInsertQuery`) confirmed Drizzle's `.insert(sourceIndexManifests).values({ subjectId }).onConflictDoNothing({ target: sourceIndexManifests.subjectId })` emits all 23 column identifiers with `DEFAULT`, which PostgreSQL 17 rejects with `42501` under column-level `INSERT (subject_id)`. During implementation, replace only `ensureManifestForSubject`'s Drizzle insert (`services/api/src/repositories/source-index-repository.ts:89-92`) with parameterized explicit-column `db.execute(sql\`INSERT INTO public.source_index_manifests (subject_id) VALUES (...) ON CONFLICT (subject_id) DO NOTHING\`)` (zero string interpolation of untrusted values), preserving exact behavior, conflict target, subsequent `SELECT`, return shape, and callers. This is one narrowly scoped ORM compatibility prerequisite, not a broader Ticket 07 refactor.
4. Do not silently expand these privileges to other tables or verbs.
5. If subsequent implementation inspection disproves a listed API requirement, the implementation must not blindly apply an obsolete grant; it must document the discrepancy and obtain an explicit architectural decision before changing the accepted matrix.

---

#### 8.2 Worker Role (`ipa_worker`) — Complete 33-Table Accepted Privilege Matrix *(C2 Conflict 3 Accepted — Closed — Option A, 2026-12-04)*

*Covers all 32 application tables + Owner-only `schema_migrations` = 33 tables total. `TRUNCATE`, `TRIGGER`, `REFERENCES`, DDL, and ownership remain denied on all 33 tables; zero blanket `GRANT ... ON ALL TABLES` runtime grants.*

| # | Table | Migration | Allowed `ipa_worker` Privileges | Architectural Justification & Verified SQL Paths |
|---|---|---|---|---|
| 1 | `users` | `0001` | **DENIED** | Worker strictly excluded (ADR-10 §8.2 #1) |
| 2 | `roles` | `0001` | **DENIED** | Worker strictly excluded |
| 3 | `user_roles` | `0001` | **DENIED** | Worker strictly excluded |
| 4 | `subjects` | `0001` | `SELECT` *(C2 Conflict 1 Accepted, 2026-12-04)* | Read-only direct Worker access; Stage 5 `FOR SHARE` exclusively inside `ipa_internal.lock_and_verify_plan_stage5_context(...)` |
| 5 | `audit_events` | `0001` | **`INSERT` only** *(tightened from `SELECT, INSERT` by C2 Conflict 3 Accepted — Micro-Decision 1.1, 2026-12-04)* | Append Worker lifecycle audit events via `logAuditEvent` (`ai-worker-service.ts:322,861,990,1356,1512`; zero `SELECT`) |
| 6 | `source_documents` | `0002` | `SELECT` | Grounding & indexing reads (`ai-worker-service.ts:519,599`, `source-indexing-service.ts:484`) |
| 7 | `source_document_versions` | `0002` | `SELECT` | Grounding & indexing reads (`ai-worker-service.ts:518,598`, `source-indexing-service.ts:482`) |
| 8 | `curriculum_versions` | `0002` | `SELECT` *(C2 Conflict 1 Accepted, 2026-12-04)* | Read-only direct Worker access; Stage 5 & trigger `FOR SHARE` exclusively inside `ipa_internal` helpers |
| 9 | `curriculum_version_sources` | `0009` | `SELECT` | Indexing, retrieval & T08 Stage 1/3 baseline availability (`source-indexing-service.ts:479`, `formateur-retrieval-repository.ts:151`) |
| 10 | `modules` | `0002` | `SELECT` | T08 Stage 1 structured baseline reads |
| 11 | `sequences` | `0002` | `SELECT` | T08 Stage 1 structured baseline reads |
| 12 | `seances` | `0002` | `SELECT` | T08 Stage 1 structured baseline reads |
| 13 | `competencies` | `0002` | `SELECT` | T08 Stage 1/3 official competency registry reads |
| 14 | `evaluation_criteria` | `0002` | `SELECT` | T08 Stage 1/3 official evaluation-criteria registry reads |
| 15 | `curriculum_source_links` | `0002` | `SELECT` | Grounding & T08 Stage 1 reads (`ai-worker-service.ts:534`) |
| 16 | `curriculum_issues` | `0002` | **DENIED** | Zero verified Worker SQL paths |
| 17 | `curriculum_corrections` | `0003` | **DENIED** | Zero verified Worker SQL paths |
| 18 | `instructor_amendments` | `0009` | `SELECT` *(C2 Conflict 1 Accepted, 2026-12-04)* | Read-only direct Worker access (`source-indexing-service.ts:496`, `formateur-retrieval-repository.ts:210`); Stage 5 `FOR SHARE` inside `ipa_internal` helper |
| 19 | `amendment_version_compatibilities` | `0009` | `SELECT` *(C2 Conflict 1 Accepted, 2026-12-04)* | Read-only direct Worker access (`formateur-retrieval-repository.ts:228`); Stage 5 `FOR SHARE` inside `ipa_internal` helper |
| 20 | `curriculum_re_review_flags` | `0009` | **DENIED** | Zero verified Worker SQL paths |
| 21 | `ai_runtime_settings` | `0011` | `SELECT` | Kill Switch check (`ai-worker-service.ts:95`) |
| 22 | `ai_runs` | `0011` | `SELECT`, `UPDATE` *(zero `INSERT`, zero `DELETE`)* | Claim, progress, complete, fail, retry (`ai-worker-service.ts`); Worker never creates runs |
| 23 | `ai_run_checkpoints` | `0011` | `SELECT`, `INSERT` | Read and persist background workflow checkpoints (`ai-worker-service.ts:1026,1108`, T08 Checkpoints #1/#2) |
| 24 | `ai_run_events` | `0011` | **`INSERT` only** *(tightened from `SELECT, INSERT` by C2 Conflict 3 Accepted — Micro-Decision 1.1, 2026-12-04)* | Append Worker events via bare `INSERT ... ON CONFLICT DO NOTHING` (10 call sites in `ai-worker-service.ts`, zero conflict target / `RETURNING`, zero `SELECT`; subject to PG17 empirical gate #2) |
| 25 | `ai_run_sources` | `0011` | `SELECT`, `INSERT` | Persist verified AI source provenance (`ai-worker-service.ts:1243`) + Stage 5 deferred completeness `SELECT` |
| 26 | `ai_run_outputs` | `0011` | `SELECT`, `INSERT` | Persist immutable epoch-scoped AI outputs (`ai-worker-service.ts:797,1285`, T08 Stage 5) + deferred completeness `SELECT` |
| 27 | `background_jobs` | `0011` | `SELECT`, `UPDATE` *(zero `INSERT`, zero `DELETE`)* | Claim, renew lease, reap, complete (`ai-worker-service.ts`); Worker never creates jobs |
| 28 | `job_outbox` | `0011` | `SELECT`, `INSERT`, `UPDATE` | Drain, publish, retry, reap outbox records (`ai-worker-service.ts`; zero `DELETE`) |
| 29 | `source_index_manifests` | `0012` | `SELECT`, `INSERT (subject_id)`, `UPDATE` *(Micro-Decision 1.2; column-level `INSERT (subject_id)` only; zero table-level `INSERT`; zero `DELETE`)* | Shared explicit-column `ensureManifestForSubject` (`source-index-repository.ts:85-92,130`) + Worker lease/indexing/activation/failure/reaper lifecycle updates (`0012` activation fence preserved; unaffected by API-only guard) |
| 30 | `source_chunks` | `0012` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | Manage source chunk indexing and replacement (`source-index-repository.ts`) + T08 Stage 2 retrieval; guarded by `0012` mutation & commit fences |
| 31 | `session_templates` | `0013` *(T08)* | `SELECT` *(tightened from `SELECT, UPDATE` by C2 Conflict 1 Accepted, 2026-12-04)* | Read template metadata; Stage 5 `FOR UPDATE` serialization exclusively inside `ipa_internal.lock_and_verify_plan_stage5_context(...)` |
| 32 | `session_template_versions` | `0013` *(T08)* | `SELECT`, `INSERT` *(zero `UPDATE`, zero `DELETE`)* | Read existing `MAX(version_number)` and persist new AI draft plan versions |
| 33 | `schema_migrations` | `migrate.ts` | **DENIED** | Worker strictly excluded (ADR-10 §8.2 #1) |

**Binding restrictions for `ipa_worker`:**
1. `ipa_worker` must receive **zero access** to `users`, `roles`, `user_roles`, and `schema_migrations`.
2. `ipa_worker` must **not** receive `TRUNCATE`, `TRIGGER`, or `REFERENCES` privileges.
3. **C2 Conflict 1 Resolution — Option B Revised (Accepted — Closed, 2026-12-04):** Inspection of ADR-05, ADR-07, ADR-08 Decision 3, and `spec4.md` confirmed `ipa_worker` performs **zero** genuine `UPDATE` statements on `subjects`, `curriculum_versions`, `instructor_amendments`, `amendment_version_compatibilities`, or `session_templates`. Accordingly, `ipa_worker` holds strictly **`SELECT`-only** (zero table-level or column-level `UPDATE`) on all five tables, plus `USAGE` on `ipa_internal` and `EXECUTE` on `ipa_internal.lock_and_verify_plan_stage5_context(uuid, uuid, integer, uuid, uuid[])` and `ipa_internal.assert_curriculum_version_approved_for_share(uuid)` (`ipa_api` receives `USAGE` on `ipa_internal` and `EXECUTE` solely on `ipa_internal.assert_curriculum_version_approved_for_share(uuid)`).
   - **Dedicated internal helper-owner role (`ipa_lock_helper_owner`):** Provisioned with `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`; owns **only** the two `ipa_internal` functions (zero application tables, zero sequences, zero schemas, zero persistent DDL/`CREATE`, zero `TEMP`); neither `ipa_api` nor `ipa_worker` is a member of `ipa_lock_helper_owner`.
   - **Exact minimum privileges of `ipa_lock_helper_owner` (explicitly distinguished from `ipa_worker`):** `USAGE` on `public` and `ipa_internal` (`CREATE` on `ipa_internal` granted only transiently during `ALTER FUNCTION ... OWNER TO` and immediately revoked); column-level `SELECT` only (zero `UPDATE`) on `public.background_jobs (id, run_id, retry_epoch, job_type, status, lease_token, lease_expires_at)`, `public.ai_runs (id, workflow, subject_id, curriculum_version_id, session_template_id, requested_by, status, retry_epoch, input_refs_json)`, and `public.ai_run_checkpoints (run_id, retry_epoch, checkpoint_key, state_json)`; and column-level `SELECT` + narrow **`UPDATE (id)`** strictly for PostgreSQL 17 row-locking on `public.subjects (id, created_by)`, `public.curriculum_versions (id, subject_id, status)`, `public.instructor_amendments (id, subject_id, pinned_curriculum_version_id, lifecycle_status, superseded_by_id)`, `public.amendment_version_compatibilities (id, subject_id, amendment_id, curriculum_version_id, revoked_at)`, and `public.session_templates (id, subject_id, curriculum_version_id)`.
   - **Normalized `SECURITY DEFINER` hardening:** Both functions use canonical **`SET search_path = pg_catalog, pg_temp`** (`pg_temp` last), fully schema-qualified static SQL (zero dynamic SQL), `ALTER DEFAULT PRIVILEGES ... REVOKE ALL ON FUNCTIONS FROM PUBLIC`, and explicit `REVOKE ALL ON FUNCTION ... FROM PUBLIC`. Because `ipa_lock_helper_owner` is non-owner and `NOBYPASSRLS`, it does not bypass future RLS; any future RLS enabled on these tables must explicitly account for `current_user = ipa_lock_helper_owner` on `FOR SELECT` and `FOR UPDATE USING` policies.
   - **Resolved by C2 Conflict 3 (Accepted — Closed — Option A, 2026-12-04):** Database `TEMP` and `CREATE` privileges are explicitly revoked from `PUBLIC`, `ipa_api`, `ipa_worker`, `ipa_lock_helper_owner`, `ipa_learner_view_owner`, `ipa_learner_reader`, and test-only `ipa_t8_learner_test` (Micro-Decision 1.4).
   - **Implementation prerequisites preserved (not yet implemented):** (a) Stage 3 citation verifier `citationId → dedupeKey → aiRunSourceId` mapping in `citation-verifier.ts`, (b) exact Checkpoint #2 `source_references` JSONB path frozen across Node/Python/Migration `0013`, (c) Stage 5 Worker TX 1 rollback + fenced TX 2 implementation, and (d) review of existing `ai-worker-service.ts` lease-renewal/claim/commit paths against Stage 5's stronger `lease_expires_at > clock_timestamp()` and run-linkage checks.
4. `source_chunks` write access remains protected by existing database triggers and immutability/fencing boundaries (`0012_grounded_retrieval_index.sql`). `ipa_worker` must never be able to disable, drop, bypass, or replace those protections.
5. `ipa_worker` must not gain general unrestricted DML privileges merely because it performs background processing.
6. Do not grant access to additional tables unless actual repository operations prove that access is required and the discrepancy is explicitly reviewed.

---

#### 8.3 Eight Binding Clarifications

##### Clarification 1 — Audit Actual SQL Operations

The privilege matrix must rest strictly on actual API and Worker SQL operations — never assumptions inferred from repository or service names. Implementation and review must verify actual SQL verbs and access patterns across:
- `services/api/src/services/ai-runs-service.ts`
- `services/api/src/services/ai-worker-service.ts`
- `services/api/src/repositories/source-index-repository.ts`
- `services/api/src/repositories/learner-retrieval-repository.ts`
- Outbox publication and background-job code paths
- Checkpoint persistence and retrieval code paths
- Session-template and plan-version persistence paths *(and any additional application tables whose exact verbs must undergo explicit review before granting)*

##### Clarification 2 — Inspect All Relevant SQL Access Patterns

The SQL audit must explicitly cover:
- `SELECT`, `INSERT`, `UPDATE`, `DELETE`
- `SELECT ... FOR UPDATE`, `FOR NO KEY UPDATE`, `FOR SHARE`, and `FOR KEY SHARE` *(corrected under **C2 Conflict 1 Accepted, 2026-12-04**: per PostgreSQL 17 `sql-select.html`, **all four** row-locking clauses require `UPDATE` privilege on at least one column of each locked table in addition to `SELECT` — the earlier statement claiming `FOR SHARE` required only `SELECT` was factually incorrect and is resolved by Option B Revised in §8.2)*
- `INSERT ... RETURNING`
- Upserts (`ON CONFLICT DO UPDATE` vs. `ON CONFLICT DO NOTHING`)
- Multi-statement transactional repository operations
- Error, retry, recovery, and best-effort publication paths

Never infer that `SELECT` alone suffices for a path that executes an upsert or acquires a `FOR UPDATE` row lock.

##### Clarification 3 — Explicitly Deny Dangerous Privileges

Neither `ipa_api` nor `ipa_worker` may receive:
- `TRUNCATE`
- `TRIGGER`
- `REFERENCES`
- Table or schema ownership
- The ability to disable or drop protected triggers
- Owner-level DDL or role-management capabilities

All immutable AI provenance protections accepted in ADR-09 Decision 3 remain fully preserved.

##### Clarification 4 — Default Privileges vs. Existing Grants

`ALTER DEFAULT PRIVILEGES ... REVOKE ALL` must be applied for the relevant migration/object-owner roles to prevent unintended grants on future objects. However:
- Default-privilege statements do **not** automatically remove grants already present on previously created tables, views, routines, and sequences;
- Existing object privileges must be explicitly inspected and reconciled;
- Effective privileges inherited or acquired through role membership must also be accounted for;
- Never claim that an `ALTER DEFAULT PRIVILEGES` statement alone achieves a complete deny-by-default posture.
- **C2 Conflict 3 Resolution — Option A (Accepted — Closed, 2026-12-04; Implementation & 7 PG17 Empirical Gates Pending):**
  - **Strict object-creating role identity:** Execute default-privilege reconciliation strictly while `pg_catalog.current_user = v_verified_migration_owner` (verified against the explicit 33-table inventory `schema_migrations` + 32 application tables, all `relkind = 'r'`, single owner; `session_user` logged for audit only; never substitute role membership for `current_user` identity; quote all dynamic identifiers via `pg_catalog.format('%I', ...)`).
  - **Both global and per-schema scopes required (PostgreSQL 17):** Because per-schema `ALTER DEFAULT PRIVILEGES IN SCHEMA ...` is additive to global defaults, global `ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE ALL ON FUNCTIONS / TABLES / SEQUENCES FROM PUBLIC, ...` (without `IN SCHEMA`) is mandatory to remove PostgreSQL's built-in global `PUBLIC EXECUTE` default on future functions, paired with schema-scoped `IN SCHEMA %I` revocations across `public`, `ipa_internal`, and every non-zero `defaclnamespace` discovered in `pg_catalog.pg_default_acl`.
  - **Exact PostgreSQL 17 `pg_default_acl.defaclobjtype` scope:** PostgreSQL 17 supports strictly the five `defaclobjtype` codes **`('r', 'S', 'f', 'T', 'n')`** (`'r'` relation, uppercase **`'S'`** sequence, `'f'` function/procedure, `'T'` type/domain, `'n'` schema). Do **not** include `'L'` as a valid `pg_default_acl.defaclobjtype` (`'L'` is an `acldefault('L', owner_oid)` code for LARGE OBJECT, not a supported PG17 `pg_default_acl` object type). Audit all rows in `pg_default_acl`, require the mandatory global `(v_verified_migration_owner, 0, 'f')` override row with zero `PUBLIC` (`grantee = 0`) or non-owner grants, treat custom Types/Domains (`'T'`) as out of mutation scope (0 custom types/domains in `0001`–`0013`) while auditing `'T'` and `'n'` for unexpected entries, and **fail closed** on any unexpected `defaclobjtype` or unauthorized grantee.
  - **NULL-ACL semantics & existing non-extension routine reconciliation:** In PostgreSQL 17, a `NULL` ACL column represents the object's built-in default privileges (not an empty ACL — e.g., `proacl IS NULL` grants `PUBLIC EXECUTE` and `datacl IS NULL` grants `PUBLIC CONNECT, TEMP`). Reconciliation must explicitly revoke `PUBLIC` and runtime/helper/learner `EXECUTE` on all existing non-extension routines (`pg_depend.deptype <> 'e'`, all `prokind` values **including trigger functions** `prorettype = 'trigger'::regtype`) in `public` and `ipa_internal`, preserving owner privileges and re-granting `EXECUTE` strictly on the two approved `ipa_internal` helper signatures under controlled Phase 2A (`SET LOCAL ROLE ipa_lock_helper_owner` → verify → reconcile → `SET LOCAL ROLE <quoted_migration_owner>` → verify) and Phase 2B (`SET LOCAL ROLE ipa_learner_view_owner` → verify → reconcile `learner_eligible_source_chunks` → `SET LOCAL ROLE <quoted_migration_owner>` → verify), using trusted-bootstrap-provisioned `WITH INHERIT FALSE, SET TRUE, ADMIN FALSE` memberships (never granting `ADMIN OPTION` to `v_verified_migration_owner`). After reconciliation, every audited non-extension routine and the database must carry a non-`NULL` ACL.

*(Exact SQL reconciliation belongs to the later implementation phase, not this documentation-only decision.)*

##### Clarification 5 — Preserve Worker Exclusion from Identity and Migration Tables

`ipa_worker` must hold zero direct privileges on `users`, `roles`, `user_roles`, and `schema_migrations`. No exception may be introduced without a separate explicit review and architectural decision.

##### Clarification 6 — Preserve Provenance Trigger Protections

Worker's `INSERT` privilege on AI provenance tables must never be interpreted as authority to modify or delete previously persisted immutable provenance. Preserving ADR-09 Decision 3 unchanged:
- `ai_run_outputs` and `ai_run_sources` remain guarded by `BEFORE UPDATE OR DELETE` immutability triggers;
- Runtime roles cannot disable, drop, bypass, or replace those triggers;
- Append-only behavior and intentional cascade-delete protections remain intact;
- Runtime roles cannot use `TRUNCATE` to bypass row-level immutability triggers.

##### Clarification 7 — Audit Sequence Privileges Independently

Table `INSERT` privileges do not automatically imply required sequence privileges. Implementation must independently inspect actual identity/sequence usage and grant only exact required sequence privileges (never blanket sequence grants to either runtime role). Exact sequence privileges are **not** finalized by this Part 1 table matrix and remain deferred to **C2 Decision 4, Part 2**.

##### Clarification 8 — Verify Using Real PostgreSQL Identities

The eventual implementation and **C2 Decision 5** PG17 test harness must verify the privilege matrix through independent real PostgreSQL connections authenticated as `ipa_api` and `ipa_worker`. Never rely solely on environment-variable inspection, a shared Owner connection, a shared runtime connection, or static assertions over migration SQL. Tests must verify effective privileges, denied operations, actual object ownership, and trigger protection. Detailed PG17 test-harness wiring remains deferred to **C2 Decision 5**.
- **C2 Conflict 3 Resolution — Option A Audit & Schema Rules (Accepted — Closed, 2026-12-04; Implementation & 7 PG17 Empirical Gates Pending):**
  - **Approved G1 Schema `PUBLIC` Policy (2026-12-04):**
    1. Preserve `PUBLIC USAGE` on schema `public` (`has_schema_privilege('public', 'public', 'USAGE') = true`);
    2. Keep `PUBLIC CREATE` on schema `public` revoked (`has_schema_privilege('public', 'public', 'CREATE') = false`);
    3. Keep both `PUBLIC USAGE` and `PUBLIC CREATE` revoked on schema `ipa_internal` (both `false`);
    4. This policy grants zero additional privileges on tables, views, sequences, functions, or other objects, preserving existing migration `0012` production behavior.
  - **Exact PG17 NULL-safe catalog ACL expressions & `acldefault` type-code distinction:** Never call bare `aclexplode(acl)` on a potentially `NULL` ACL column. Always expand via `COALESCE(acl, acldefault(code, owner_oid))` using exact PostgreSQL 17 codes (noting that `acldefault('s', owner_oid)` is **SEQUENCE** while `acldefault('S', owner_oid)` is **FOREIGN SERVER**, whereas `pg_default_acl.defaclobjtype = 'S'` is **SEQUENCE**):
    - Relations & views (`pg_class`, `relkind IN ('r','p','v','m','f')`): `aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner)))`
    - Sequences (`pg_class`, `relkind = 'S'`): `aclexplode(COALESCE(c.relacl, acldefault('s', c.relowner)))` *(lowercase `'s'`)*
    - Functions / procedures / aggregates (`pg_proc`, `prokind IN ('f','p','a','w')`): `aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner)))`
    - Schemas (`pg_namespace`): `aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner)))`
    - Databases (`pg_database`): `aclexplode(COALESCE(d.datacl, acldefault('d', d.datdba)))`
    - Columns (`pg_attribute`, `attnum > 0 AND NOT attisdropped`, joined to `pg_class.relowner`): `aclexplode(COALESCE(a.attacl, acldefault('c', c.relowner)))`
  - **Authoritative direct-grant audit & `'public'` catalog-vs-effective agreement:** Catalog ACL inspection (not `information_schema` privilege views, which are scoped to the querying session's enabled roles) is the authoritative direct-grant audit layer, paired independently with `has_*_privilege` effective checks (`has_table_privilege`, `has_any_column_privilege`, `has_column_privilege`, `has_sequence_privilege`, `has_function_privilege`, `has_schema_privilege`, `has_database_privilege`). Always pass the exact lowercase literal `'public'` for the `PUBLIC` pseudo-role and assert exact agreement between `catalog_has_public` (`grantee = 0` in NULL-safe expansion) and `has_*_privilege('public', ...)`.
  - **Inventory-based sequence audit:** Migrations `0001`–`0012`, `migrate.ts`, and `schema.ts` contain zero `CREATE SEQUENCE`/`SERIAL`/`IDENTITY` definitions, and planned `0013` uses UUID PKs; nonetheless, auditing uses an **inventory-based check** over all discovered non-extension sequences (`relkind = 'S'`, `pg_depend.deptype <> 'e'`) in `public` and `ipa_internal` — verifying expected inventory match (currently `{}`) and running both `has_sequence_privilege` and `COALESCE(c.relacl, acldefault('s', c.relowner))` agreement checks on every discovered sequence (failing closed if an unreviewed sequence appears).
  - **Accepted Complete 33-Table Matrix & Five Micro-Decisions (1.1–1.5 — Accepted — Closed, 2026-12-04):** Covers all 32 application tables (30 in `0001`–`0012` + `session_templates`/`session_template_versions` in `0013`) + Owner-only `schema_migrations` (enumerated inline in §8.1 and §8.2), with: (1.1) `audit_events` & `ai_run_events` `SELECT, INSERT` for `ipa_api` and `INSERT` only for `ipa_worker`; (1.2) `source_index_manifests` `SELECT`, `INSERT (subject_id)` only, table-level `UPDATE` for `ipa_worker` (preserving Conflict 2 Option A1 for `ipa_api`); (1.3) `source_document_versions` column-level `UPDATE (parser_version, page_count, extraction_status, extracted_at, updated_at)` only for `ipa_api`; (1.4) explicit database `TEMP` & `CREATE` revocation for `PUBLIC`, `ipa_api`, `ipa_worker`, `ipa_lock_helper_owner`, `ipa_learner_view_owner`, `ipa_learner_reader` (and test-only `ipa_t8_learner_test`), explicit `CONNECT` grants (`PUBLIC` `CONNECT` revoked), and schema `CREATE` revoked on `public`/`ipa_internal` for all non-owner roles; (1.5) zero blanket `GRANT ... ON ALL TABLES` runtime grants.

---

#### 8.4 Explicitly Rejected Alternatives

- **Option 2 — Strict Matrix Plus Cross-Ticket API Refactoring — REJECTED:** Rejected because it injects Ticket 06/07 API refactoring scope solely to eliminate the currently verified narrow API requirements (`INSERT (subject_id)` and `UPDATE (status, last_error, updated_at)` on `source_index_manifests`, and `UPDATE` on `job_outbox`). The accepted architecture preserves those verified API operations with narrowly scoped grants rather than expanding Ticket 08 into a cross-ticket refactor. *Qualification:* this rejection never authorizes broad or unverified API grants; the exceptions stay justified strictly by their verified code paths (with C2 Conflict 2 Option A1 authorizing strictly the single 3-line parameterized explicit-column `INSERT (subject_id)` syntax adjustment in `ensureManifestForSubject` required for Drizzle/PG17 column-ACL compatibility while keeping all Ticket 07 semantics and tests unchanged), and if future changes remove them, privilege reduction may be proposed via explicit review.
- **Option 3 — Coarse Category-Level Grants — REJECTED:** Grouping tables into broad buckets (`append-only`, `mutable`, `worker-only`) obscures table-specific requirements and risks unintentionally granting unnecessary SQL verbs. A strict per-table matrix is directly auditable, testable, and aligned with least-privilege enforcement.

---

#### 8.5 Explicit Boundaries & Open Continuations

- **Preserves all previously accepted decisions (zero reopenings or modifications):**
  - **ADR-09 Decision 3** remains **Accepted — Closed**.
  - **ADR-10 Decisions 1–7** (including **C2 Decisions 1–3**) remain **Accepted — Closed**.
- **Still open — NOT finalized by this Part 1 decision:**
  - **Decision 8, Part 2 (`C2 Decision 4` continuation — Open):** Exact sequence privilege grants and `ipa_learner_reader` role membership assignment (`GRANT ipa_learner_reader TO <runtime_role> WITH INHERIT FALSE, SET TRUE`).
  - **C2 Decision 5 *(Open)*:** PostgreSQL 17 dual-role test-harness connection wiring.
  - **C2 Decision 6 *(Open)*:** Backup/restore grant re-assertion and local developer workflow.
- **Architectural-record boundary:** This Part 1 entry records the approved privilege-matrix architecture only; grants have **not** been implemented, applied, or tested.

---

### Part 2 — Sequence Privileges & `ipa_learner_reader` Membership

- **Status:** **Accepted — Closed** (2026-12-02) *(Completes Decision 8 / C2 Decision 4 alongside Part 1, with both parts preserving their distinct scopes.)*
- **Readiness Audit Condition:** **C2 — Decision 4 (Parts 1 & 2) Accepted & Closed.** **Condition C2 overall remains open** pending **C2 Decision 5** (PG17 dual-role test-harness connection wiring, including the dedicated learner test identity) and **C2 Decision 6** (backup/restore grant re-assertion & local developer workflow). Future production `ipa_learner_reader` membership remains deferred to **Ticket 16/17**. *(ADR-09 Decision 3, ADR-10 Decisions 1–7, Decision 8 Part 1, and C2 Decisions 1–3 remain **Accepted — Closed** and untouched; C3 and C4 remain open.)*
- **Adopted Direction:** **Option 1 — Strict Zero-Unused-Membership in Ticket 08 (Zero Additional Runtime Sequence Grants + Zero Production `ipa_learner_reader` Membership for Both `ipa_api` and `ipa_worker` + Dedicated Non-Superuser Learner Test Role for Ticket 07 Tests), Bound by Seven Mandatory Clarifications.**

**Governing principle:**
> Do not grant runtime roles privileges or memberships that are not required by an implemented and verified Ticket 08 execution path.

---

#### 8.6 Sequence Privileges — Zero Additional Runtime Grants

- `ipa_api` receives **zero additional sequence privileges** in Ticket 08.
- `ipa_worker` receives **zero additional sequence privileges** in Ticket 08.
- Never issue blanket `GRANT USAGE ON ALL SEQUENCES` or equivalent wildcard sequence grants.
- Never grant `SELECT`, `USAGE`, or `UPDATE` on sequences without a verified SQL requirement, and never infer sequence privileges solely from table-level `INSERT` privileges.
- *(Verified current codebase baseline: migrations `0001`–`0012` and planned `0013` use `uuid PRIMARY KEY DEFAULT gen_random_uuid()` with zero user-defined sequences; no sequence names or grants are invented here.)*
- Exact sequence grants may be introduced later **only** when actual repository SQL operations demonstrate a verified need, documenting the exact sequence, runtime role, operation, and code path, and obtaining explicit approval beforehand.

---

#### 8.7 `ipa_learner_reader` Membership — Neither Production Runtime Role in Ticket 08

| Runtime Role | Production `ipa_learner_reader` Membership (Ticket 08) |
|---|---|
| `ipa_api` | **Not granted** |
| `ipa_worker` | **Not granted** |

Neither of the following production grants may be prescribed or executed in Ticket 08:

```sql
GRANT ipa_learner_reader TO ipa_api WITH INHERIT FALSE, SET TRUE;
GRANT ipa_learner_reader TO ipa_worker WITH INHERIT FALSE, SET TRUE;
```

Production `ipa_learner_reader` membership is explicitly deferred until **Ticket 16/17** establishes the real learner execution path (which may prove API-only, Worker-only, or a separately justified split — none is preselected here).

---

#### 8.8 Seven Binding Clarifications

##### Clarification 1 — No Unused Production Membership

- Neither `ipa_api` nor `ipa_worker` receives `ipa_learner_reader` membership in Ticket 08.
- Never grant production membership based on assumptions about future API or asynchronous Worker learner execution; Ticket 08 must not grant speculative production privileges for future tickets.

##### Clarification 2 — Zero Additional Sequence Grants

- Both `ipa_api` and `ipa_worker` receive zero additional sequence grants in Ticket 08.
- Blanket sequence grants are forbidden; any future sequence grant requires evidence from actual SQL operations and separate explicit approval.

##### Clarification 3 — Preserve `NOINHERIT`

Preserve the non-owner runtime role attributes accepted in C2 Decision 2 (`NOINHERIT`, `NOBYPASSRLS`, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`). Never weaken the runtime role topology or rely on implicit privilege inheritance to simplify learner retrieval.

##### Clarification 4 — Preserve RLS & Learner Authorization Boundaries

- Never weaken, bypass, disable, or remove existing RLS or learner authorization boundaries (including Ticket 07's `learner_eligible_source_chunks` `security_barrier` view owned by `ipa_learner_view_owner`).
- Never use Owner, superuser, or another elevated connection to make learner-retrieval tests pass.
- Preserve the controlled role-switching design using `SET LOCAL ROLE ipa_learner_reader` where applicable (`services/api/src/repositories/learner-retrieval-repository.ts:94-96`).
- Any future Ticket 16/17 production membership must retain explicit `WITH INHERIT FALSE, SET TRUE` membership semantics.

##### Clarification 5 — Dedicated Non-Superuser Learner Test Role (Test-Only Identity)

Ticket 07 learner-retrieval tests must execute using a **dedicated PostgreSQL learner test role**, independent of production `ipa_api` and `ipa_worker` roles:
- Must be a non-superuser (`NOSUPERUSER`);
- Must not own application tables or schemas;
- Must not receive Owner credentials or Owner-level capabilities;
- Must hold strictly the minimum permissions needed to exercise the existing learner-retrieval test path (`SET LOCAL ROLE ipa_learner_reader` / `learner_eligible_source_chunks`);
- Must exercise the intended RLS and learner authorization boundaries rather than bypassing them;
- Must remain strictly a **test-only identity**, **never** a new production runtime role.
- *(Verified codebase note: `services/api/test/retrieval-pg17-security-concurrency.test.ts:410-455` already establishes a temporary non-superuser TCP learner probe convention `ipa_t7_tcp_learner`; exact persistent/ephemeral harness wiring is finalized in C2 Decision 5 without assuming pre-existing production roles.)*
- **Approved Test-Role Identifier & Test-Only `CONNECT` Clarification (2026-12-04 — Preserves Decision 8 Part 2 Untouched):** The dedicated test-only PostgreSQL role is **`ipa_t8_learner_test`** (TypeScript connection handle `learnerTestDb`; `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`; absent from production `pg_roles` and `datacl`). Because `PUBLIC CONNECT` is revoked and membership in `ipa_learner_reader` uses **`WITH INHERIT FALSE, SET TRUE, ADMIN FALSE`**, PostgreSQL 17 checks `CONNECT` at login time before `SET LOCAL ROLE` can run and does not inherit `CONNECT` through an `INHERIT FALSE` membership; accordingly, the test harness grants direct **`CONNECT` only** to `ipa_t8_learner_test` on the **isolated test database only** (zero `TEMP`, zero `CREATE`, zero direct table/view/sequence/function grants). Legacy `ipa_t7_tcp_learner` (which uses `INHERIT`) stays untouched in the legacy Ticket 07 file and is not reused as the Ticket 08 identity.

##### Clarification 6 — Defer Production Membership to Ticket 16/17

Ticket 16/17 must establish and inspect the real learner execution path before granting any production `ipa_learner_reader` membership, verifying:
- Whether learner retrieval executes in API or Worker (or whether distinct learner workflows execute in distinct services);
- Exact repository and SQL access paths;
- Exact need for explicit `SET LOCAL ROLE ipa_learner_reader`;
- Effect of role membership and RLS/view boundaries on learner authorization.

Only the runtime role(s) that demonstrably require membership may receive it; if both roles are eventually justified, separate reasons must be documented for each.

##### Clarification 7 — Preserve Independent PostgreSQL Identity Verification

The eventual PostgreSQL 17 test harness must verify independently — inspecting effective PostgreSQL state rather than environment variables or migration text alone — that:
- API authenticates as `ipa_api`;
- Worker authenticates as `ipa_worker`;
- Learner-retrieval tests authenticate as the dedicated non-superuser learner test role;
- Neither `ipa_api` nor `ipa_worker` acquires `ipa_learner_reader` membership in Ticket 08;
- RLS and learner authorization boundaries are verified under the intended non-owner identity.

Detailed dual-role and learner-test connection wiring remains deferred to **C2 Decision 5**.

---

#### 8.9 Rejected Alternatives & Rationale

- **Option 2 — Pre-Grant `ipa_learner_reader` to `ipa_api` — REJECTED:** Assumes Ticket 16/17 learner retrieval will execute in API, using a future assumption to justify an unused present production membership, and couples Ticket 07 repository tests to production API authority when a dedicated non-superuser learner test role provides a stricter and more accurate boundary.
- **Option 3 — Pre-Grant `ipa_learner_reader` to `ipa_worker` — REJECTED:** Assumes future asynchronous tutor retrieval must execute in Worker, treating ADR-03's Formateur retrieval pattern as an established learner execution requirement. Option 1 avoids speculative production privileges and keeps the future Ticket 16/17 service boundary cleanly open.

---

#### 8.10 Relationship to Part 1 & Remaining Open Decisions

- **Preserves Part 1 (`Accepted — Closed`, untouched):** Part 2 completes sequence and role-membership boundaries without reopening, weakening, or altering Part 1's strict per-table deny-by-default matrix, forbidden privileges (`TRUNCATE`/`TRIGGER`/`REFERENCES`/ownership), or ADR-09 Decision 3 immutability protections.
- **Preserves all other accepted decisions:** ADR-09 Decision 3, ADR-10 Decisions 1–7, and C2 Decisions 1–3 remain **Accepted — Closed** and untouched.
- **Remaining open decisions (NOT resolved here):**
  - **C2 Decision 5 *(Open)*:** PostgreSQL 17 dual-role test-harness connection wiring (including the dedicated non-superuser learner test identity).
  - **C2 Decision 6 *(Open)*:** Backup/restore (`infra/scripts/restore-database.ps1`) grant re-assertion and local developer workflow.
  - **Ticket 16/17 *(Deferred)*:** Production `ipa_learner_reader` membership decision based on the real learner execution path.
- **Architectural-record boundary:** Sequence privileges, dedicated learner test-role provisioning, and production learner-role membership have **not** been implemented or tested; this entry records the approved architectural decision only.

---

## Decision 9 — PostgreSQL 17 Test-Harness Dual-Role Wiring (Readiness Audit Condition C2 — Decision 5)

- **Status:** **Accepted — Closed** (2026-12-02)
- **Readiness Audit Condition:** **C2 — Decision 5 Accepted & Closed** *(PG17 four-connection test-harness wiring finalized)*. **Condition C2 overall remains open** pending **C2 Decision 6** (backup/restore grant re-assertion & local developer workflow). Production `ipa_learner_reader` membership remains deferred to **Ticket 16/17**. *(ADR-03, ADR-09 Decision 3, ADR-10 Decisions 1–8, and C2 Decisions 1–4 Parts 1 & 2 remain **Accepted — Closed** and untouched; C3 and C4 remain open.)*
- **Adopted Direction:** **Option 1 — Four-Connection PG17 Harness (`ownerDb`, `apiDb`, `workerDb`, `learnerTestDb`) Provisioned via Real `applyMigrations` + `provision-roles` in `global-setup.ts`, with All Existing Ticket 03–07 Integration Test Files Preserved Unchanged, Bound by Seven Mandatory Clarifications.**

**Rationale:** Establishes four independently authenticated PostgreSQL 17 identities bound strictly to their intended execution paths for all Ticket 08 and C2 runtime-privilege suites, exercises the real migration and `provision-roles` workflows end-to-end, detects any accidental Owner fallback immediately, and honors ADR-10 Decision 3's preservation rule by leaving all existing Ticket 03–07 integration test files completely untouched.

---

### 9.1 Accepted Four-Connection Harness Model

The PostgreSQL 17 test harness (`services/api/test/global-setup.ts`, `services/api/test/test-env.ts`, `services/api/test/fixtures.ts`) provisions four independently authenticated database connections:

| Connection | PostgreSQL Identity | Responsibility |
|---|---|---|
| `ownerDb` | Owner | Migrations (`applyMigrations`), role provisioning (`provision-roles`), privileged fixture setup, catalog inspection, and controlled post-execution assertions |
| `apiDb` | `ipa_api` | Express application, HTTP routes, and API integration execution |
| `workerDb` | `ipa_worker` | Worker jobs, outbox/reaper, indexing, and background-processing execution |
| `learnerTestDb` | `ipa_t8_learner_test` *(Approved 2026-12-04 — dedicated test-only non-superuser learner role, absent in production)* | `LearnerRetrievalRepository` / learner-retrieval boundary tests |

All four connections must be **independently authenticated** against PostgreSQL 17; creating four connection objects or distinct connection-string labels without verifying real PostgreSQL session identities is insufficient.

---

### 9.2 Seven Binding Clarifications

#### Clarification 1 — Real Migration and Role Provisioning

`services/api/test/global-setup.ts` must provision the PG17 test environment through the actual migration and role-provisioning workflows:
- Execute real `applyMigrations`;
- Execute real `provision-roles`;
- Provision the four test identities through the approved role architecture (including the test-only non-superuser learner test role);
- Never substitute mocked role creation or simulated grants for real PostgreSQL 17 role/privilege enforcement;
- Preserve C2 Decision 1's dedicated-migration Owner boundary and C2 Decision 3's declarative `NOLOGIN` + idempotent password synchronization model.

#### Clarification 2 — Strict Connection-to-Component Binding

The four connections must bind strictly to their respective components:
- `apiDb` → Express application (`createApp`) and API routes;
- `workerDb` → Worker jobs and background-processing services (`processAiRunJob`, outbox/reaper, source indexing);
- `learnerTestDb` → `LearnerRetrievalRepository` / `learner-retrieval-service`;
- `ownerDb` → migrations, role provisioning, privileged setup, and controlled assertions only.

Neither Express nor Worker may silently fall back to `ownerDb`, and learner retrieval must never substitute `ownerDb`, `apiDb`, or `workerDb` for `learnerTestDb`.
- **Verified DI architecture baseline (read-only inspection):** `services/api/src/app.ts:17` (`createApp(config)`), `services/api/src/worker.ts:27` (`workerDeps`), `services/api/src/services/ai-worker-service.ts`, and `services/api/src/repositories/learner-retrieval-repository.ts:73` already receive `db` via explicit dependency injection with **zero** global database singleton. Existing `services/api/test/fixtures.ts` (`createTestDb`) remains preserved for legacy Ticket 03–07 test files while additive connection factories expose `ownerDb`, `apiDb`, `workerDb`, and `learnerTestDb` cleanly.

#### Clarification 3 — Strict Owner Isolation

`ownerDb` is restricted strictly to privileged setup and controlled verification:
- Permitted: running migrations and `provision-roles`, creating the test environment, preparing fixtures requiring privileged access (e.g., `createTestUser` inserting into `roles`/`users`/`user_roles`), inspecting PostgreSQL catalog metadata and role attributes, and performing controlled post-execution assertions.
- Prohibited: executing application operations whose runtime privileges are under test — Express operations under test must execute on `apiDb`, Worker operations under test on `workerDb`, and learner retrieval under test on `learnerTestDb`. Owner-based setup or assertions must never mask missing runtime privileges.

#### Clarification 4 — Preserve All Existing Ticket 03–07 Integration Test Files Unchanged

Every existing Ticket 03–07 integration test file in `services/api/test/` (all 12 non-unit integration `.test.ts` files verified in the repository: `auth.test.ts`, `authorization.test.ts`, `subjects.test.ts`, `curriculum-upload.test.ts`, `curriculum-extraction.test.ts`, `curriculum-service.test.ts`, `amendments-version-progression.test.ts`, `migration-0009-constraints.test.ts`, `ai-run-infrastructure.test.ts`, `bullmq-transport.test.ts`, `grounded-retrieval-e2e.test.ts`, `retrieval-pg17-security-concurrency.test.ts`) remains **100% untouched**:
- Do not refactor their database connections, split their Owner setup vs. runtime execution, rewrite their `createTestUser` helpers, alter their `createApp` wiring, change their Worker invocation conventions, or modify their learner-retrieval test structure.
- Do not introduce an exception to ADR-10 Decision 3's existing-test preservation rule.
- All Ticket 08 runtime-identity integration tests and C2 privilege-boundary tests are added as separate test suites.

#### Clarification 5 — Verify Actual PostgreSQL Identity

The dedicated C2 runtime-privilege suite must verify effective PostgreSQL identity and role attributes on real database connections (`current_user` and PostgreSQL catalog/privilege inspection — never env-var names, connection-string labels, or mocked identity assertions):
- `ownerDb` authenticates as the configured Owner identity;
- `apiDb` authenticates as `ipa_api`;
- `workerDb` authenticates as `ipa_worker`;
- `learnerTestDb` authenticates as `ipa_t8_learner_test` (`current_user = 'ipa_t8_learner_test'`, `session_user = 'ipa_t8_learner_test'`, absent in production);
- `ipa_api` and `ipa_worker` hold their exact accepted non-owner attributes (`LOGIN`, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOINHERIT`, `NOBYPASSRLS`);
- Neither `ipa_api` nor `ipa_worker` holds `ipa_learner_reader` membership in Ticket 08;
- Neither runtime role owns protected application tables, schemas, or sequences;
- Effective privileges match the accepted C2 Decision 4 (Part 1 & Part 2) matrices.

#### Clarification 6 — Dedicated Learner Test Identity & RLS Preservation

`learnerTestDb` uses the dedicated test-only non-superuser learner role **`ipa_t8_learner_test`** (approved 2026-12-04 under C2 Decision 4, Part 2):
- Independent of `ipa_api` and `ipa_worker`;
- Non-superuser (`NOSUPERUSER`), non-owner of protected tables or schemas, zero Owner credentials, holding **only** direct `CONNECT` on the isolated test database (zero `TEMP`, zero `CREATE`, zero direct table/view/sequence/function grants) plus `GRANT ipa_learner_reader TO ipa_t8_learner_test WITH INHERIT FALSE, SET TRUE, ADMIN FALSE`;
- Exercises real RLS and `learner_eligible_source_chunks` view / `SET LOCAL ROLE ipa_learner_reader` authorization boundaries without weakening or bypassing them, verified via privilege-source assertions **B1–B6**: (B1) `pg_auth_members` exact `(inherit_option = false, set_option = true, admin_option = false)` row proving zero privilege inheritance from `ipa_learner_reader` before `SET ROLE`; (B2) NULL-safe catalog ACL audit (`COALESCE(..., acldefault(...))`, never `information_schema` alone) proving zero direct table/view/column/sequence/routine/default-ACL grants to `ipa_t8_learner_test`; (B3) `'public'` pseudo-role catalog-vs-effective agreement checks across all 33 tables, learner view, inventory-based sequences, non-extension routines, both schemas, and database; (B4) non-`NULL` `datacl` with exactly one direct `CONNECT` entry (`is_grantable = false`) for `ipa_t8_learner_test` on the isolated test DB only; (B5) `TEMP` and `CREATE` denied from every source for both `ipa_t8_learner_test` and `ipa_learner_reader`; (B6) schema-`USAGE` isolation precondition (`has_schema_privilege('ipa_t8_learner_test', 'public', 'USAGE') = true` under approved **G1** policy preserving `PUBLIC USAGE` while revoking `PUBLIC CREATE` on `public` and revoking both `PUBLIC USAGE` and `PUBLIC CREATE` on `ipa_internal`) so `SELECT` denials prove missing object-level `SELECT` rather than missing schema `USAGE`;
- Strictly a **test-only identity**, never created or granted `CONNECT` in production;
- Preserves C2 Decision 4, Part 2 untouched (neither `ipa_api` nor `ipa_worker` receives `ipa_learner_reader` membership or additional sequence grants in Ticket 08; production membership remains deferred to Ticket 16/17).

#### Clarification 7 — Privilege-Denial & Immutability Verification

The dedicated C2 runtime-privilege suite must verify both permitted and denied operations on real PostgreSQL 17 connections (never inferring enforcement merely from migration `GRANT`/`REVOKE` text):
- API operations execute as `ipa_api`; Worker operations execute as `ipa_worker`; learner retrieval executes as the dedicated learner test identity;
- Owner-only operations fail for runtime roles;
- Runtime roles cannot execute `TRUNCATE` on protected provenance tables (`ai_run_outputs`, `ai_run_sources`) or other application tables;
- Runtime roles cannot disable, drop, or bypass immutability triggers (`ai_run_outputs_immutable`, `ai_run_sources_immutable`, etc.);
- API and Worker fail on prohibited provenance/table writes per C2 Decision 4, Part 1 (including API writes to `ai_run_outputs`/`ai_run_sources`/`ai_run_checkpoints`/`source_chunks` and Worker access to `users`/`roles`/`user_roles`/`schema_migrations`);
- Neither `ipa_api` nor `ipa_worker` holds `ipa_learner_reader` membership;
- RLS and learner authorization boundaries hold under `learnerTestDb`;
- **C2 Conflict 1 Verification Matrix (Accepted — Closed, 2026-12-04):**
  - Catalog & role audit (`ownerDb`): `ipa_lock_helper_owner` attributes (`NOLOGIN`, `NOSUPERUSER`, `NOBYPASSRLS`, zero owned tables, zero `CREATE`, zero `TEMP`, zero membership from `ipa_api`/`ipa_worker`), `pg_proc` (`prosecdef = true`, `proowner = ipa_lock_helper_owner`, `proconfig @> ARRAY['search_path=pg_catalog, pg_temp']`), `PUBLIC` and `ipa_learner_reader` denied `EXECUTE`, `apiDb` denied Stage 5 helper (`42501`), and `workerDb` holds zero table/column `UPDATE` on all 5 locked domain tables (`subjects`, `curriculum_versions`, `instructor_amendments`, `amendment_version_compatibilities`, `session_templates`).
  - Direct lock/mutation denial (`workerDb`): direct `UPDATE`, `FOR SHARE`, and `FOR UPDATE` on all 5 locked tables and `SET ROLE ipa_lock_helper_owner` fail with `42501`; direct top-level `assert_curriculum_version_approved_for_share` fails with `TRIGGER_CONTEXT_REQUIRED`.
  - Pre-lock vs. partial-lock rollback & lease-vs-integrity tests (`workerDb` + `apiDb`): pre-domain-lock failures (`IP501`–`IP504`, `IP507`) request zero domain locks; `IP502` returns `lease_lost` with zero TX 2 writes; `IP507` (valid lease + corrupted run metadata/linkage) triggers fenced TX 2 `PLAN_INTEGRITY_FAILED`; partial-lock failures (`IP505`/`IP506`) poison TX 1 (`25P02`) and full `ROLLBACK` releases all acquired partial locks (verified via `FOR UPDATE NOWAIT` on `apiDb`) with zero version-number consumption; deterministic TX 1→TX 2 race barrier proves TX 2 returns `lease_lost` if lease changed after rollback.
  - Stage 3/5 provenance membership & bidirectional completeness tests (`workerDb`): missing verified citation row (`IP504`), unauthorized official or enrichment chunk (`IP504`), correct `chunk_id` with wrong `amendment_id`/`document_version_id` (`IP504`), duplicate claims resolving to one deduped `ai_run_sources` row (passes), `structured_baseline`-only with 0 `ai_run_sources` rows (passes), empty verified citations with 0 `ai_run_sources` rows (passes, orphan row fails `IP504`), and retry-epoch mismatch (`IP503`/`IP504`).
  - `pg_temp` temporary-object shadowing probe (controlled `TEMP`-enabled test probe) and isolated RLS non-bypass probe confirming `ipa_lock_helper_owner` does not bypass RLS.
- **C2 Conflict 2 Verification Matrix (Accepted — Closed — Option A1, 2026-12-04):**
  - API `INSERT` tests (`apiDb` on `public.source_index_manifests`): `INSERT (subject_id)` succeeds with PostgreSQL defaults applied; explicit `INSERT` specifying `status` (`failed`, `reembed_required`, `indexing`), `active_generation`, any lease/fencing field, or any embedding identity / `chunk_count` field fails with **`42501`**; `ensureManifestForSubject` succeeds on both initial insert and `ON CONFLICT (subject_id) DO NOTHING` no-op including subsequent `SELECT`.
  - API `UPDATE` tests (`apiDb` on `public.source_index_manifests`): `indexed → reembed_required` succeeds only when `OLD.active_generation > 0` (including `markManifestReembedRequired` and `GET .../retrieval/status` / `POST .../retrieval/query` mismatch paths); other status transitions (`indexed → failed`, `indexed → pending`, `reembed_required → indexed`) and metadata-only updates (`last_error` only or `updated_at` only without the permitted transition) fail with **`IP510`**; updates to any of the 20 protected columns and `DELETE`/`TRUNCATE` fail with **`42501`**.
  - Constraint, Worker & effective-role tests: `source_index_manifests_indexed_requires_gen_chk` rejects `status = 'indexed'` with `active_generation = 0` using SQLSTATE **`23514`**; `workerDb` lease acquisition, indexing, activation, failure recovery, and orphan reaping all succeed unaffected by `source_index_manifests_api_update_guard`; `SET LOCAL ROLE ipa_api` is recognized via `current_user` (enforcing `IP510` without blocking `ownerDb` or `workerDb`).
  - Direct catalog, effective-privilege & learner tests (`ownerDb` + `learnerTestDb`): verify both direct catalog grants (`information_schema.role_table_grants`, `information_schema.column_privileges`) **and** effective privileges via `has_table_privilege` and `has_column_privilege` (accounting for role memberships and `PUBLIC`) so `ipa_api` holds zero table-level `INSERT`/`UPDATE`, exact column-level `INSERT` set `{subject_id}`, exact column-level `UPDATE` set `{status, last_error, updated_at}`, and zero `DELETE`/`TRUNCATE`/`TRIGGER`/`REFERENCES`; verify `learnerTestDb` / `ipa_learner_reader` cannot access or mutate `source_index_manifests` beyond its approved access model.
- **C2 Conflict 3 Verification Matrix (Accepted — Closed — Option A, 2026-12-04; Implementation & 7 Mandatory PG17 Empirical Gates Pending):**
  - Transaction-safe expected-failure test protocol (`learnerTestDb` / `apiDb` / `workerDb`): isolate every expected `42501` probe either as a standalone autocommit statement or inside `SAVEPOINT` / `ROLLBACK TO SAVEPOINT` (never allowing an uncaught error to leave a transaction aborted), assert exact SQLSTATE `42501` (never regex-only matching in new suites), run a post-probe `SELECT current_user, session_user` liveness check after every failure, and execute post-`SET LOCAL ROLE` `CREATE TEMP TABLE` / `CREATE TABLE` denial probes inside an explicit `BEGIN READ WRITE` transaction (so `25006` read-only error cannot mask `42501`), keeping `BEGIN READ ONLY` for positive production-parity `LearnerRetrievalRepository` reads.
  - Authoritative NULL-safe catalog + effective-privilege audit (`ownerDb`): across all 33 tables (`schema_migrations` + 32 application tables, explicit name + `relkind = 'r'`), `learner_eligible_source_chunks` (`relkind = 'v'`), inventory-based non-extension sequences (`relkind = 'S'`, `acldefault('s', relowner)`), non-extension routines (`proacl IS NOT NULL`, `acldefault('f', proowner)`), schemas (`public` with approved G1 `PUBLIC USAGE = true, CREATE = false`; `ipa_internal` with `PUBLIC USAGE = false, CREATE = false`), and database (`datacl IS NOT NULL`, `acldefault('d', datdba)`, `'public'` `CONNECT`/`TEMP`/`CREATE` all `false`), assert exact catalog-vs-effective agreement using lowercase `'public'` and `has_table_privilege` / `has_any_column_privilege` / `has_column_privilege` (never treating `information_schema` as the sole direct-grant proof).
  - `pg_default_acl` & future-object probes (`ownerDb`, `apiDb`, `workerDb`, `learnerTestDb`): inspect all `pg_default_acl` rows across PG17's supported `defaclobjtype` set `('r', 'S', 'f', 'T', 'n')` (explicitly excluding `'L'`; failing closed on unexpected `defaclobjtype` or unexpected grantees), verify mandatory global `(v_verified_migration_owner, 0, 'f')` override with zero `PUBLIC`/non-owner grants, verify cleanup of an injected per-schema grant on re-reconciliation, and probe newly created `public`/`ipa_internal` functions, table, and sequence (dropped in `finally`).
  - Closed `pg_auth_members` allowlist & role-transition tests: verify only `(ipa_lock_helper_owner, v_verified_migration_owner)`, `(ipa_learner_view_owner, v_verified_migration_owner)`, and test-only `(ipa_learner_reader, ipa_t8_learner_test)` exist (all `inherit_option = false, set_option = true, admin_option = false`); test Arrangement A (`session_user = v_verified_migration_owner`, non-superuser) and Arrangement B (`session_user = bootstrap_superuser` + `SET LOCAL ROLE`) explicit `SET LOCAL ROLE <quoted_migration_owner>` returns (never `RESET ROLE`), fail-closed missing/misconfigured membership checks, and prohibited `SET ROLE` denials (`42501`) on `apiDb`, `workerDb`, and `learnerTestDb`.
  - Live SQL & trigger suites (`ownerDb`, `apiDb`, `workerDb`): PG17 FK `ON DELETE CASCADE` (`apiDb` `DELETE FROM modules` cascades to `sequences`/`seances` on `draft`, direct `DELETE` on `sequences`/`seances` fails `42501`, `approved`/`superseded` blocked by immutability triggers); Micro-Decisions 1.1–1.3 (`workerDb` bare `INSERT ... ON CONFLICT DO NOTHING` on `ai_run_events` initial + duplicate skip with zero `SELECT`, `workerDb` `INSERT (subject_id)` on `source_index_manifests`, `apiDb` 5-column `UPDATE` on `source_document_versions`); separate `CREATE OR REPLACE TRIGGER` (`v_verified_migration_owner` `TRIGGER` + `EXECUTE`) vs. runtime DML trigger-firing tests after revoking `PUBLIC EXECUTE` on existing non-extension trigger functions; and Restore Option A non-superuser replacement-DB restore (`MIGRATION_TARGET_DB`, `ALLOW_CONNECTIONS` state machine across cutover, Rename #2 compensating rollback, and post-cutover reverse rollback, plus `pgvector` `<=>` verification).

---

### 9.3 Test-Suite Organization

- **Ticket 08 & C2 suites (new suites):**
  - API integration suites execute against `apiDb`;
  - Worker integration suites execute against `workerDb`;
  - Learner-retrieval boundary tests execute against `learnerTestDb`;
  - Dedicated C2 runtime-privilege suite exercises all four identities (`ownerDb`, `apiDb`, `workerDb`, `learnerTestDb`) to prove both positive execution and negative privilege denials;
  - Privileged test setup and controlled catalog/post-run assertions use `ownerDb`.
- **Existing Ticket 03–07 integration suites:**
  - All existing integration test files remain completely untouched (zero connection refactoring, zero blanket waiver of ADR-10 Decision 3).

---

### 9.4 Rejected Alternatives & Rationale

- **Option 2 — Four-Connection Harness Plus Refactoring All Existing Ticket 03–07 Integration Test Files — REJECTED:** Expands Ticket 08 into a broad cross-ticket refactor across all existing Ticket 03–07 integration test files, introduces unnecessary regression risk, and requires an explicit exception to ADR-10 Decision 3's existing-test preservation rule when the dedicated C2 runtime-privilege suite can prove all runtime boundaries independently.
- **Option 3 — Owner-Only Global Setup Plus Ad-Hoc Runtime Connections in One Isolated Test File — REJECTED:** Leaves the broader Ticket 08 test architecture weakly structured and risks allowing Ticket 08 API/Worker integration suites to run silently on Owner-backed connections while only one isolated test file exercises runtime roles.

---

### 9.5 Relationship to Upstream Decisions & Scope Boundaries

- **Preserves all accepted decisions (zero reopenings or conflicts):**
  - **ADR-03**, **ADR-09 Decision 3**, **ADR-10 Decisions 1–8** (including **ADR-10 Decision 3** existing-test preservation and **C2 Decisions 1–4 Parts 1 & 2**) all remain **Accepted — Closed** and untouched.
- **Remaining open decisions (NOT resolved here):**
  - **C2 Decision 6 *(Open)*:** Backup/restore (`infra/scripts/restore-database.ps1` grant re-assertion) and local developer workflow (`.env.example`, `npm run dev:api` / `dev:worker`).
  - **Ticket 16/17 *(Deferred)*:** Production `ipa_learner_reader` membership assignment.
- **Architectural-record boundary:** This decision records the approved PG17 test-harness architecture only; the four connections, learner test-role provisioning, privilege-denial tests, and existing suite runs have **not** been implemented or executed in this step.

---

## Decision 10 — Backup/Restore Reconciliation & Local Developer Workflow (Readiness Audit Condition C2 — Decision 6)

### Part 1 — Dedicated Migrate-Service Reconciliation After Restore (Backup & Restore)

- **Status:** **Accepted — Closed** (2026-12-02)
- **Readiness Audit Condition:** **C2 — Decision 6, Part 1 Accepted & Closed** *(backup/restore role, grant, learner-view ownership, and password reconciliation finalized)*. **C2 Decision 6, Part 2** (`.env.example` & local developer workflow for `npm run dev:api` / `dev:worker`) remains **open**. *(ADR-09 Decision 3, ADR-10 Decisions 1–9, and C2 Decisions 1–5 remain **Accepted — Closed** and untouched; C3, C4, and Ticket 16/17 production `ipa_learner_reader` membership remain open.)*
- **Adopted Direction:** **Option 1 — Dedicated Migrate-Service Reconciliation After Restore, Amended by C2 Conflict 3 Restore Option A (Accepted — Closed, 2026-12-04): Controlled Non-Atomic Cutover with Explicit Recovery (`pg_restore --no-owner --no-privileges --no-comments --exit-on-error` into Empty Replacement DB → `docker compose run --rm -e "MIGRATION_TARGET_DB=$restoreDb" migrate` → `ALLOW_CONNECTIONS` State Machine & Two-Step Rename Cutover), Bound by Seven Mandatory Conditions.**

**Rationale:** `infra/scripts/backup-database.ps1` produces per-database custom-format dumps (`pg_dump -Fc`), which exclude cluster-wide PostgreSQL roles and credentials, while `infra/scripts/restore-database.ps1` currently restores with `--no-owner` and embeds an inline PowerShell SQL block for Ticket 07 learner-view ownership only. Restoring with `--no-owner --no-privileges` and delegating all post-restore migrations, role/grant/learner-view reconciliation, password synchronization (`provision-roles`), and state verification to the dedicated `migrate` service maintains one authoritative implementation in the repository, avoids duplicating the C2 Decision 4 grant matrix inside PowerShell, handles both same-host restores and bare-metal fresh-volume disaster recovery safely, and enforces a fail-closed restart gate for `api` and `worker`.

---

#### 10.1 Approved Post-Restore Workflow

1. Stop `api` and `worker` (`docker compose stop api worker`) so no runtime connections remain open during restoration.
2. Restore the database archive without trusting backup ownership or ACL metadata:
   ```bash
   pg_restore --clean --if-exists --no-owner --no-privileges
   ```
3. Execute the dedicated one-shot `migrate` service:
   ```bash
   docker compose run --rm migrate
   ```
   Inside `migrate` (running under Owner authority per C2 Decision 1), execute in strict order:
   1. Apply any pending database migrations (`applyMigrations`);
   2. Execute an **idempotent post-migration reconciliation** of PostgreSQL roles, least-privilege grants (C2 Decision 4 Parts 1 & 2), learner-view ownership, and **`ipa_lock_helper_owner` / `ipa_internal` function ownership, column grants, `SET search_path = pg_catalog, pg_temp`, and `EXECUTE` ACLs** (C2 Conflict 1 Accepted, 2026-12-04) — **independent of whether any new migrations were pending** (because a restored database may already record all migrations in `schema_migrations`);
   3. Execute `provision-roles` (C2 Decision 3) to validate and synchronize current `ipa_api` and `ipa_worker` runtime passwords from environment variables;
   4. Perform post-reconciliation verification of the effective PostgreSQL state;
   5. Exit with status `0` **only** if every required operation and verification check succeeds.
4. Restart `api` and `worker` **only** after `docker compose run --rm migrate` exits with status `0`.

`restore-database.ps1` orchestrates the restore and invokes `migrate`; it must **not** contain a duplicated SQL grant matrix.

- **C2 Conflict 3 Amendment — Restore Option A: Controlled Non-Atomic Cutover with Explicit Recovery (Accepted — Closed, 2026-12-04; Supersedes In-Place `--clean --if-exists` Above; Implementation & PG17 Verification Pending):**
  - *Why in-place `pg_restore --clean` fails under non-superuser `v_verified_migration_owner`:* `INHERIT FALSE, SET TRUE, ADMIN FALSE` grants zero `DROP` authority without entering the dedicated owner role, and `pg_restore` cannot switch roles per object (failing with `42501` on `ipa_lock_helper_owner`-owned functions, `ipa_learner_view_owner`-owned `learner_eligible_source_chunks`, dependent base tables, and superuser-owned `EXTENSION vector`).
  - *Accepted workflow:* (1) `docker compose stop api worker`; (2) trusted bootstrap creates a unique empty replacement DB (`<live_db>_restore_<ts>_<hex8>`, matching `<live_db>` encoding/locale, `OWNER = v_verified_migration_owner`), installs `CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public`, and reasserts `INHERIT FALSE, SET TRUE, ADMIN FALSE` memberships for `v_verified_migration_owner` in `ipa_lock_helper_owner` and `ipa_learner_view_owner`; (3) `pg_restore --no-owner --no-privileges --no-comments --exit-on-error` (removing `--clean --if-exists`) runs as `v_verified_migration_owner` into `<restore_db>`; (4) one-shot `docker compose run --rm -e "MIGRATION_TARGET_DB=$restoreDb" migrate` (secret-free DB-name override validated by `loadMigrationEnv()`, zero `.env` edits, zero CLI secrets) executes `applyMigrations`, Phase 1 (`current_user = v_verified_migration_owner`), Phase 2A (`SET LOCAL ROLE ipa_lock_helper_owner` → verify → reconcile → `SET LOCAL ROLE <quoted_migration_owner>` → verify), Phase 2B (`SET LOCAL ROLE ipa_learner_view_owner` → verify → reconcile → `SET LOCAL ROLE <quoted_migration_owner>` → verify), `provision-roles`, and full pre-cutover effective-state + `pg_db_role_setting` parity verification on `<restore_db>`; (5) after `migrate` exits `0`, trusted bootstrap (connected to maintenance DB `postgres`, outside a transaction block — PG17 prohibits `ALTER DATABASE` inside transactions) executes the **`ALLOW_CONNECTIONS` state machine**: set `ALLOW_CONNECTIONS false` on both `<live_db>` (`v_live_oid`) and `<restore_db>` (`v_restore_oid`), terminate residual sessions, assert `datallowconn = false` + `0` sessions + matching OIDs, execute Rename #1 (`<live_db> → <live_db_pre_restore_<id>>`) and Rename #2 (`<restore_db> → <live_db>`), verify OIDs (`<live_db>` = `v_restore_oid`, backup = `v_live_oid`, both still `datallowconn = false` since rename never changes `datallowconn`), explicitly execute `ALTER DATABASE <live_db> ALLOW_CONNECTIONS true;` (assert `datallowconn = true`, keeping backup `datallowconn = false` until operator-authorized drop), and only then restart `api` and `worker`.
  - *Explicit recovery paths (8-scenario fail-closed matrix):* Any failure in Steps 1–4 leaves `<live_db>` (`v_live_oid`, `datallowconn = true`) 100% untouched. If Rename #1 fails, both DBs remain `datallowconn = false` requiring explicit operator diagnosis and `ALLOW_CONNECTIONS true` before resuming. If Rename #2 fails after Rename #1, keep services stopped, run `ALTER DATABASE <live_db_pre_restore_<id>> ALLOW_CONNECTIONS true;` and compensating rename back to `<live_db>`, verify `v_live_oid` & `datallowconn = true`, and exit non-zero (halting with exact names, OIDs, and `datallowconn` values if compensating rename fails). If runtime startup or post-cutover verification fails, stop services and execute reverse two-step rollback (`ALLOW_CONNECTIONS false` on replacement + terminate sessions → `ALLOW_CONNECTIONS true` on backup → rename replacement to `<live_db>_failed_cutover_<id>` → rename backup to `<live_db>` → verify `v_live_oid` & `datallowconn = true`). Never drop `<live_db_pre_restore_<id>>` automatically.

---

#### 10.2 Seven Mandatory Conditions

##### Condition 1 — Single Source of Truth

- Role definitions, role attributes, grants, and ownership policies live exclusively in the repository's authoritative migration, reconciliation, and provisioning mechanisms.
- Never duplicate the C2 Decision 4 `ipa_api` and `ipa_worker` grant matrix inside `infra/scripts/restore-database.ps1`.
- `restore-database.ps1` orchestrates backup restoration and invokes the dedicated `migrate` service rather than independently implementing PostgreSQL security policy.

##### Condition 2 — Do Not Trust Backup Ownership or ACLs

- Restore using `--no-owner --no-privileges --no-comments --exit-on-error` into an empty replacement database (C2 Conflict 3 Restore Option A Accepted, 2026-12-04 — removing `--clean --if-exists` and upgrading `restore-database.ps1:63`'s current `--no-owner` flag during implementation).
- Never rely on object ownership or ACL metadata inherited from an older backup archive.
- Post-restore reconciliation must establish the exact ownership and privilege posture required by the current accepted architecture.

##### Condition 3 — Idempotent Reconciliation (Independent of Pending Migrations)

- Post-migration reconciliation must be safe to execute repeatedly and must work when restoring backups created under older application/database versions.
- Repeated execution must converge deterministically to the currently approved role, grant, and ownership policy without accumulating unintended grants or leaving inconsistent state.
- **Explicit independence from pending migrations:** Never assume migration execution alone performs reconciliation — a restored database may already contain all entries in `schema_migrations` (causing `applyMigrations` to be a no-op), so reconciliation must execute independently on every restore.

##### Condition 4 — Learner View Ownership

- Re-establish and verify the intended owner and access configuration of `learner_eligible_source_chunks`.
- **Verified repository evidence (`database/migrations/0012_grounded_retrieval_index.sql:18-19, 643-657`, `infra/scripts/restore-database.ps1:76-99`, `services/api/test/retrieval-pg17-security-concurrency.test.ts:385-399`):** The authoritative dedicated owner of `learner_eligible_source_chunks` (`security_barrier = true, security_invoker = false`) is **`ipa_learner_view_owner`** (`NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`, holding `SELECT` strictly on its 4 base tables: `source_chunks`, `instructor_amendments`, `curriculum_versions`, `amendment_version_compatibilities`), while **`ipa_learner_reader`** is strictly the consumer role holding `SELECT` only on `learner_eligible_source_chunks` (never the view owner).
- Preserve all established learner retrieval security boundaries (including RLS and view behavior) and preserve C2 Decision 4, Part 2 untouched: neither `ipa_api` nor `ipa_worker` receives `ipa_learner_reader` membership in Ticket 08.

##### Condition 5 — Runtime Password Synchronization

- Execute `provision-roles` inside the dedicated `migrate` workflow to synchronize `ipa_api` and `ipa_worker` against their respective current runtime password environment variables.
- Preserve every C2 Decision 3 security requirement:
  - Separate credentials and environment variables for `ipa_api` and `ipa_worker`;
  - Validate both passwords before enabling `LOGIN` on either runtime role;
  - Zero empty, default, hardcoded, or shared fallback passwords;
  - Zero password exposure in logs, error messages, command-line arguments, SQL diagnostics, or audit events;
  - Never enable `LOGIN` before validation and synchronization succeed;
  - Fail closed if provisioning fails.

##### Condition 6 — Strict Startup Gate (Fail Closed)

- Neither `api` nor `worker` may start or restart until the entire post-restore `migrate` workflow succeeds.
- Any failure in migrations, role reconciliation, grant reconciliation, learner-view ownership reconciliation, `provision-roles`, or post-reconciliation verification must cause `migrate` to exit non-zero.
- On failure, `restore-database.ps1` must stop and report the failure **without** starting `api` or `worker`, and without introducing automatic destructive recovery, volume resets, or database recreation.
- *(Verified existing-script implementation gap: `infra/scripts/restore-database.ps1:64-68, 105-108` currently runs `docker compose start api worker` inside error branches before throwing; during C2 implementation, those error branches must be changed so `restore-database.ps1` fails closed and leaves `api` and `worker` stopped when restore or reconciliation fails.)*

##### Condition 7 — Verify the Effective PostgreSQL State

After reconciliation completes, verify actual effective PostgreSQL state (never relying solely on zero-error SQL execution or treating Owner-level checks as proof of runtime effective privileges):
- Expected role existence (`ipa_api`, `ipa_worker`, `ipa_lock_helper_owner`, `ipa_learner_view_owner`, `ipa_learner_reader`) and exact non-owner role attributes;
- Runtime `LOGIN` configuration and separate `ipa_api` / `ipa_worker` identities;
- Effective table privileges for `ipa_api` and `ipa_worker` matching C2 Decision 4, Part 1 (including `ipa_worker` strictly `SELECT`-only on all 5 locked domain tables);
- Sequence privileges matching C2 Decision 4, Part 2 (zero additional runtime sequence grants);
- Intended ownership of `learner_eligible_source_chunks` (`ipa_learner_view_owner`) and consumer `SELECT` on `ipa_learner_reader`;
- Intended ownership and configuration of `ipa_internal` helpers (C2 Conflict 1 Accepted, 2026-12-04): `prosecdef = true`, `proowner = ipa_lock_helper_owner`, `proconfig @> ARRAY['search_path=pg_catalog, pg_temp']`, `ipa_lock_helper_owner` owns zero tables with zero `CREATE`/`LOGIN`/`BYPASSRLS`/`TEMP` and zero membership from runtime roles, `PUBLIC` and `ipa_learner_reader` have zero `EXECUTE`, and only exact intended runtime roles hold `EXECUTE`;
- Reconciled `public.source_index_manifests` privileges and safeguards for `ipa_api` (C2 Conflict 2 Accepted — Option A1, 2026-12-04): post-restore reconciliation must explicitly revoke any broader table-level `INSERT`/`UPDATE` privileges from `ipa_api`, reapply exact `SELECT`, `INSERT (subject_id)`, and `UPDATE (status, last_error, updated_at)` grants, verify both `source_index_manifests_api_update_guard` and `source_index_manifests_indexed_requires_gen_chk` exist and are enabled, and verify exact direct catalog grants **and** effective privileges (`has_table_privilege` / `has_column_privilege`, accounting for role memberships and `PUBLIC`);
- Relevant RLS and learner-view access boundaries;
- AI provenance immutability protections (ADR-09 Decision 3);
- Absence of `ipa_learner_reader` membership on both `ipa_api` and `ipa_worker`;
- Absence of unintended ownership, elevated privileges, or prohibited capabilities (`TRUNCATE`, `TRIGGER`, `REFERENCES`, trigger modification) on runtime roles;
- **C2 Conflict 3 Post-Restore Checks (Accepted — Closed — Option A, 2026-12-04; Implementation & 7 PG17 Empirical Gates Pending):** NULL-safe catalog ACL + `'public'` effective-privilege agreement checks (`COALESCE(..., acldefault(...))`, lowercase `'public'`, non-`NULL` `datacl` and non-extension `proacl`, G1 schema policy on `public` & `ipa_internal`, inventory-based sequence audit with `acldefault('s', relowner)`, PG17 `pg_default_acl` `('r', 'S', 'f', 'T', 'n')` clean state), `pg_db_role_setting` parity, `pg_auth_members` exact production allowlist (`v_verified_migration_owner → ipa_lock_helper_owner` & `ipa_learner_view_owner`, both `INHERIT FALSE, SET TRUE, ADMIN FALSE`), and verified **absence** of test-only `ipa_t8_learner_test` from production `pg_roles` and `pg_database.datacl`.

Verification must stay compatible with the Owner / `ipa_api` / `ipa_worker` / learner-test role separation (never using Owner credentials as runtime credentials).

---

#### 10.3 Rejected Alternatives & Rationale

- **Option 2 — Expand Inline PowerShell `$reassertSql` in `restore-database.ps1` — REJECTED:** Duplicates the entire C2 Decision 4 `ipa_api` / `ipa_worker` grant matrix inside a PowerShell string, creating severe drift risk whenever future migrations (Tickets 09–18) add tables or revise privileges.
- **Option 3 — Switch Backups to `pg_dumpall` Without Post-Restore Reconciliation — REJECTED:** Restoring cluster-wide role/ACL state directly from historical dumps risks replaying stale privileges, obsolete role attributes, or mismatched credentials across environments instead of converging deterministically to the current security policy.

---

#### 10.4 Preserved Upstream Decisions & Open Part 2 Continuation

- **Preserves all previously accepted decisions (zero reopenings or modifications):**
  - **ADR-09 Decision 3** (AI provenance immutability & Runtime-vs-Owner boundary) — **Accepted — Closed**.
  - **ADR-10 Decisions 1–9** (including **C2 Decisions 1–5** and **C2 Decision 4 Parts 1 & 2**) — **Accepted — Closed**.
- **Still open — NOT finalized by this Part 1 decision:**
  - **Decision 10, Part 2 (`C2 Decision 6` continuation — Open):** `.env.example` variable layout and local developer workflow (`npm run dev:api` / `npm run dev:worker`, `docker-compose.override.yml`).
  - **Ticket 16/17 *(Deferred)*:** Production `ipa_learner_reader` membership assignment.
- **Architectural-record boundary:** This entry documents the approved backup/restore reconciliation architecture only; `restore-database.ps1`, `docker-compose.yml`, migrations, reconciliation scripts, and tests have **not** been modified or executed.

---

### Part 2 — Explicit Role-Specific Environment Contract & Local Development

- **Status:** **Accepted — Closed** (2026-12-02) *(Completes Decision 10 / C2 Decision 6 alongside Part 1, closing all six architectural C2 decisions — C2 Decisions 1–6 — while implementation and verification remain pending.)*
- **Readiness Audit Condition:** **C2 — Decision 6 (Parts 1 & 2) Accepted & Closed (C2 Architectural Design Complete).** *(Implementation and verification of C2 remain pending authorization. Readiness Audit conditions **C3** — offline CI pipeline — and **C4** — Ticket 02 local model selection — remain open; production `ipa_learner_reader` membership remains deferred to **Ticket 16/17**. ADR-09 Decision 3, ADR-10 Decisions 1–9, and Decision 10 Part 1 remain **Accepted — Closed** and untouched.)*
- **Adopted Direction:** **Option 1 — Explicit Role-Specific Environment Contract (`MIGRATION_DATABASE_URL`, `API_DATABASE_URL`, `WORKER_DATABASE_URL` + Migration-Only `POSTGRES_API_PASSWORD` / `POSTGRES_WORKER_PASSWORD`), Bound by Eight Mandatory Conditions.**

**Rationale:** Eliminates ambiguous shared `DATABASE_URL` usage across Owner, API, and Worker processes, prevents accidental cross-role or Owner credential fallback in both Docker Compose and local development, isolates migration/seeding/provisioning from unrelated API secrets such as `SESSION_SECRET`, and enforces fail-fast PostgreSQL runtime identity parity locally and in production.

---

#### 10.5 Approved Role-Specific Environment Contract

Adopt three explicit role-specific database connection variables plus two migration-only runtime password provisioning variables:

| Environment Variable | Role / Purpose | Authorized Consumer(s) | Prohibited Consumer(s) |
|---|---|---|---|
| `MIGRATION_DATABASE_URL` | Owner-privileged DB connection | Dedicated `migrate` service (`migrate.ts`, `seed.ts`, `provision-roles`, post-restore reconciliation) **only** | `api` (`index.ts`), `worker` (`worker.ts`) |
| `POSTGRES_API_PASSWORD` | Password synced onto `ipa_api` by `provision-roles` | Dedicated `migrate` service **only** | `api`, `worker` |
| `POSTGRES_WORKER_PASSWORD` | Password synced onto `ipa_worker` by `provision-roles` | Dedicated `migrate` service **only** | `api`, `worker` |
| `API_DATABASE_URL` | Runtime DB connection authenticating as `ipa_api` | API container & local `npm run dev:api` (`services/api/src/index.ts`) **only** | `worker`, `migrate` |
| `WORKER_DATABASE_URL` | Runtime DB connection authenticating as `ipa_worker` | Worker container & local `npm run dev:worker` (`services/api/src/worker.ts`) **only** | `api`, `migrate` |

**Per-process contract boundaries:**
1. **Migration, Seed & Provisioning (`migrate`, `seed`, `provision-roles`):** Uses a dedicated migration environment contract whose database connection variable is strictly `MIGRATION_DATABASE_URL` (plus `POSTGRES_API_PASSWORD` and `POSTGRES_WORKER_PASSWORD` for `provision-roles`, and `SEED_FORMATEUR_*` for seeding). Must **not** require `SESSION_SECRET` or unrelated API/Worker runtime secrets.
2. **API (`services/api/src/index.ts`):** Reads strictly `API_DATABASE_URL`; authenticates exclusively as PostgreSQL role `ipa_api`; never falls back to `DATABASE_URL`, `MIGRATION_DATABASE_URL`, or `WORKER_DATABASE_URL`.
3. **Worker (`services/api/src/worker.ts`):** Reads strictly `WORKER_DATABASE_URL`; authenticates exclusively as PostgreSQL role `ipa_worker`; never falls back to `DATABASE_URL`, `MIGRATION_DATABASE_URL`, or `API_DATABASE_URL`.
4. **Local Development (`services/api/.env` + `docker-compose.override.yml`):** Enforces the exact same role-specific URLs and PostgreSQL identities (`ipa_api` for `npm run dev:api`, `ipa_worker` for `npm run dev:worker`, zero Owner fallback).

---

#### 10.6 Eight Mandatory Conditions

##### Condition 1 — Strict Environment Contracts

- Each process (`migrate`/`seed`/`provision-roles`, `api`, `worker`) must have an explicit, independent environment schema.
- Missing required variables or invalid/incompatible configuration must cause startup or execution to fail clearly (fail-fast).
- Never silently substitute another role's connection variable.

##### Condition 2 — No Fallback Across Roles

- API uses only `API_DATABASE_URL`; Worker uses only `WORKER_DATABASE_URL`; migration/seed/provisioning uses only `MIGRATION_DATABASE_URL`.
- Do not retain a generic `DATABASE_URL` fallback in runtime connection resolution (`index.ts`, `worker.ts`).
- Never fall back to Owner credentials for convenience; missing role-specific configuration must fail closed.

##### Condition 3 — No Credential Leakage

- API and Worker must never inherit Owner credentials (`MIGRATION_DATABASE_URL`, `POSTGRES_PASSWORD`) or runtime-password provisioning secrets (`POSTGRES_API_PASSWORD`, `POSTGRES_WORKER_PASSWORD`).
- Even when `services/api/.env` (or root `.env`) holds configuration for multiple local processes, each process must receive **only** the variables it is authorized to use.
- Never assume that reading one variable prevents access to other inherited environment variables in `process.env`; explicitly distinguish env-file availability from the environment actually passed to a process.
- Never expose passwords or credential-bearing connection strings in logs, error messages, CLI arguments, audit events, or diagnostics.

##### Condition 4 — Migration Isolation

- `migrate`, `seed`, and `provision-roles` must use the dedicated migration environment contract.
- They must not require `SESSION_SECRET` or unrelated API runtime secrets (`MAX_PAGES`, etc.).
- Preserve the dedicated `migrate` container's exclusive access to Owner credentials (C2 Decision 1), idempotent seeding, and all C2 Decision 3 password validation, synchronization, and fail-closed rules.

##### Condition 5 — Docker Compose Isolation

- `docker-compose.yml` must inject strictly the environment variables required by each container:
  - `migrate`: `MIGRATION_DATABASE_URL`, `POSTGRES_API_PASSWORD`, `POSTGRES_WORKER_PASSWORD`, and `SEED_FORMATEUR_*`;
  - `api`: `API_DATABASE_URL` and legitimate API runtime configuration (never Owner credentials, never `WORKER_DATABASE_URL`, never provisioning passwords);
  - `worker`: `WORKER_DATABASE_URL` and legitimate Worker runtime configuration (never Owner credentials, never `API_DATABASE_URL`, never provisioning passwords).
- Preserve the approved startup dependency chain: PostgreSQL healthy → `migrate` completes migrations, reconciliation, seeding, and `provision-roles` (`service_completed_successfully`) → `api` and `worker` start.

##### Condition 6 — Local Development Parity

- Local host development must enforce the exact same database-role boundaries as Docker Compose and production:
  - `npm run dev:api` runs using `API_DATABASE_URL` and authenticates as `ipa_api`;
  - `npm run dev:worker` runs using `WORKER_DATABASE_URL` and authenticates as `ipa_worker`;
  - Neither local workflow may fall back to Owner credentials.
- Do not create unnecessary `.env.api`, `.env.worker`, or `.env.migrate` files unless repository evidence demonstrates that the existing environment-loading architecture cannot safely isolate each local process's environment (see §10.7 Conflict 2 below).
- Each local process must receive only its authorized environment variables.

##### Condition 7 — Fail-Fast Identity Verification

- Verify the **effective PostgreSQL identity** (`current_user` / role check), not merely the presence or name of an environment variable:
  - API startup / DB initialization must confirm its effective database identity is `ipa_api`;
  - Worker startup / DB initialization must confirm its effective database identity is `ipa_worker`.
- Any unexpected database identity (including Owner or the peer runtime role) must fail startup/initialization immediately — never silently continuing under Owner or another role.
- Preserve `NOINHERIT`, `NOBYPASSRLS`, and least-privilege role boundaries.

##### Condition 8 — Preserve Existing Workflows

- Inspect every existing consumer of `DATABASE_URL` and `loadEnv()` before modifying or removing generic `DATABASE_URL` usage (audited in §10.7 below).
- Preserve all four mandatory offline CI test layers (ADR-10 Decision 3), the four-connection PG17 test harness (C2 Decision 5), and all existing Ticket 03–07 integration test workflows untouched.
- Never silently introduce an uncoordinated duplicate configuration contract; document compatibility conflicts explicitly for controlled resolution during implementation.

---

#### 10.7 Verified Repository Audit — Existing `DATABASE_URL` & Local-Env Conflicts (Implementation Follow-Ups)

Read-only inspection across `services/api/src/`, `services/api/scripts/`, `services/api/test/`, `services/api/package.json`, `docker-compose.yml`, and `.env.example` surfaced three concrete compatibility conflicts that must be addressed cleanly during C2 implementation (never silently patched here):

1. **Conflict 1 — Existing `loadEnv()` & `DATABASE_URL` coupling across untouched Ticket 03–07 tests:**
   - `services/api/test/env.unit.test.ts:2-24` tests `loadEnv({ DATABASE_URL: "...", ... })`;
   - `services/api/test/test-env.ts:5,10` sets `process.env.DATABASE_URL` (`TEST_DATABASE_URL`);
   - `services/api/test/fixtures.ts:7,11` calls `loadEnv()` and `createDb(apiEnv)`;
   - `services/api/test/amendments-version-progression.test.ts:230` passes `DATABASE_URL: TEST_DATABASE_URL`, and `curriculum-service.test.ts`, `migration-0009-constraints.test.ts`, `retrieval-pg17-security-concurrency.test.ts`, and `global-setup.ts` import `TEST_DATABASE_URL`.
   - *Required implementation follow-up:* Because C2 Decision 5 / ADR-10 Decision 3 preserve all existing Ticket 03–07 test files untouched while Condition 2 forbids `DATABASE_URL` fallback in runtime `index.ts` and `worker.ts`, implementation must cleanly separate role-specific loaders (`loadApiEnv()` → `API_DATABASE_URL`, `loadWorkerEnv()` → `WORKER_DATABASE_URL`, `loadMigrationEnv()` → `MIGRATION_DATABASE_URL`) and resolve `loadEnv()` / `test/env.unit.test.ts` / `fixtures.ts` compatibility without weakening runtime zero-fallback enforcement or breaking existing Ticket 03–07 test suites.
2. **Conflict 2 — Local dev `--env-file-if-exists` inherits all keys from shared `.env` files into `process.env`:**
   - `services/api/package.json:7-8` currently defines:
     - `"dev": "tsx watch --env-file-if-exists=../../.env --env-file-if-exists=.env src/index.ts"`
     - `"dev:worker": "tsx watch --env-file-if-exists=../../.env --env-file-if-exists=.env src/worker.ts"`
   - Node's `--env-file-if-exists` loads **every key** from both root `.env` and `services/api/.env` into the child process's `process.env` — meaning `dev:api` and `dev:worker` would inherit `MIGRATION_DATABASE_URL`, `POSTGRES_PASSWORD`, `POSTGRES_API_PASSWORD`, `POSTGRES_WORKER_PASSWORD`, and the peer service's DB URL, directly conflicting with Conditions 3 and 6 (*"each process must receive only the variables it is authorized to use"*).
   - *Required implementation follow-up:* Because Node's raw `--env-file-if-exists` cannot filter keys out of a shared `.env` file, C2 implementation must explicitly choose between (a) a thin allowlist-filtering local dev launcher script that reads `.env` / `services/api/.env` and spawns `tsx` with strictly the target role's authorized env subset, or (b) narrowly scoped local env files if explicitly justified by Condition 6 — without allowing `dev:api` or `dev:worker` to inherit unauthorized credentials.
3. **Conflict 3 — `createDb(env)` and migration/seed scripts hard-coded to `loadEnv()` + `env.DATABASE_URL`:**
   - `services/api/src/db/client.ts:12-13` (`createDb(env: ApiEnv)`) reads `env.DATABASE_URL`;
   - `services/api/src/index.ts:8,17`, `services/api/src/worker.ts:14,23`, `services/api/scripts/migrate.ts:58-59`, and `services/api/scripts/seed.ts:34-35` all call `loadEnv()` and `env.DATABASE_URL`.
   - *Required implementation follow-up:* Update `createDb` (or add typed role-bound DB factory helpers) and migrate `index.ts`, `worker.ts`, `migrate.ts`, `seed.ts`, and `provision-roles` onto their respective strict role-specific contracts with fail-fast PostgreSQL identity verification (Condition 7), while preserving `fixtures.ts` compatibility for untouched legacy Ticket 03–07 integration tests.

---

#### 10.8 Rejected Alternatives & Rationale

- **Option 2 — Keep Generic `DATABASE_URL` Inside `src/env.ts` Plus Mandatory Separate `.env.api` / `.env.worker` / `.env.migrate` Files — REJECTED:** Retains an ambiguous generic `DATABASE_URL` contract inside runtime code (making cross-role or Owner misconfiguration harder to detect by name) and mandates three extra git-ignored local `.env.*` files upfront even before evaluating a single scoped launcher over `services/api/.env`.
- **Option 3 — Enforce Role-Specific URLs in Docker Compose Only While Using Owner `DATABASE_URL` in Local Dev — REJECTED:** Breaks parity between local development and Docker/production, allowing developers to write SQL queries that succeed locally under Owner privileges and fail only later under `ipa_api` or `ipa_worker` in CI or deployment.

---

#### 10.9 Preserved Upstream Decisions & Architectural-Only Boundary

- **Preserves all previously accepted decisions (zero reopenings or modifications):**
  - **ADR-09 Decision 3** (AI provenance immutability & Runtime-vs-Owner boundary) — **Accepted — Closed**.
  - **ADR-10 Decisions 1–9** (including **C2 Decisions 1–5** and **C2 Decision 4 Parts 1 & 2**) and **Decision 10 Part 1** (**C2 Decision 6 Part 1**) — **Accepted — Closed**.
- **Architectural-record boundary:** All six C2 architectural decisions (**C2 Decisions 1–6**) are now **Accepted — Closed** in design. No application code, `src/env.ts`, `index.ts`, `worker.ts`, `docker-compose.yml`, Dockerfile, `.env.example`, npm script, restore script, migration, PostgreSQL role, or test has been modified or executed in this documentation step.

---

## Decision 11 — CI Platform & Execution Model (Readiness Audit Condition C3 — Decision 1)

- **Status:** **Accepted — Closed** (2026-12-02)
- **Readiness Audit Condition:** **C3 — Decision 1 Accepted & Closed** *(hybrid CI platform and execution model finalized)*. **Implementation and verification of CI remain pending** (and any remaining C3 workflow/pinning/caching operational details remain separate from this platform decision; Readiness Audit condition **C4** — Ticket 02 local model selection — remains open). *(ADR-09 Decision 3, ADR-10 Decisions 1–10, C1, and C2 Decisions 1–6 remain **Accepted — Closed** and untouched.)*
- **Adopted Direction:** **Option 1 — Hybrid Execution Model: GitHub Actions (`.github/workflows/ci.yml` on `ubuntu-latest` with Docker) for Automated PR/Push Gating + Matching Repository-Native Local Offline Runner (`infra/scripts/run-ci.ps1` / `npm run ci`), Bound by Eight Mandatory Conditions.**

**Rationale:** Connects directly to the repository's existing GitHub remote (`github.com/yahya-salhi/IPA.git`) for automated pull-request and push gating without blocking on centre Windows Server / self-hosted runner availability, while providing an identical repository-native local offline runner capable of executing all four deterministic CI layers without internet access once dependencies and Docker images are cached locally — keeping both paths anchored to one authoritative test definition and keeping the local Ollama smoke benchmark strictly separate from CI.

---

### 11.1 Three Distinct Verification Surfaces

Explicitly separate three execution paths with distinct roles:

1. **GitHub Actions Automated PR/Push Gating (`.github/workflows/ci.yml` on `ubuntu-latest` with Docker):**
   - Triggers automatically on relevant pushes and pull requests;
   - Executes all four mandatory deterministic CI layers using Docker (`pgvector/pgvector:0.8.0-pg17` for PostgreSQL 17 and `redis:7-alpine` for Redis 7);
   - Uses `MockProvider` exclusively with zero LLM/cloud provider network calls and zero provider API keys;
   - Fails the workflow whenever any mandatory layer fails.
2. **Repository-Native Local Offline Runner (e.g., `infra/scripts/run-ci.ps1` / `npm run ci`):**
   - Executes the exact same four mandatory test layers using the exact same authoritative repository test definitions and commands as GitHub Actions;
   - Once package dependencies and required Docker images (`pgvector/pgvector:0.8.0-pg17`, `redis:7-alpine`) are cached locally, executes the complete four-layer suite with **zero internet access** and **zero silent downloads or image pulls**.
3. **Separate Non-CI Local Ollama Smoke Benchmark (Preserved from ADR-10 Decision 3 §3.3):**
   - Remains strictly outside CI (never gated inside `.github/workflows/ci.yml` or the mandatory four-layer offline CI runner); executed locally/manually against the Ticket 02-selected local Ollama model.

---

### 11.2 Eight Mandatory Conditions

#### Condition 1 — One Authoritative Test Definition

- Maintain **one** authoritative definition of the four mandatory test layers, their commands, and their execution order inside the repository.
- Both GitHub Actions and the local offline runner must delegate to shared repository scripts or equivalent shared orchestration — never duplicating independent command lists that can drift apart.
- Platform-specific bootstrap/setup may differ between `ubuntu-latest` and Windows PowerShell where necessary, but test definitions and pass/fail criteria must remain identical.

#### Condition 2 — Exact Four-Layer Parity

Both execution paths must run the exact same four mandatory layers in strict sequential order:

1. **Layer 1 — Pure Unit & Static Checks:** Python `pytest`, `mypy --strict`, and `ruff` (`services/ai-engine`), plus Node/Vitest pure unit tests (`vitest.unit.config.ts`) and static lint/format checks; zero database and zero network dependency.
2. **Layer 2 — PostgreSQL 17 Integration Tests:** Real PostgreSQL (`pgvector/pgvector:0.8.0-pg17`) covering migrations, schema, triggers, privilege/ownership boundaries, concurrency, the approved four-connection `ownerDb` / `apiDb` / `workerDb` / `learnerTestDb` harness (C2 Decision 5), and C2 runtime privilege + ADR-09 Decision 3 provenance immutability checks.
3. **Layer 3 — API / Worker E2E & Security Tests:** Real PostgreSQL (`pgvector/pgvector:0.8.0-pg17`) and real Redis (`redis:7-alpine`), `MockProvider` exclusively, verifying API/Worker workflows, authorization, IDOR, failure recovery, outbox/job processing, and security/redaction boundaries.
4. **Layer 4 — React UI & Build Verification:** React Testing Library + Vitest (`apps/web`), TypeScript checks (`tsc -p tsconfig.json`), and Vite production build (`vite build`).

The local runner must never skip, substitute, or silently weaken any mandatory layer.

#### Condition 3 — Real PostgreSQL and Redis

- Never replace PostgreSQL integration tests with mocked DB implementations, and never replace Redis-dependent transport/E2E tests with an in-memory mock where real Redis behavior is under test.
- Pin exact approved images: **`pgvector/pgvector:0.8.0-pg17`** and **`redis:7-alpine`**.
- Preserve real PostgreSQL role separation and effective-privilege verification (C2 Decisions 1–6).
- Use isolated ephemeral test containers/resources and deterministic cleanup without touching unrelated local databases or persistent volumes.

#### Condition 4 — Strict Zero-LLM-Network Execution

- Use `MockProvider` exclusively (`AI_PROVIDER=mock`, `AI_ALLOW_CLOUD_PROVIDERS=false`) across both CI execution paths.
- Zero calls to Ollama, OpenAI, Gemini, Anthropic/Claude, OpenRouter, or any other external or local model provider during mandatory four-layer CI execution.
- Require zero external LLM API keys or provider credentials in CI.
- Keep the mandatory suite 100% deterministic and independent of model availability, GPU access, or provider network availability, preserving the separate local Ollama smoke benchmark strictly outside CI (ADR-10 Decision 3).

#### Condition 5 — Local Offline Execution

- Once required package dependencies and Docker images (`pgvector/pgvector:0.8.0-pg17`, `redis:7-alpine`) are available locally, the complete local runner must execute without internet access.
- During offline execution, the runner must **never** silently invoke package installation (`npm ci` / `pip install`), `docker pull`, remote downloads, or external service calls.
- If a required local dependency or Docker image is missing, fail clearly naming the missing prerequisite and stop rather than silently accessing the network.
- Document one-time dependency/image preparation and caching separately from offline execution; never claim initial dependency install or image pull is offline unless independently verified.

#### Condition 6 — Docker Service Readiness

- Verify PostgreSQL and Redis are healthy before dependent test layers execute, using Docker health checks or equivalent bounded readiness probes (`pg_isready` / `SELECT 1` and `redis-cli ping`) — never relying on container creation alone.
- Fail clearly if any required service fails to become ready within a bounded timeout, preserving the pinned PostgreSQL and Redis image versions.

#### Condition 7 — Fail-Fast and Meaningful Reports

- Any failure in any mandatory layer fails the overall CI run; dependent later layers must **not** execute after an earlier layer fails.
- Preserve clear test output, failure diagnostics, and relevant logs while never exposing passwords, credentials, connection strings, or provider secrets in CI logs.
- Clearly distinguish in final output between full pass, test failure, and missing local prerequisites; never report a partially executed suite as a successful full CI run.

#### Condition 8 — No Premature Self-Hosted Runner Dependency

- GitHub-hosted `ubuntu-latest` runners are the approved initial automated CI execution environment.
- Do not block automated GitHub Actions CI on the centre's Windows Server, LAN, or self-hosted runner availability.
- Keep the local PowerShell runner available for offline development and local verification; a self-hosted runner may be evaluated later under a separate ADR if institutional security or data-residency requirements justify it.

---

### 11.3 Rejected Alternatives & Rationale

- **Option 2 — Self-Hosted Windows Server / LAN Runner Only — REJECTED:** Makes automated PR/push CI dependent on centre Windows Server access and self-hosted runner operations (currently unavailable alongside pending Ticket 02 server access), introducing premature infrastructure complexity.
- **Option 3 — Local Verification Script Only (No `.github/workflows/`) — REJECTED:** Provides local offline verification but leaves the GitHub repository without automated PR/push gating across all four mandatory layers.

---

### 11.4 Verified Repository Evidence Affecting Hybrid CI Implementation (Follow-Ups)

Read-only inspection of the repository identified four concrete implementation details to address when C3 implementation is authorized (not modified in this documentation step):

1. **Combined Layer 2 + Layer 3 test script in `services/api/package.json`:** Currently `services/api/package.json` defines only `test:unit` (`vitest.unit.config.ts`) and `test` (`vitest run`, running all unit + PG17 + Redis suites together). Enforcing Condition 2's strict sequential Layer 1 → Layer 2 → Layer 3 → Layer 4 fail-fast ordering requires explicit Layer 2 vs. Layer 3 runner configuration without altering existing Ticket 03–07 test files (C2 Decision 5 / ADR-10 Decision 3).
2. **Implicit Docker image pulls in existing test harnesses:** Both `services/api/test/global-setup.ts:15` (`docker run ... pgvector/pgvector:0.8.0-pg17`) and `services/api/test/bullmq-transport.test.ts:20` (`docker run ... redis:7-alpine`) run `docker run` without `--pull=never`. To enforce Condition 5 strictly during offline local runs, the local runner must pre-verify local image presence (`docker image inspect`) before invoking test layers so Docker never silently pulls images from the network.
3. **Python toolchain sits outside npm workspaces:** `services/ai-engine/pyproject.toml` pins `requires-python = ">=3.12"` and `[dependency-groups] dev` (`pytest`, `pytest-asyncio`, `ruff`, `mypy`, `types-openpyxl`), whereas root `package.json` currently orchestrates Node workspaces only (`build`, `test`, `lint`, `format:check`). Shared CI orchestration must invoke both Python Layer 1 checks and Node workspaces cleanly across `ubuntu-latest` and Windows PowerShell.
4. **Zero existing CI configuration:** Confirmed no `.github/workflows/` directory and no `infra/scripts/run-ci.ps1` or root `ci` script exist yet; both will be authored together against one shared test definition during implementation.

---

### 11.5 Preserved Upstream Decisions & Architectural-Only Boundary

- **Preserves all previously accepted decisions (zero reopenings or modifications):** ADR-09 Decision 3, ADR-10 Decisions 1–10 (including ADR-10 Decision 3, C1, and all six C2 Decisions 1–6) remain **Accepted — Closed** and untouched.
- **Architectural-record boundary:** This decision records the approved CI platform and execution model only; `.github/workflows/ci.yml`, `infra/scripts/run-ci.ps1`, `package.json` scripts, and CI test runs have **not** been created, modified, or executed.

---

## Decision 12 — Workflow Topology, Layer Targets & Pinning (Readiness Audit Condition C3 — Decision 2)

- **Status:** **Accepted — Closed** (2026-12-02)
- **Readiness Audit Condition:** **C3 — Decision 2 Accepted & Closed (C3 Architectural Design Complete alongside C3 Decision 1).** *(Actual CI workflow/runner implementation and execution remain pending authorization. Readiness Audit condition **C4** — Ticket 02 local model selection for supplementary non-CI Ollama evaluation — remains open. ADR-09 Decision 3, ADR-10 Decisions 1–11, C1, C2 Decisions 1–6, and C3 Decision 1 remain **Accepted — Closed** and untouched.)*
- **Adopted Direction:** **Option 1 — Four Independent Sequential Fail-Fast GitHub Actions Jobs (`layer1` → `layer2` → `layer3` → `layer4` via `needs:`), Calling Four Shared Repository-Native Targets (`npm run ci:layer1`–`ci:layer4`) Mirrored by `infra/scripts/run-ci.ps1`, Bound by Eight Mandatory Conditions.**

**Rationale:** Preserves C3 Decision 1's strict sequential fail-fast execution and single authoritative test definition while exposing four clear per-layer GitHub check statuses, enforcing least-privilege `contents: read` permissions, pinning lockfiles (`package-lock.json` via `npm ci`, `uv.lock` via `uv sync --frozen`) and full commit-SHA GitHub Actions references, preventing wasted runs via branch/PR concurrency cancellation, and guarding offline local execution with upfront prerequisite checks.

---

### 12.1 Approved Sequential Job Topology & Shared Targets

The GitHub Actions workflow at `.github/workflows/ci.yml` consists of four independent, sequential, fail-fast jobs chained strictly via `needs:`:

```yaml
layer1:
  # Layer 1 — Pure Unit & Static Checks (npm run ci:layer1)

layer2:
  needs: layer1
  # Layer 2 — PostgreSQL 17 Integration, Triggers, Privileges & Concurrency (npm run ci:layer2)

layer3:
  needs: layer2
  # Layer 3 — API/Worker E2E, Redis & Security (npm run ci:layer3)

layer4:
  needs: layer3
  # Layer 4 — React UI & Build Verification (npm run ci:layer4)
```

Both `.github/workflows/ci.yml` and the local offline runner (`infra/scripts/run-ci.ps1`) invoke the exact same four authoritative repository-native targets in the exact same order:
1. `npm run ci:layer1`
2. `npm run ci:layer2`
3. `npm run ci:layer3`
4. `npm run ci:layer4`

YAML and PowerShell serve strictly as orchestration layers — neither may duplicate test logic or independently redefine test commands.

---

### 12.2 Eight Mandatory Conditions

#### Condition 1 — Four Sequential Jobs

- Define four separate GitHub Actions jobs (`layer1`, `layer2`, `layer3`, `layer4`) chained via `needs:`.
- Each downstream job starts **only** after its upstream job completes successfully; a failed or skipped upstream job prevents all downstream layers from running.
- Parallel execution across the four mandatory layers is prohibited (preserving C3 Decision 1 Condition 7 fail-fast behavior).

#### Condition 2 — Shared Authoritative Targets

- Define `ci:layer1`, `ci:layer2`, `ci:layer3`, and `ci:layer4` as the single authoritative repository-native execution interface.
- Both GitHub Actions jobs and `infra/scripts/run-ci.ps1` delegate directly to these four targets in identical order, keeping test commands and pass/fail criteria in shared repository scripts with zero drift between local and CI paths.

#### Condition 3 — Reproducible Dependency Installation and Caching

- **Node:** Install strictly via `npm ci` against the committed `package-lock.json`; never use non-deterministic installs or silently regenerate lockfiles.
- **Python:** Install strictly via `uv sync --frozen` against the committed `services/ai-engine/uv.lock`; never silently update resolution during CI.
- Pin supported Node (`22`) and Python (`3.12`) runtime versions explicitly and consistently across jobs.
- Caching may accelerate installs only without bypassing lockfile verification (a cache hit never replaces dependency integrity checks).
- Treat every GitHub Actions job as an independent runner environment — never assume `node_modules`, Python virtual environments, or Docker containers persist implicitly across separate jobs unless explicitly provisioned or restored.

#### Condition 4 — Minimal GitHub Actions Permissions

Set workflow-level permissions strictly to the minimum baseline:

```yaml
permissions:
  contents: read
```

- Zero default write permissions; zero repository admin, package publishing, deployment, or secret-management permissions unless separately documented, justified, and narrowly job-scoped in a future ADR.

#### Condition 5 — Explicit Push and Pull Request Triggers

- Trigger `.github/workflows/ci.yml` explicitly on:
  - `push` targeting `main` and `feature/**`;
  - `pull_request` targeting `main` and `feature/**`.
- Use explicit branch filters that cover the repository's established `feature/**` branch convention (such as `feature/ticket-08-pedagogical-plan-approval`).
- Do **not** add unrelated release, deployment, schedule, or `workflow_dispatch` triggers unless separately approved.

#### Condition 6 — Concurrency and Cancellation

- Configure GitHub Actions `concurrency` groups that distinguish independent branches and pull requests cleanly.
- Enable `cancel-in-progress: true` so a newer commit cancels only obsolete in-flight runs for that same logical branch or pull request, never cancelling runs on unrelated branches and never undermining the sequential four-layer execution chain.

#### Condition 7 — Local Offline Prerequisite Verification

Before executing `ci:layer1`–`ci:layer4`, `infra/scripts/run-ci.ps1` must explicitly verify all local offline prerequisites:
- Local Docker runtime availability;
- Required Docker images present locally via `docker image inspect` (`pgvector/pgvector:0.8.0-pg17` and `redis:7-alpine`);
- Required Node dependencies and local `node_modules`;
- Required Python virtual environment (`services/ai-engine/.venv`) and dependencies.

The local runner must perform prerequisite checks **before** launching tests, never silently pull images or download packages during an offline run, report any missing prerequisite clearly and exit non-zero without starting a partial suite, and keep one-time prerequisite preparation separate from offline test execution.

#### Condition 8 — Fail-Fast and Reproducible Execution

- Every mandatory layer produces an explicit pass/fail result; failure in any layer blocks all subsequent layers and fails the overall run (never reporting a partial run as a full CI pass).
- Preserve useful per-layer diagnostics without exposing credentials or secrets.
- **Pin all GitHub Actions `uses:` dependencies to full commit SHAs** rather than mutable version tags.
- Preserve the approved **`pgvector/pgvector:0.8.0-pg17`** and **`redis:7-alpine`** image versions (immutable image digests may be evaluated as an additional reproducibility hardening step without silently changing the approved image references or versions).

---

### 12.3 Preserved Four Mandatory Layers & Non-CI Boundary

Preserves verbatim the four mandatory layers from ADR-10 Decision 3 and C3 Decision 1:
- **Layer 1 (`ci:layer1`):** Python `pytest`, `mypy --strict`, `ruff` (`services/ai-engine`) + Node/Vitest unit tests (`vitest.unit.config.ts`); zero DB, zero network.
- **Layer 2 (`ci:layer2`):** Real PostgreSQL (`pgvector/pgvector:0.8.0-pg17`) migrations, schema, triggers, ownership, concurrency, four-connection `ownerDb`/`apiDb`/`workerDb`/`learnerTestDb` harness (C2 Decision 5), and C2 runtime privilege + ADR-09 Decision 3 provenance immutability checks.
- **Layer 3 (`ci:layer3`):** Real PostgreSQL (`pgvector/pgvector:0.8.0-pg17`) and real Redis (`redis:7-alpine`), `MockProvider` exclusively, zero LLM/provider network calls, API/Worker workflows, auth/IDOR, outbox/job recovery, and security/redaction checks.
- **Layer 4 (`ci:layer4`):** React Testing Library (`apps/web`), TypeScript checks (`tsc -p tsconfig.json`), and Vite production build (`vite build`).
- **Non-CI boundary:** The supplementary local Ollama smoke benchmark stays strictly outside all four CI layers (ADR-10 Decision 3 §3.3).

---

### 12.4 Rejected Alternatives & Rationale

- **Option 2 — Single Monolithic GitHub Actions Job — REJECTED:** Collapses all four mandatory layers into one combined GitHub check status instead of providing distinct per-layer check visibility (`layer1`..`layer4`) and independent job isolation.
- **Option 3 — Parallel GitHub Actions Jobs (`layer1`..`layer4` Concurrently) — REJECTED:** Directly conflicts with C3 Decision 1 Condition 7's strict fail-fast rule requiring that later layers must not run when an earlier layer fails.

---

### 12.5 Verified Repository Evidence Affecting Implementation (Follow-Ups)

Read-only inspection of the repository verified the following baseline facts for implementation planning (no code or config modified here):
1. **Committed deterministic lockfiles already exist for both runtimes:** Root `package-lock.json` (`engines.node: ">=22"`, `npm: ">=10"`) and `services/ai-engine/uv.lock` (`requires-python = ">=3.12"`, `[dependency-groups] dev` declaring `pytest`, `pytest-asyncio`, `ruff`, `mypy`, `types-openpyxl`) already exist, directly supporting `npm ci` and `uv sync --frozen`.
2. **Missing shared `ci:layer1`–`ci:layer4` scripts and Layer 2/3 split:** Root `package.json` has no `ci:layer*` or `ci` scripts yet, and `services/api/package.json` currently combines Layer 2 and Layer 3 under one `vitest run` command (`test`), whereas `apps/web/package.json` already exposes `test` (`vitest run`) and `build` (`tsc -p tsconfig.json && vite build`). Separating Layer 2 and Layer 3 test invocations must preserve all existing Ticket 03–07 integration test files untouched (C2 Decision 5 / ADR-10 Decision 3).
3. **`services/ai-engine/Dockerfile` vs. CI install tool:** `services/ai-engine/Dockerfile:9` currently runs `pip install --no-cache-dir .` (for runtime dependencies only), while CI uses `uv sync --frozen` against `uv.lock` (including `dev` group). Noted for awareness; Dockerfile is untouched here.
4. **Implicit `docker run` pulls in existing test harnesses:** `services/api/test/global-setup.ts:15` (`pgvector/pgvector:0.8.0-pg17`) and `services/api/test/bullmq-transport.test.ts:20` (`redis:7-alpine`) do not pass `--pull=never`, confirming why Condition 7's upfront `docker image inspect` verification in `infra/scripts/run-ci.ps1` is essential to guarantee true offline execution.
5. **Active feature branch alignment:** The current workspace branch `feature/ticket-08-pedagogical-plan-approval` matches the approved `feature/**` trigger filter in Condition 5.

---

### 12.6 Preserved Upstream Decisions & Architectural-Only Boundary

- **Preserves all previously accepted decisions (zero reopenings or modifications):** ADR-09 Decision 3, ADR-10 Decisions 1–11 (including ADR-10 Decision 3, C1, C2 Decisions 1–6, and C3 Decision 1) remain **Accepted — Closed** and untouched.
- **Architectural-record boundary:** This decision records the approved workflow topology, shared layer targets, and pinning/trigger policy only; `.github/workflows/ci.yml`, `infra/scripts/run-ci.ps1`, `package.json`, lockfiles, and test executions have **not** been created, modified, or run.

---

## ADR-10 Decision Summary *(Closed — All 12 Decisions Accepted)*

- **Decision 1:** REST API surface (`/api/session-templates`), `packages/contracts/src/pedagogical-plan.ts`, router-scoped middleware ordering & curriculum-version-wide restricted-ASCII `session_templates.code` uniqueness — **Accepted** *(Option 1)*
- **Decision 2:** Two-route Formateur UI architecture (`/formateur/sessions` & `/formateur/sessions/:sessionId`), `07-ui-rules.md` §6 AI-draft visual grammar, strict Layer A / Layer B separation, explicit Tier 3 acknowledgement dialog, complete manual editor, async `202` polling, default version ordering & pure client-side comparison — **Accepted** *(Option 1)*
- **Decision 3:** Four-layer mandatory deterministic offline CI test pyramid (Python `pytest`/`mypy`/`ruff`, Node pure unit, real PostgreSQL 17 Migration `0013` trigger/privilege/concurrency + Ticket 04–07 non-regression, MockProvider E2E/security/Pino-redaction, React RTL/build) + separate non-CI local Ollama smoke evaluation + canonical 6-AC Ticket 08 implementation DoD — **Accepted** *(Option 1)*
- **Decision 4:** Curriculum hierarchy & template-scoped planning baseline read APIs resolving Readiness Audit condition C1 (`GET /api/curriculum/versions/:versionId/hierarchy` + server-scoped `planningBaseline` embedded on `GET /api/session-templates/:sessionId`, with four mandatory clarifications and explicit rejection of Options B & C) — **Accepted — Closed** *(Option A)*
- **Decision 5:** Dedicated one-shot `migrate` service in `docker-compose.yml` (`service_completed_successfully`) & strict container-level owner-vs-runtime credential boundary for Readiness Audit condition C2 — Decision 1 (with five mandatory clarifications, verified `seed.ts` inspection gaps, and explicit rejection of Options 2 & 3) — **Accepted — Closed** *(Option 1)*
- **Decision 6:** Three-role PostgreSQL topology separating Owner Role (`migrate`) from distinct non-owner Runtime Roles `ipa_api` and `ipa_worker` (`LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`) for Readiness Audit condition C2 — Decision 2 (with six mandatory clarifications and explicit rejection of a single shared Runtime Role) — **Accepted — Closed** *(Option 2)*
- **Decision 7:** Two-part declarative + idempotent runtime role and password provisioning (Migration `0013` `NOLOGIN` role/grant definition with zero SQL secrets + dedicated `provision-roles` credential sync inside `migrate`) for Readiness Audit condition C2 — Decision 3 (with seven binding clarifications and explicit rejection of Options 2 & 3) — **Accepted — Closed** *(Option 1)*
- **Decision 8 (Parts 1 & 2):** PostgreSQL runtime privilege model for Readiness Audit condition C2 — Decision 4: **Part 1** strict per-table deny-by-default complete 33-table matrices for `ipa_api` and `ipa_worker` (C2 Conflict 1 Option B Revised, C2 Conflict 2 Option A1, and C2 Conflict 3 Option A — including Micro-Decisions 1.1–1.5, G1 schema `PUBLIC` policy, NULL-safe `acldefault` catalog audit, PG17 `pg_default_acl` `('r','S','f','T','n')` clean state & Phase 1/2A/2B `SET LOCAL ROLE <quoted_migration_owner>` transitions — all **Accepted — Closed**, 2026-12-04) + **Part 2** strict zero-unused-membership policy (zero additional runtime sequence grants, neither `ipa_api` nor `ipa_worker` granted `ipa_learner_reader` in Ticket 08, dedicated test-only non-superuser learner role `ipa_t8_learner_test` / `learnerTestDb` with isolated test-DB-only direct `CONNECT` and `INHERIT FALSE, SET TRUE, ADMIN FALSE` membership, production membership deferred to Ticket 16/17; **Accepted — Closed**, Option 1)
- **Decision 9:** PostgreSQL 17 four-connection test-harness dual-role wiring (`ownerDb`, `apiDb`, `workerDb`, `learnerTestDb` → `ipa_t8_learner_test` provisioned via real `applyMigrations` + `provision-roles` in `global-setup.ts`, strict component binding, dedicated C2 runtime-privilege suite including C2 Conflict 1, 2, and 3 Verification Matrices & transaction-safe expected-failure protocol, all existing Ticket 03–07 integration test files preserved unchanged; **Accepted — Closed**, Option 1 — *implementation & 7 mandatory PG17 empirical gates pending*)
- **Decision 10 (Parts 1 & 2):** Backup/restore reconciliation & role-specific environment/local-dev contract for Readiness Audit condition C2 — Decision 6: **Part 1** dedicated `migrate`-service post-restore reconciliation amended by C2 Conflict 3 Restore Option A — Controlled Non-Atomic Cutover with Explicit Recovery (`pg_restore --no-owner --no-privileges --no-comments --exit-on-error` into empty replacement DB → `docker compose run --rm -e "MIGRATION_TARGET_DB=$restoreDb" migrate` → `ALLOW_CONNECTIONS` state machine & two-step rename cutover with explicit compensating/reverse rollbacks; **Accepted — Closed**, 2026-12-04) + **Part 2** explicit role-specific environment contract (`MIGRATION_DATABASE_URL`, optional non-secret `MIGRATION_TARGET_DB`, `API_DATABASE_URL`, `WORKER_DATABASE_URL`, migration-only `POSTGRES_API_PASSWORD` / `POSTGRES_WORKER_PASSWORD`, zero cross-role fallback, local dev parity, fail-fast PostgreSQL identity verification; **Accepted — Closed**, Option 1 — **completes all six C2 architectural decisions and all three C2 conflict resolutions; implementation & empirical PG17 verification remain a separate stage**)
- **Decision 11:** Hybrid CI platform & execution model (`.github/workflows/ci.yml` on `ubuntu-latest` with Docker for automated PR/push gating + matching repository-native local offline runner `infra/scripts/run-ci.ps1` / `npm run ci`, single authoritative 4-layer test definition, real `pgvector/pgvector:0.8.0-pg17` & `redis:7-alpine`, strict MockProvider/zero-LLM-network execution, local Ollama smoke benchmark strictly non-CI, eight mandatory conditions & explicit rejection of Options 2 & 3) for Readiness Audit condition C3 — Decision 1 — **Accepted — Closed** *(Option 1)*
- **Decision 12:** Four sequential fail-fast GitHub Actions jobs (`layer1` → `layer2` → `layer3` → `layer4` via `needs:`), shared authoritative targets (`ci:layer1`–`ci:layer4`) mirrored by `infra/scripts/run-ci.ps1`, lockfile-frozen installs (`npm ci`, `uv sync --frozen`), minimal `contents: read` permissions, explicit `main` + `feature/**` push/PR triggers, branch/PR concurrency cancellation, upfront local offline prerequisite checks (`docker image inspect`, local `node_modules`/`.venv`), full commit-SHA GitHub Actions pinning, eight mandatory conditions & explicit rejection of Options 2 & 3 for Readiness Audit condition C3 — Decision 2 — **Accepted — Closed** *(Option 1 — **completes C3 architectural design**)*
