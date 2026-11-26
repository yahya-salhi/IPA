# Architecture

## Architecture Principles

- **Modular monolith for the application domain;** a separate AI service only where it adds clear value.
- **Domain logic is independent** of the UI framework, database access, document parser, and model provider.
- **The backend owns security and state:** authentication, authorization, publication state, business rules, and persistence live in application services — never in the client and never in prompt instructions.
- **The AI engine receives only the minimum authorized context** required for each task: no unrestricted database credentials, and no authority to publish, unlock, grade, or change permissions.
- **Typed contracts at every service boundary** — Zod at the API edge, Pydantic inside the AI engine.
- **Asynchronous processing** for ingestion and long-running generation; the UI never blocks on a model call.
- **Local-first deployment** on the centre's Windows Server/LAN via Docker Compose, with recoverable operation (backup/restore demonstrated).
- **No premature infrastructure:** no microservices, no Kubernetes, no autonomous agent-to-agent calls — bounded workflows with human review gates.

---

## Stack

| Layer | Tool / Technology | Purpose |
| --- | --- | --- |
| **Frontend** | React + Vite | Formateur workspace; gated learner workspace (ticket 16) |
| **Styling** | Tailwind CSS | UI styling and design system |
| **Server state** | TanStack Query v5 (object syntax) | API cache, queries, mutations |
| **Forms** | React Hook Form + Zod | Form state and validation |
| **Application API** | Node.js + Express | Auth, domain rules, authorization, REST |
| **AI service** | Python + FastAPI | AI workflow boundary |
| **Orchestration** | LangGraph (bounded workflows) | Stateful, checkpointed generation/review |
| **AI schemas** | Pydantic | Strict typed inputs and outputs |
| **Database** | PostgreSQL | Authoritative relational records |
| **Vector search** | pgvector | Embedding storage and retrieval |
| **Jobs** | Redis + worker | Ingestion and generation jobs |
| **Local inference** | Ollama or compatible runtime | Local model serving |
| **File storage** | Local protected storage, outside web root | Original documents and artefacts |
| **Deployment** | Docker Compose | Local/LAN deployment |

- **The model itself is not named here.** It is selected in ticket 02 after the hardware gate measures the server and benchmarks candidates (French quality, structured output, latency, concurrency) — never from parameter count. The old Qwen/Llama assumption is deliberately gone.
- **Cloud adapters stay disabled** in the pilot: the provider abstraction allows one later, under explicit institutional/privacy approval — never as automatic fallback, never with learner data.
- Domain logic stays independent of every layer above: UI, DB, parsers, and the model are all behind interfaces, so deterministic tests can run without a live model.

---

## Service Boundaries

| Service | Responsibilities | Must never |
| --- | --- | --- |
| **React + Vite frontend** | Calls only the application API; renders workflow state; long-running operations show progress and allow safe navigation | Call model providers or the AI engine directly; store authoritative role, unlock or publication decisions; treat client state as authorization |
| **Express application API** | Authentication and sessions; authorization and policy enforcement; subject/curriculum/cohort/learner/session domain operations; source document metadata and file access; publication, unlock, grades and audit records; AI run creation and status retrieval; serves separate instructor and learner response models | Implement model reasoning; trust frontend role flags, IDs, active séance values or unlock lists |
| **FastAPI + LangGraph AI engine** | Bounded workflows (validate request → authorized context → retrieval → model node → Pydantic validation → deterministic rules → quality review → persist); provider adapter and model invocation; quality checks and provenance return | Hold unrestricted production database credentials; publish, unlock, grade or change permissions; access data outside the server-authorized context |
| **PostgreSQL** | Authoritative application records; foreign keys, unique constraints, transactions; pgvector embeddings with document/version/visibility metadata | Store instructor-only content inside learner-facing JSON payload columns |
| **Redis + workers** | Queue long-running tasks; bounded retries with backoff; job status; checkpointed workflows | Act as the system of record |

### API conventions

- REST under `/api`; JSON bodies; consistent error envelope; request validation on every write; pagination and filtering for collections.
- Idempotency keys for expensive generation and publication operations; stable resource IDs.
- Never expose internal storage paths or model credentials.

```json
{
  "error": {
    "code": "RESOURCE_NOT_ACCESSIBLE",
    "message": "The requested resource is not available.",
    "request_id": "uuid",
    "details": []
  }
}
```

---

## Repository Structure

```
intelligent-pedagogical-assistant/
├── apps/
│   ├── web/                         → React + Vite (Formateur workspace)
│   └── learner-web/                 → Separate learner entry (built with ticket 16)
├── services/
│   ├── api/                         → Node.js + Express
│   └── ai-engine/                   → Python + FastAPI + LangGraph
├── packages/
│   ├── contracts/                   → API schemas / generated types
│   ├── ui/                          → Shared UI components
│   └── config/                      → Shared lint/format config
├── database/
│   ├── migrations/                  → Every schema change is a migration
│   ├── seeds/
│   └── diagrams/
├── storage/
│   ├── source-documents/            → Outside the public web root
│   └── generated-artifacts/
├── docs/
│   ├── spec4.md                     → Single product/engineering source of truth
│   ├── decisions.md                 → Decision register (spec4 §18)
│   ├── architecture.md
│   ├── database.md
│   ├── api-contracts.md
│   ├── ai-workflows.md
│   ├── rag-design.md
│   ├── security.md
│   └── testing.md
├── infra/
│   ├── docker/
│   └── scripts/
├── .env.example                     → Placeholders only
├── docker-compose.yml
└── README.md
```

Per spec §7.4: folders are created with the first slice that needs them — never as empty shells kept just to match the diagram.

---

## Database Schema (PostgreSQL — logical baseline)

Implemented slice by slice: tables land with the workflow that needs them — not all in migration one. UUID primary keys, explicit foreign keys, UTC timestamps with `created_at` / `updated_at` / `created_by` where relevant; soft deletion only where audit/history requires it, with a defined hard-delete policy for personal data.

### 1. Identity & subjects (ticket 03)

- **`users`** — `id`, `name`, `username` (unique), `password_hash`, timestamps
- **`roles`**, **`user_roles`** — role vocabulary extensible to future roles without redesign
- **`subjects`** — `id`, `code`, `name`, `description`, `planned_hours`, `status`
- **`audit_events`** — `id`, `actor_id`, `action`, `target_type`, `target_id`, `occurred_at`, `metadata` (lives here from the start)

### 2. Curriculum & sources (tickets 04–05, 07)

- **`source_documents`** — `id`, `subject_id`, `category` (Programme d'études [legacy internal enum code `pdm`] / `guide_pedagogique` = Guide Pédagogique / `guide_evaluation` = Guide d'Évaluation), `title`, `original_filename`, `mime_type`, `storage_key`, `sha256`, `visibility` (`formateur` / `apprenant`, defaulting to `formateur`)
- **`source_document_versions`** — `id`, `document_id`, `version_number`, `extraction_status`, `extracted_at`, `parser_version`
- **`source_chunks`** — `id`, `document_version_id`, `chunk_index`, `page_number`, `section`, `content`, `embedding` (pgvector, unconstrained `vector` + `embedding_provider`/`embedding_model`/`embedding_dimensions`/`is_mock`), `visibility` (`formateur` / `apprenant`), `metadata` (keeping distinct: `origin` = `official` / `instructor_defined`, `document_category` = `pdm` [Programme d'études] / `guide_pedagogique` / `guide_evaluation` for official chunks and `NULL` for `instructor_defined` amendments, `visibility`, pinned `curriculum_version_id`, compatibility, approval status, and source/amendment references — preserved through ingestion, chunking, indexing, retrieval, generation, and citations)
- **`curriculum_versions`** — `id`, `subject_id`, `version_number`, `status`, `source_set_hash`, `approved_by`, `approved_at`
- **`modules`** — `id`, `curriculum_version_id`, `code`, `title`, `planned_hours`, `sort_order`
- **`sequences`** — `id`, `module_id`, `code`, `title`, `planned_hours`, `sort_order`
- **`competencies`** — `id`, `subject_id`, `code`, `description`, `source_reference`
- **`instructor_amendments`** — `id`, `curriculum_version_id`, author, date, reason, affected sessions, `lifecycle_status` (`draft` / `in_review` / `approved` / `rejected`), pinned creation version, compatibility confirmations; separately versioned, never merged into official content
- **`curriculum_source_links`** — field-level provenance (extracted value → document version + page/section)

**Two-layer & retrieval-visibility rules (spec4 §3.1, §3.5, §8.7, §10.5):** the Official Curriculum Layer (Programme d'études [internal code `pdm`] for official requirements/competencies/objectives, Guide Pédagogique [`guide_pedagogique`] for pedagogical methods/structure/activities, Guide d'Évaluation [`guide_evaluation`] for assessment methods/criteria/evaluation design) and Instructor Enrichment Layer (`instructor_amendments` / `instructor_defined`, `document_category = NULL`) are structurally separate; enrichment never modifies official content and is never presented as an official requirement. Indexing is distinct from authorization, and approval/compatibility/revocation are enforced via live relational joins at retrieval time (never stale JSON metadata): Formateur-scoped retrieval uses `FormateurRetrievalRepository` across authorized official documents, approved compatible Formateur-accessible enrichment, and authorized instructor-only materials (physically separate tables/repositories for future answer keys/TP corrections per §8.7), whereas Apprenant retrieval uses a separate `LearnerRetrievalRepository` over the privilege-restricted `learner_eligible_source_chunks` view (PostgreSQL role/grant-enforced `visibility = 'apprenant'`), excluding instructor-only documents and enrichment, answer keys and corrections, unapproved/incompatible enrichment, and any out-of-scope content.

### 3. Planning (ticket 08)

- **`session_templates`** — `id`, `sequence_id`, `code`, `title`, `planned_minutes`, `delivery_type`
- **`session_template_versions`** — `id`, `session_template_id`, `version_number`, `objectives`, `activities`, `resources`, `status`

### 4. AI runs & jobs (ticket 06)

- **`ai_runs`** — `id`, `workflow`, `requested_by`, `status`, `provider`, `model`, `prompt_version`, `schema_version`, `started_at`, `completed_at`, `error_code`
- **`ai_run_sources`** — `id`, `run_id`, `document_version_id`, `chunk_id`, `page_number`, `section`, `claim` — every citation must resolve here
- **`ai_run_events`** — `id`, `run_id`, `event`, `payload`, `occurred_at` (checkpoints, warnings, failures)
- **`ai_artifact_links`** — `id`, `run_id`, `artifact_id`
- **`background_jobs`** — `id`, `type`, `payload`, `status`, `attempts`, `last_error`, `scheduled_at` (Redis queues; PostgreSQL records)

### 5. Artefacts & publication (tickets 09–12)

- **`artifacts`** — `id`, `subject_id`, `session_template_id`, `artifact_type` (lesson / demo / tp / formative), `audience`, `status`
- **`artifact_versions`** — `id`, `artifact_id`, `version_number`, `schema_version`, `content_json`, `instructor_content_ref`, `source_manifest`, `ai_run_id`, `status` — instructor-only content referenced separately, never embedded in `content_json`
- **`published_releases`** — `id`, `artifact_version_id`, `published_by`, `published_at`, `release_hash`, `status` — must reference an approved artefact version; immutable
- **`session_unlocks`** — `id`, `release_id`, `cohort_id` (nullable), `learner_id` (nullable), `unlocked_by`, `unlocked_at`, `revoked_at` — exactly one scope per record

### 6. Equipment (ticket 10)

- **`equipment_items`**, **`equipment_availability`**, **`session_resources`** (mandatory vs alternative resources)

### 7. Formative activities & assessment (tickets 11, 16)

- **`activities`**, **`activity_items`** — response types, competency codes, Guide d'Évaluation criteria, difficulty
- **`answer_keys`** — instructor-only, separately protected storage (§8.7)
- **`rubrics`**
- **`assessments`** — `id`, `session_delivery_id`, `title`, `assessment_type`, `rubric_id`, `competency_map`
- **`assessment_attempts`** — `id`, `assessment_id`, `learner_id`, `response_ref`, `score` (nullable), `grade_status`, `reviewed_by`, `reviewed_at`
- **`tp_submissions`**, **`tp_checklist_results`**

### 8. Delivery & evidence (tickets 13–15)

- **`cohorts`** — `id`, `code`, `name`, `start_date`, `end_date`, `status`
- **`learners`** — `id`, `user_id` (nullable until the gated workspace activates), `learner_code`, `display_name`, `status`
- **`enrollments`** — `id`, `cohort_id`, `learner_id`, dates, `status`
- **`cohort_subjects`** — `id`, `cohort_id`, `subject_id`, `curriculum_version_id`, `instructor_id`, `status`
- **`session_deliveries`** — `id`, `session_template_version_id`, `cohort_subject_id`, `scheduled_at`, `delivered_at`, `actual_minutes`, `status`, `notes`
- **`delivery_attendance`** — per learner per delivery; context only, never proof of mastery
- **`competency_evidence`** — `id`, `learner_id`, `cohort_id`, `competency_id`, `evidence_type`, `source_id`, `observed_at`, `result`, `review_state`
- **`competency_reviews`**
- **`progress_rules`** — configurable threshold/criterion rules, versioned; **`support_recommendations`** — computed status + rule version + evidence summary; **`recommendation_overrides`** — actor, timestamp, reason

### 9. Tutor (ticket 17, gated)

- **`conversations`**, **`conversation_messages`** — learner, delivery, curriculum version, hint-cycle index, escalation flag

### Constraints (spec §8.5)

- Unique: `(subject_id, version_number)`, `(document_id, version_number)`, `(session_template_id, version_number)`, `(artifact_id, version_number)`; active enrolment unique per `(cohort_id, learner_id)`.
- Check constraints for non-negative durations and valid score ranges; exactly one target scope per unlock; published releases reference approved artefact versions.
- Instructor-only content is never stored inside learner-facing JSON payload columns — separate protected records with distinct repository methods, separate response DTOs, student queries never select those fields (§8.7).

### Indexes

- Foreign-key columns used in joins; `(subject_id, status)`, `(cohort_id, status)`; `(learner_id, competency_id, observed_at)` for evidence timelines; `(session_delivery_id, learner_id)` for attempts; `(workflow, status, created_at)` for AI run queues; vector index on embeddings with metadata filtering by subject, source version and visibility.

---

## AI Engine & Provider Abstraction

All model interaction lives in the Python AI engine behind a provider interface. The application never calls HTTP or library endpoints directly, and model-specific payload formats stay out of workflow logic.

### Provider interface

```python
class Provider(Protocol):
    async def generate_text(...) -> str
    async def generate_structured(...) -> BaseModel   # strict Pydantic output
    async def embed_documents(texts: list[str]) -> list[list[float]]
    async def health_check() -> bool
```

- **Production:** Ollama adapter (first candidate — used only if it passes the ticket-02 benchmark).
- **Testing:** deterministic mocked provider returning fixtures — all workflow logic is verifiable without a live model or GPU.

### Bounded workflow pattern (every workflow)

1. Validate request schema.
2. Resolve authenticated user and permissions in the application service.
3. Load minimum authorized domain context.
4. Retrieve permitted source chunks — authorization filtered *before* retrieval.
5. Build task-specific context.
6. Invoke model node.
7. Validate Pydantic output.
8. Run deterministic business rules.
9. Run quality review where needed.
10. Persist draft/run metadata through the application service.
11. Return draft and warnings for human review.

With checkpoints, stable workflow/thread IDs, bounded retries, timeouts, idempotency and explicit failure states.

### Typed contracts

A common result envelope wraps every workflow output: `status` (success / needs_review / failed), typed data, source references, warnings (each flagged whether it requires instructor review), and metadata (workflow, provider, model, prompt_version, schema_version). Versioned output models per workflow: `CurriculumExtractionOutput`, `CurriculumValidationOutput`, `PedagogicalPlanOutput`, `LessonPackOutput`, `TPOutput`, `FormativeActivityOutput`, `AssessmentDraftOutput`, `QualityReviewOutput`, `LearnerEvidenceSummaryOutput`, `TutorResponseOutput`.

### Bounded repair

Malformed model output gets one bounded repair attempt. If validation still fails, the user's existing draft is preserved and a recoverable error is returned — never a partial overwrite.

### Run lifecycle

API validates and authorizes → creates the `ai_runs` record and enqueues the job → returns `202` with a `run_id` → worker runs the checkpointed workflow → frontend polls status (or subscribes via SSE) → API returns artefacts and warnings when complete. Retries are idempotent: no duplicate artefacts, no duplicate publication releases.

The LangGraph graph state is never an authorization source — the application authorizes every input/context load and every persistence operation. And a **kill switch** disables the AI engine entirely while non-AI workflows (curriculum, deliveries, evidence) stay operational.

---

## Data Flows

### 1. Curriculum Ingestion & Indexing (tickets 04, 05, 07)

```
Formateur uploads Programme d'études / Guide Pédagogique / Guide d'Évaluation
                 ↓
Validate type/size → hash (SHA-256) → store outside web root → new source version
                 ↓
Parsers extract text & tables with page/sheet/section references
                 ↓
Chunking (structural + semantic) → embeddings → pgvector (document_category, origin, visibility & version metadata)
                 ↓
Extraction proposes modules, sequences, séances, competencies, objectives, criteria
                 ↓
Deterministic validation: hours reconcile, competency codes traceable
                 ↓
Conflicts / missing fields flagged → Formateur review (never a silent choice)
                 ↓
Formateur approves → curriculum version saved; approved sources become retrievable
```

### 2. Plan & Pack Generation (tickets 08–12)

```
Formateur selects approved séance template + delivery context
                 ↓
Load authorized curriculum context → AI drafts pedagogical plan (LangGraph run)
                 ↓
Deterministic checks: duration totals, required fields, competency mapping, resources
                 ↓
Formateur reviews plan → [not approved] regenerate / [approved] ↓
                 ↓
Generate lesson, demo, TP, formative activity (parallel, independent artefacts)
                 ↓
Schema validation (one bounded repair attempt) + quality flags
                 ↓
Formateur edits each artefact independently → approves each
                 ↓
Publish → immutable release (hash + version links) → explicit unlock (one scope)
                 ↓
Corrections to unlocked séances → new version; old release + submissions preserved
```

### 3. Long-Running AI Run (ticket 06)

```
Express API authorizes request → creates ai_runs record → enqueues Redis job
                 ↓
Returns 202 + run_id (UI shows progress; navigation stays safe)
                 ↓
Worker executes checkpointed LangGraph workflow (bounded retries, timeouts)
                 ↓
Events persisted (ai_run_events); failures explicit and inspectable
                 ↓
Frontend polls status / subscribes SSE → artefacts + warnings on completion
                 ↓
AI Runs view: workflow, provider/model, prompt/schema versions, sources, timing
```

### 4. Delivery & Evidence (tickets 13–15)

```
Formateur creates Session Delivery from template (cohort + date)
                 ↓
Records actual duration, attendance, deviations, notes, equipment used
                 ↓
Results/observations recorded as competency evidence (learner, competency, source, date)
                 ↓
Deterministic indicators computed from versioned progress rules
                 ↓
AI explains patterns and uncertainty (facts only — it cannot set status)
                 ↓
Cohort board shows evidence, thresholds, last update → override (actor, time, reason)
```

### 5. Scoped Tutor Turn (ticket 17, gated)

```
Apprenant sends message
                 ↓
Server resolves identity, cohort, active séance, authorized unlocked séance IDs
                 ↓
Retrieval: approved student-facing chunks ONLY in scope (instructor-only filtered out first)
                 ↓
Prompt builder: Socratic instructions, hint-cycle count, French policy
                 ↓
Model returns diagnostic question / progressive hint (refuses copy-ready graded answers)
                 ↓
3 unproductive cycles → Formateur-support recommendation (tutor access stays)
                 ↓
Message persisted → instantly reviewable by Formateur; learner informed of visibility
```

---

## System Invariants

The application and coding agents must strictly preserve these invariants:

1. **Instructor-only data separation:** TP solutions, evaluation notes, answer keys and rubrics live in separately protected records — never joined, selected, or leaked into learner endpoints, tutor retrieval context, search, exports, logs or error messages.
2. **Local inference guarantee:** no prompt, curriculum text, learner submission, or conversation log is ever sent to an external or cloud endpoint during the pilot. Cloud adapters remain disabled.
3. **Server-side authorization authority:** all role checks, cohort scopes and unlock validations occur server-side, derived from session claims and database membership. Prompt instructions are pedagogical hints, never security boundaries. Client-supplied learner IDs, role flags, active séance values and unlock lists are context, never authorization.
4. **Immutable releases:** published packs and approved curriculum baselines are immutable; modifications produce a new version with an audit record. Old releases and submissions stay tied to the version the learner used.
5. **Typed validation gates:** model output passes versioned Pydantic contracts (AI engine) and Zod validation (API edge) before persistence. One bounded repair attempt; on persistent failure, the existing draft is preserved and a recoverable error is shown.
6. **Human authority over high-impact actions:** the model never assigns official grades, publishes, unlocks, overrides Formateur decisions, changes permissions, or sets learner status — and never computes authoritative grades, permissions, or status thresholds.
7. **Learner isolation:** an Apprenant can access only their own submissions, results and tutor chats — enforced at the server/database layer; peer data is completely inaccessible.
8. **Deterministic testability:** every domain rule is verifiable with a mocked provider and deterministic fixtures — no live LLM required. Deterministic tests are written before live model integration.
9. **AI is optional:** the kill switch disables the AI engine without breaking curriculum, delivery, evidence or administration workflows.
10. **Transactional critical operations:** publication, unlock, grading and other multi-step updates run in transactions; retries are idempotent (no duplicate artefacts or releases); user drafts survive failures.
11. **Generated content is editable and versioned:** every artefact keeps an independent version and review state; nothing is presented as final while in draft.
12. **Secrets discipline:** no secrets in Git, prompts, logs or frontend bundles; `.env.example` carries placeholders only.
