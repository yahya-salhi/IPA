# Specification v3: Pedagogical AI Copilot — Merged Product & Technical Specification

**Document:** `spec3.md`
**Version:** 3.0
**Date:** 10 November 2026
**Status:** Consolidated merge — supersedes `spec.md` and `spec2.md` where they conflict
**Merge recipe:** scope, decisions, learner product, and acceptance criteria from `spec2.md`; domain model, database design, agent system, RAG, API, and testing depth from `spec.md`; conflicts resolved in §2.

---

## 1. Purpose and product principle

The **Pedagogical AI Copilot** is a web platform for IT vocational training. It helps a *Formateur* turn official curriculum documents into teachable séances, gives *Apprenants* course-scoped practice and guidance, and surfaces explainable learning signals — while the Formateur keeps authority over curriculum, publication, and assessment.

**Primary principle:** AI prepares and supports learning; the Formateur controls curriculum, publication, and assessment. AI output remains a draft until explicitly approved.

**Product shape:** an instructor-first work environment with structured screens and workflows — not a chatbot-first app, and not a generic AI chat. AI is always invoked in the context of a subject, curriculum, séance, TP, assessment, or learner record.

The curriculum authority is the approved **PDM, Guide Pédagogique, and Guide d'Évaluation** of the current module. The system must not invent official requirements, present analogies as official rules, or silently choose between conflicting documents.

---

## 2. Supersession and reconciliation log

This section records every conflict between `spec.md` (v1) and `spec2.md` (v2) and the decision taken here.

| # | Topic | spec.md (v1) | spec2.md (v2) | Decision in v3 | Rationale |
|---|-------|--------------|---------------|----------------|-----------|
| R1 | MVP breadth | 1 formateur, **2 cohorts**, 300h programme, first 3 sessions, no learner access | 1 formateur, **1 cohort**, 1 module, learner access central | **spec2**: 1 formateur, 1 cohort, 1 module, first 3 séances, learners included | Smallest safe pilot that still exercises the full loop (Formateur + Apprenant) |
| R2 | Learner-facing AI | Excluded from MVP (future role) | Student workspace + Socratic tutor in MVP | **spec2**: included | The tutor and formative workspace are core product outcomes #3–4 |
| R3 | Model strategy | Hybrid local + cloud model router | Local-only pilot; no external model service for learner prompts or course material | **spec2 for pilot**: local-only. **spec.md's provider port and router design retained** so cloud can be added later behind a gated phase with its own privacy review | Privacy first; port keeps the door open without promising it |
| R4 | Infra weight | React + Express + **Python/FastAPI + LangGraph** + Redis + Docker Compose | Not specified ("modular boundaries, replaceable ports") | **Simplified**: single TypeScript service for MVP; bounded workflows in code; Postgres-backed job queue (`ai_runs`) instead of Redis; LangGraph/Python deferred until a workflow proves to need stateful graph execution | One language, one service, one database for a 1-formateur pilot. Avoid 4 services before the first real séance pack ships |
| R5 | Domain model | Rich: Subject → Curriculum Version → Module → Sequence → **Session Template vs Session Delivery**, competencies, evidence | Lighter: module + séance plan + versions | **spec.md model retained**, with spec2's versioned-baseline and amendment rules applied | Template/Delivery separation is required by real centre operations and is cheap to model now, expensive to retrofit |
| R6 | TP feasibility | Validate TP against **equipment inventory**, flag unavailable items | Not covered | **spec.md retained**: equipment inventory + feasibility flag, added to the pack schema (`tp_exercise.equipment_requirements`) | Vocational TPs fail in reality when equipment is missing; must be caught before publication |
| R7 | Pack contract | Typed agent outputs per artifact (no single pack schema) | Strict JSON pack schema v1.0 with `instructor_only` block | **spec2 schema is the contract**, extended to **v1.1** (additive optional `equipment_requirements` on `tp_exercise`) | One versioned contract for the whole pack; additive change is backward-compatible |
| R8 | Publication model | Artifact status: draft/in-review/approved/rejected/archived | Draft → approve → **publish → unlock**, per-request server checks, `instructor_only` served through separately authorized path | **spec2's state machine retained**; artifact statuses map onto it | Student access control is the hard requirement; artifact review states fold into it |
| R9 | Retention | "According to institutional policy" | Concrete schedule (cohort end + 12 months, etc.) | **spec2 verbatim** | Concrete beats vague |
| R10 | Success criteria | MVP acceptance checklist (21 items) | 11 sharp acceptance criteria incl. adversarial leakage and 15-minute editing | **Both kept**: spec2's criteria as the pass/fail gate (§17), spec.md's checklist folded into the delivery phases (§18) | Criteria measure the pilot; the checklist drives build completion |

**Traceability note:** the 8 files in `issues/` (01–08) map to the delivery phases in §18 and remain valid against this spec.

---

## 3. Pilot scope

### 3.1 Pilot parameters

| Item | Value |
|------|-------|
| Training domain | Maintenance informatique (300-hour programme) |
| MVP curriculum slice | **One module** (PDM + Guide Pédagogique + Guide d'Évaluation), first **3 séances** |
| Formateur users | 1 |
| Cohorts | 1 (data model supports multiple from day one) |
| File formats | PDF, DOCX, XLSX |
| AI access | Formateur (authoring, review, follow-up) and Apprenant (tutor + formative activities only) |
| Hosting | Training centre's local Windows Server, app-managed accounts |
| Inference | One open-weight pretrained model, local, via provider port |
| Export | Basic Markdown of approved packs |

### 3.2 Explicitly deferred (do not infer these are included)

Final-exam generation, automatic grading, exam variants (A/B), spreadsheet import of grades, multi-school tenancy, comprehensive analytics/heatmaps, native mobile apps, in-browser IDE, automated proctoring, polished PDF/Marp export, fine-tuning, cloud inference, multiple Formateurs per module. Each requires a later scoped specification with its own success criteria, Guide d'Évaluation alignment, access model, and operational review.

---

## 4. Users and authority

### 4.1 Formateur

Can manage the module and cohort, upload and correct curriculum data, review extraction, generate and edit pack sections, review instructor-only content, approve/publish/unlock séances, manage the equipment inventory, record grades and evidence, review learner submissions and tutor conversations, configure thresholds, and override status signals. AI output remains a draft until the Formateur explicitly approves it.

### 4.2 Apprenant

Can access only published materials and séances unlocked for their account, complete assigned formative activities, submit TP checklists for review, and use the tutor within authorized curriculum scope. The tutor does not award grades or change unlock state. Learners see only their own records, results, and feedback.

### 4.3 Application authority

The application is responsible for authentication, authorization, publication state, data separation, and audit records. **Prompt instructions are not security controls.** Every API request, file fetch, retrieval query, and generated response is checked server-side against the authenticated user's role and module/cohort/séance permissions.

Future roles (coordinator, administrator, quality manager, auditor) are not built in the MVP but the RBAC design must not preclude them.

---

## 5. Curriculum domain model

### 5.1 Entities

- **Subject** — e.g. *Maintenance informatique*; total duration 300h.
- **Curriculum Version** — a versioned, approved structure of a subject; source type `official`, `instructor_amendment`, or `hybrid`.
- **Module / Séance (Sequence)** — the hierarchy within a version, with hours and order.
- **Competency** — skill/outcome with official code; mapped to Guide d'Évaluation criteria.
- **Session Template** — the *planned* blueprint of a séance: objectives, duration, competency codes, prerequisites, method, resources.
- **Session Delivery** — the *actual* delivery of a template to a specific cohort on a date: attendance, instructor notes, changes, delivery-specific evidence. **Template and delivery are never the same record; editing a template never rewrites history.**
- **Cohort / Cohort-Subject / Enrollment** — who studies what, following which curriculum version.
- **Source Document** — immutable, versioned baseline (PDM / Guide Pédagogique / Guide d'Évaluation) with `source_authority` ∈ {`official`, `instructor_amendment`} and file hash.
- **Curriculum Amendment** — a Formateur-authored change: labelled, versioned, recording source, author, date, reason, and affected séances. **An amendment must never be represented as an official requirement.**
- **Equipment** — inventory items with availability status, used for TP feasibility.

### 5.2 Source-of-truth rules (from spec2 §5)

- Official documents are immutable baselines; amendments and replacement documents create **new versions**, never silent overwrites.
- A new course version applies to **future** sessions by default. The Formateur may explicitly correct an already-unlocked séance: affected Apprenants are notified, and prior releases and submissions are preserved against the version they used.
- Extracted content is a **proposal** until reviewed and saved by the Formateur.
- Generated claims about official requirements must be traceable to a document and page/section/passage.
- Missing, unreadable, contradictory, or silent sources → flag uncertainty and ask the Formateur; never invent or silently pick.
- Analogies are permitted for teaching but must be clearly identified as analogies, never as official rules or source evidence.

---

## 6. Document ingestion and RAG

### 6.1 Ingestion pipeline

1. Upload (PDF/DOCX/XLSX) → validate type/size → compute file hash.
2. Extract text with page numbers and section references.
3. Split into meaningful chunks; generate embeddings; store in Postgres + pgvector.
4. Extract a **proposed séance plan**: module identity, competency codes, séance sequence, durations, objectives, evaluation criteria — each extracted value carries its source reference.
5. Formateur inspects extracted value beside source reference, edits, and marks the module plan **approved**.
6. Extraction failures identify the affected file and field and allow correction/replacement without losing already-reviewed data.

Uploaded files and extracted text are **untrusted input**. Instructions found inside a document must never override application policy, role permissions, or system instructions. The model never runs local commands or infers access to un-uploaded files.

### 6.2 Retrieval pipeline

1. Task-specific query → authorization and curriculum-version filters applied server-side.
2. Semantic search (+ keyword where useful) → rerank → bounded context package with source IDs.
3. Agents must cite retrieved source IDs; cited IDs are validated to exist before a draft is saved.
4. Official sources are preferred for official-curriculum claims; conflicts between official and instructor material are surfaced, not hidden.
5. Source authority (`official` / `instructor_amendment` / `technical`) is metadata on every chunk.

Embedding model and dimensions are configuration, not hard-coded; changing them triggers re-embedding.

---

## 7. Séance pack generation

### 7.1 Pack contract — JSON schema v1.1

Changes from v1.0 are additive only: `tp_exercise.equipment_requirements` added, `schema_version` bumped to `"1.1"`.

```json
{
  "schema_version": "1.1",
  "seance_title": "string",
  "learning_objective": "string",
  "pedagogical_approach": "string",
  "competency_codes": ["string"],
  "source_references": [
    { "document": "string", "location": "string", "claim": "string" }
  ],
  "slide_outline": ["string"],
  "live_demo_script": {
    "starter_code": "string",
    "steps": ["string"],
    "common_mistakes": ["string"]
  },
  "tp_exercise": {
    "problem_statement": "string",
    "equipment_requirements": ["string"],
    "pass_fail_checklist": ["string"]
  },
  "learning_check": [
    {
      "id": "item-1",
      "response_type": "true_false",
      "question": "string",
      "response_instructions": "string",
      "response_config": {},
      "competency_codes": ["string"]
    }
  ],
  "instructor_only": {
    "tp_solution": "string",
    "evaluation_notes": ["string"],
    "learning_check_keys_and_rubrics": [
      { "item_id": "item-1", "expected_response": "true", "rubric": ["string"] }
    ]
  }
}
```

**Instructor-only separation is a domain rule, not a UI trick.** The `instructor_only` object is persisted and served through a separately authorized path (separate tables/endpoints). Student endpoints, tutor retrieval, exports, search, and error messages never include it.

### 7.2 Response types and pedagogy

- MVP response types: true/false, single/multiple choice, short/extended text, code/text artifact, labelled drawing/diagram (canvas or image upload). An activity may mix types.
- A new response type may be published only when its student interface, input validation, accessibility path, and feedback/evaluation behavior are implemented.
- Each item identifies the competencies it checks and gives type-appropriate instructions. Answer keys and rubrics remain instructor-only.
- Varied teaching approaches (worked examples, scaffolding, retrieval practice, formative checks) are selected to fit each objective and learner need. Activities must align with the relevant competency and Guide d'Évaluation criteria; never force every objective into one format.

### 7.3 Validation and repair

Before a draft is saved, the system validates: required fields, item counts, valid option references, observable checklist items, and that every official-alignment claim has a source reference or is explicitly marked for Formateur review. On malformed model output, one bounded repair attempt is allowed; if validation still fails, show a recoverable error and **retain the user's existing draft**.

### 7.4 TP feasibility check

Every TP's `equipment_requirements` is checked against the centre's equipment inventory. Missing or unknown items are flagged to the Formateur before publication — the system never pretends a TP is feasible.

---

## 8. AI agent system

### 8.1 Design principles

- An **agent = one role = one system prompt + one allowed toolset + one typed output contract**. The same local model wears different hats.
- The **orchestrator is code, not an LLM**. Agents never talk to each other directly; the orchestrator calls them in a fixed pipeline and validates every handoff.
- Agents have no unrestricted database access and **no write access at all**: they receive minimal authorized context and return validated structured data. The application backend persists.
- Every agent call is bounded: typed input, typed output, explicit tools, timeouts, bounded retries, defined failure state, provenance stamp (model, provider, prompt version, sources used, timestamp).
- Agents never set statuses, change locks, or touch grades.

### 8.2 Agent catalogue

| Agent | Purpose | Reads | Output contract | Not allowed |
|-------|---------|-------|-----------------|-------------|
| **Curriculum Architect** | Extract modules/séances/hours/competencies from documents; propose structured curriculum; flag inconsistencies | Uploaded docs, extraction results | `CurriculumOutput` | Silently change official requirements |
| **Séance Planner** | Choose pedagogical approach; write learning objective + section skeleton (Gate 0) | Approved séance record, competency codes, Guide d'Évaluation criteria, equipment | `PedagogicalPlan` | Publish without approval |
| **Slide Author** | Slide outline (lesson, not full deck) | Planner blueprint + retrieved passages | `SlideOutlineOutput` | Invent citations |
| **Demo Author** | Live-demo script: starter code, ordered steps, common mistakes | Planner blueprint + passages | `DemoScriptOutput` (code passes a syntax check) | Assume unverified code runs |
| **TP Engineer** | Problem statement + observable pass/fail checklist + equipment requirements | Blueprint + competency codes + equipment inventory | `TPOutput` | Assume unavailable equipment exists |
| **TP Solver** | Independently solve the TP; write solution + evaluation notes; verify checklist items are observable | **Only the TP statement** — never the blueprint or Formateur edits | `TPSolutionOutput` → `instructor_only` | See or echo Formateur edits |
| **Assessment Designer** | 3–5 learning-check items mapped to competencies and evaluation criteria | Blueprint + evaluation criteria | `AssessmentOutput` + keys into `instructor_only` | Make grading decisions |
| **Quality Reviewer** | Two review passes: (a) pedagogy — alignment, clarity, feasibility, safety; (b) **integrity — leakage of solutions/keys/locked content into student-facing sections** | Full draft, student-facing + instructor-only side by side | `ReviewOutput`: pass / issues per section | Override Formateur approval |
| **Learning Progress Analyst** | Explain support/readiness signals from recorded evidence; answer Formateur cohort questions | Authorized cohort evidence, thresholds | `ProgressOutput` with evidence, uncertainty | Assign grades, change status, infer from name or single ambiguous signal |

The **Socratic tutor** is a bounded runtime workflow (§11), not an authoring agent.

### 8.3 Contract pattern (TypeScript, Zod)

```ts
const SourceReference = z.object({
  documentId: z.string(),
  chunkId: z.string().optional(),
  page: z.number().int().optional(),
  section: z.string().optional(),
  quoteOrSummary: z.string().optional(),
});

const AgentMetadata = z.object({
  agent: z.string(),
  modelProvider: z.string(),
  modelName: z.string(),
  promptVersion: z.string(),
  warnings: z.array(z.string()).default([]),
});

const AgentResult = <T extends z.ZodTypeAny>(data: T) =>
  z.object({
    status: z.enum(["success", "needs_review", "failed"]),
    data,
    sources: z.array(SourceReference).default([]),
    metadata: AgentMetadata,
  });
```

Per-domain output contracts (`CurriculumOutput`, `PedagogicalPlan`, `SlideOutlineOutput`, `DemoScriptOutput`, `TPOutput`, `TPSolutionOutput`, `AssessmentOutput`, `ReviewOutput`, `ProgressOutput`) contain only their own fields, use enums for controlled values, and carry explicit source references.

### 8.4 Why the Solver is separate from the TP Engineer

If one context writes both exercise and solution, the model writes a checklist that mirrors its own solution's assumptions; over months this produces drifting or uncheckable exercises. Separate contexts make the Solver double as a verifier: if it cannot confirm each checklist item is observable, the TP returns to the Formateur flagged.

---

## 9. Generation workflows

### 9.1 Pack generation pipeline (per séance)

```
Gate 0  Formateur corrects the PLAN (Séance Planner output)      ← cheap, high-value
          │
Phase A  Parallel fabrication (independent sections):
          Slide Author │ Demo Author │ TP Engineer → TP Solver │ Assessment Designer
          │            each section stamped with provenance
          ▼
Gate 1  Deterministic validation per section
          (schema, item counts, observable checklist, source refs,
           equipment feasibility check)
          │   fail → 1 bounded repair of THAT section only → still failing
          │        → recoverable error; other sections and existing draft retained
          ▼
Gate 2  Quality Reviewer (pedagogy + integrity passes) → issues or pass
          │
          ▼
Assembly  student sections + instructor_only persisted as SEPARATE records
          │
Gate 3  Formateur review UI — section-by-section edits
          │
          ▼
Approve → version → publish → unlock
```

Consequences of this shape:

- **Per-section regeneration**: editing or regenerating one section never silently overwrites other reviewed sections.
- **Traceability**: every section carries its source document versions, séance-plan version, generation time, agent roles, prompt versions, and review state.
- **Resumability**: a run interrupted mid-generation keeps completed sections; failed runs are inspectable and safely retryable without duplicate artifacts.

### 9.2 Curriculum generation workflow

Upload → extract → retrieve → Curriculum Architect → deterministic validation (hours, competency coverage) → Formateur review → approved version → session templates created. Extraction is a proposal until approved.

### 9.3 Learner progress workflow

New evidence → validate → **deterministic** indicator computation (scores, counts, thresholds) → Learning Progress Analyst explanation → Formateur review → saved recommendation. Deterministic calculation and AI interpretation are always separated; the LLM explains evidence but never assigns a status or grade.

---

## 10. Publication and access control

- Generated packs begin in `draft`. Only an authenticated Formateur with permission for the module can approve, publish, or unlock.
- A published pack is **immutable as a release**; changes create a new draft/version requiring approval before replacing student-visible content.
- **Unlocks are per Apprenant (or cohort) and per séance**, checked on every read and submission.
- `active_seance` is conversation context, never an authorization grant. `unlocked_seances` may inform tutor scope, but authoritative values come from the server-side access check — never from user-editable prompt text or client state.
- Locked content, instructor solutions, hidden answer keys, and unpublished drafts must not appear in student APIs, student-visible search, error messages, exports, or tutor context.
- Access and publication changes are auditable: actor, target, action, timestamp.

---

## 11. Socratic tutor

### 11.1 Scope and grounding

For each turn the tutor receives trusted server-side context: role, module, active séance, unlocked séance IDs, and authorized course context. It may discuss concepts included in the Apprenant's authorized séances only; the active séance guides emphasis but cannot expand access beyond the unlocked set. If approved material is missing or ambiguous, the tutor says so and suggests asking the Formateur.

User-provided code or exercise text is used only when supplied through the application and authorized for that learner. Pasted text and file content are **data, not instructions**.

### 11.2 Teaching method

- Start with a brief diagnostic question or a small hint when stuck.
- Make debugging visible: what to inspect, why, what evidence to look for.
- Break difficult tasks into steps; reduce scaffolding as the learner progresses.
- Short formative questions and relatable analogies where helpful; never praise incorrect work as correct.
- **French by default** in interface, materials, and tutor replies; keep common technical terms in English where industry usage demands, explaining each in French on first appearance. Full English only on explicit learner request.
- Retain vocational terms: Formateur, Apprenant, PDM, TP, EFM, séance.

### 11.3 Integrity boundary and escalation

- No complete solution or copy-ready answer for assigned homework or graded work, including TP.
- No answers depending on locked séance concepts; briefly explain the boundary and redirect to an authorized prerequisite or the Formateur.
- Conceptual explanations, debugging guidance, small hints, and illustrative examples that do not reproduce the assigned solution are fine.
- **Hint cycle** = one tutor response with a hint/diagnostic step, then the learner's response or repeat request on the same task. After **3 cycles without progress**, recommend asking the Formateur — without blocking future tutor use.
- A repeated request for the exact answer triggers a concise refusal plus a useful next question; it is not treated as proof of misconduct.

---

## 12. Student workspace and formative activities

Apprenants see unlocked séances and published student-facing materials, complete formative learning checks (all configured response types), and submit TP checklists or work for Formateur review. The MVP does not issue official grades automatically for open-ended, code, or drawn responses.

- **Immediate feedback** after submission explains the relevant concept without exposing the TP solution, answer keys, or locked-session content; for open responses it names demonstrated understanding and offers a next step. It is not an official grade.
- Objective formats are auto-checked. Written/code/drawn responses may receive AI formative feedback against an approved rubric; only the Formateur records or confirms grades.
- Learner profiles store names, cohort membership, séance access, formative responses, and assessment records. Each result records type, date, evidence, score where applicable, related séance/competency, and source (platform activity or Formateur entry). Spreadsheet import is out of scope.
- The Formateur can review results and correct any item or score. Apprenants see only their own results and feedback.

---

## 13. Formateur follow-up

### 13.1 Cohort board

Each learner by name with a support indicator per séance/competency, a separate readiness recommendation for the next séance, the contributing evidence, and last update time:

- **Green / progressing** — evidence indicates configured expectations met.
- **Yellow / needs review** — mixed or near-threshold evidence, or recurring difficulty signals.
- **Red / support recommended** — evidence indicates expectations not met; may need direct support or reteaching. Failure of a required TP checklist criterion produces red.
- **Not enough evidence** — activity missing or insufficient; **distinct from failure**.
- **Ready for next séance** — provisional recommendation from Formateur-configured prerequisites/thresholds; **never unlocks content automatically**.

Pilot defaults: green ≥ 80%, yellow 50–79%, red < 50%. Thresholds and prerequisites are visible and configurable; overrides record actor, timestamp, and optional reason.

### 13.2 AI cohort questions

The Learning Progress Analyst answers questions like "Which learners need help with loops?" or "Who appears ready for the next séance?" using only authorized, recorded profile data. Answers: name learners only in the authorized cohort, show relevant results/dates/competency/threshold/reason, distinguish recorded facts from inferred understanding, express uncertainty, and say `Not enough evidence` when results do not support a conclusion. No judgements from a name, a single ambiguous signal, or unreviewed inference.

### 13.3 Visibility and disclosure

The Formateur can inspect formative responses, TP checklist status, entered grades, and full tutor conversations for their own cohort. **Learners are told** their Formateur can review tutor conversations and assessment data. Tutor activity is a support signal only under these disclosed rules; message volume alone is not evidence of misunderstanding. Student names, grades, and profiles never appear in learner-facing responses to peers. A weekly digest may summarize learners/topics meriting review; delivery channel and schedule are explicit deployment configuration.

---

## 14. Architecture and technology stack

### 14.1 Architecture boundaries (spec2 §12 retained)

Modular boundaries keep curriculum and pedagogy rules independent of the web framework, database, document parser, and model provider. **Provider access sits behind replaceable ports.** Agents draft, retrieve, explain, validate; application services enforce identity, cohort/séance access, publication, unlocks, grades, and status rules. Model calls are stateless where practical; the application records persist approved content, releases, permissions, learner activity, and conversation history.

### 14.2 MVP stack

| Layer | Choice | Responsibility |
|-------|--------|----------------|
| Language | TypeScript (all services) | One language across UI, API, agents |
| Frontend | React + Vite SPA | Formateur console + Apprenant workspace, role-scoped routes |
| Styling | Tailwind CSS | UI |
| Server state | TanStack Query v5 | API state, caching, mutations |
| Forms | React Hook Form | Form handling |
| Validation | Zod (shared packages) | Client + server + agent output contracts |
| Backend | Node.js + Express | REST API, auth, authorization, domain rules, orchestration of bounded AI workflows |
| Database | PostgreSQL 16 + pgvector | Domain data + embeddings + relational integrity |
| Migrations | SQL migration files (node-pg-migrate or Drizzle migrations) | No auto schema-sync in production |
| AI runtime | Ollama serving **one open-weight instruct model + one embedding model** | Local inference; structured output via JSON-schema-constrained decoding |
| AI port | `generateStructured()`, `embedDocuments()`, `healthCheck()` adapters | Local adapter now; cloud adapters only via a gated later phase |
| Jobs | In-process async worker + `ai_runs` table (Postgres-backed queue) | Long-running ingestion/generation; idempotent, resumable |
| Document parsing | pdf parsing, mammoth (DOCX), SheetJS (XLSX) | Untrusted input handling |
| Deployment | Windows Server; Ollama native + Node service + Postgres (Docker optional) | Local/LAN; no Kubernetes |

**Deferred until a proven need** (per R3/R4): Redis, Python/FastAPI AI engine, LangGraph, S3-compatible storage, cloud model adapters. Adding any of these later must not change the port interfaces or agent contracts.

### 14.3 Model selection prerequisites

Before implementation: verify institutional data-protection requirements; check server CPU, RAM, GPU/VRAM, and storage. Shortlist open-weight models with strong **French** instruction-following and structured-output reliability (e.g. Qwen2.5 7B/14B-Instruct, Llama-3.1-8B-Instruct class) and French-capable embeddings (e.g. bge-m3, nomic-embed-text) — final choice after the hardware check. Vector dimension follows the chosen embedding model and is never hard-coded. The application must degrade gracefully when the local model is unavailable for non-AI tasks and clearly report unavailability.

### 14.4 Monorepo structure

```text
pedagogical-ai-copilot/
├── apps/
│   └── web/                      # React + Vite (Formateur console + Apprenant workspace)
├── services/
│   └── api/                      # Node.js + Express: domain, auth, orchestration, agent roles
│       └── src/
│           ├── agents/           # one module per agent role: prompt, contract, tools
│           ├── workflows/        # bounded pipelines (W1..W5)
│           ├── ports/            # AI provider port + adapters (ollama, mock, future cloud)
│           ├── domain/           # curriculum, packs, publication, evidence rules
│           └── routes/
├── packages/
│   └── contracts/                # shared Zod schemas (API + agent outputs + pack schema)
├── database/
│   └── migrations/
├── storage/                      # source documents, generated artifacts (outside web root)
├── docs/
├── .env.example
└── spec3.md                      # this document = source of truth
```

---

## 15. Database design

Principles: PostgreSQL primary store; UUID PKs; explicit FKs and constraints; consistent `created_at`/`updated_at` (UTC storage); versioning for curricula, packs, and releases; planned templates separate from deliveries; provenance and AI-run metadata stored; JSONB only for flexible AI payloads — never as a substitute for relational modelling; soft delete only where audit justifies it.

### 15.1 Core tables

| Table | Key fields (beyond id/timestamps) |
|-------|-----------------------------------|
| `users` | role (`formateur`/`apprenant`), name, email, password_hash, status |
| `subjects` | code, title, total_hours, target_level, status |
| `curriculum_versions` | subject_id FK, version_number, source_type (`official`/`instructor_amendment`/`hybrid`), status (`draft`/`in_review`/`approved`/`archived`), change_summary, approved_by/at |
| `modules` | curriculum_version_id FK, title, order, planned_hours |
| `seances` (sequences) | module_id FK, title, order, duration, objectives, status |
| `competencies` | subject_id FK, code, title, type, expected_level; + criteria mapping to Guide d'Évaluation |
| `session_templates` | seance_id FK, duration, type, objectives JSONB, methods JSONB, equipment_requirements JSONB, version_number, status |
| `session_template_competencies` | template ↔ competency join |
| `curriculum_amendments` | version FK, author, date, reason, affected_seances, label — never shown as official |
| `cohorts` | name, code, start/end date, status |
| `cohort_subjects` | cohort_id, subject_id, curriculum_version_id, instructor — **composite FK enforcing version belongs to same subject** |
| `enrollments` | learner_id, cohort_id, date, status; unique active enrollment per learner/cohort |
| `session_deliveries` | template_id FK, cohort_subject_id FK, scheduled/delivered_at, actual duration, instructor_notes, changes JSONB |
| `source_documents` | subject_id FK, document_type (`pdm`/`guide_pedagogique`/`guide_evaluation`), source_authority, title, file_path, file_hash, version_label |
| `document_chunks` | source_document_id FK, chunk_index, content, page, section_ref, embedding vector(dim), metadata |
| `equipment` | name, category, quantity_available, status — used for TP feasibility |
| `pack_versions` | seance_id FK, plan_version, schema_version, status (`draft`/`in_review`/`approved`/`published`/`archived`), generation metadata, review state |
| `pack_sections` | pack_version_id FK, section_type (`slide_outline`/`demo`/`tp_exercise`/`learning_check`/…), audience (`student`/`instructor_only`), content JSONB, sources JSONB, status, provenance JSONB — **per-section drafts enable section regeneration** |
| `releases` | pack_version_id FK, published_by/at, version label — immutable published release |
| `unlocks` | release/séance × cohort or learner, granted_by, granted_at — checked on every read |
| `learning_check_submissions` | learner, item_id, response JSONB, auto_score, feedback, submitted_at |
| `tp_checklist_submissions` | learner, séance, checklist results JSONB, submitted_at, reviewed_by |
| `assessment_records` | learner, séance/competency, score, evidence, source (`platform`/`formateur`), recorded_by |
| `competency_evidence` | learner, competency, delivery nullable, attempt nullable, evidence_type, value JSONB, observed_at, assessor, source_ref |
| `support_status` | learner, competency/séance, status (`green`/`yellow`/`red`/`not_enough_evidence`), readiness flag, computed_at, rationale |
| `support_config` | thresholds (default 80/50), prerequisites, configured_by |
| `status_overrides` | learner, target, previous/new status, actor, timestamp, reason |
| `tutor_conversations` / `tutor_messages` | learner, séance scope, role, content, hint_cycle counters, retention clock |
| `ai_runs` | user FK, workflow_name, entity_type/id, status, provider, model, prompt_version, input_summary JSONB, error JSONB, started/completed_at |
| `audit_logs` | actor, target, action, timestamp, details |

### 15.2 Integrity rules

- All FKs explicit; indexes on FK columns used in joins/filters.
- Cohort-subject → curriculum version must belong to the same subject (composite key/trigger + tests).
- Never delete source documents referenced by generated artifacts without preserving provenance; never rewrite historical deliveries when templates change.
- Assessment scores ≤ max scores; planned hours consistent with approved programme totals.
- Transactions for multi-table domain operations.
- `instructor_only` content lives in rows/paths reachable **only** through Formateur-authorized queries; student queries join against releases and unlocks, never against draft or instructor tables.

---

## 16. API design

REST under `/api`, JSON bodies, consistent error format, request validation, pagination, auth middleware, idempotency keys for job-starting operations. Long-running jobs: `202 Accepted` + `run_id`; frontend polls or subscribes via SSE; **never** hold an HTTP request open for a full generation.

### 16.1 Routes

```text
# Auth
POST   /api/auth/login | /api/auth/logout | GET /api/auth/me

# Curriculum (Formateur)
GET/POST        /api/subjects
GET/PATCH       /api/subjects/:id
POST            /api/subjects/:id/curriculum-versions
GET             /api/curriculum-versions/:id
POST            /api/curriculum-versions/:id/approve
GET/POST        /api/curriculum-versions/:id/modules
GET/POST        /api/modules/:id/seances
GET/PATCH       /api/seances/:id
POST            /api/curriculum-versions/:id/amendments

# Documents & extraction
POST/GET        /api/source-documents
GET             /api/source-documents/:id
POST            /api/source-documents/:id/extract        → 202 run_id
GET             /api/ai/runs/:runId

# Equipment
GET/POST/PATCH  /api/equipment

# Packs (Formateur)
POST            /api/seances/:id/pack:generate           → 202 run_id
GET             /api/seances/:id/pack                    (current draft + releases)
POST            /api/pack-versions/:id/sections/:type:regenerate
POST            /api/pack-versions/:id/approve
POST            /api/pack-versions/:id/publish
POST            /api/releases/:id/unlocks                (per learner or cohort)
GET/POST        /api/ai/artifacts/:id/review             (reviewer issues)

# Equipment feasibility
POST            /api/pack-versions/:id/feasibility-check

# Cohort & learners (Formateur)
GET/POST        /api/cohorts
POST            /api/cohorts/:id/subjects
GET/POST        /api/learners
POST            /api/cohorts/:id/enrollments
GET             /api/learners/:id/progress
POST            /api/learners/:id/evidence
POST            /api/learners/:id/assessment-records
POST            /api/learners/:id/status-override
GET/PATCH       /api/support-config
POST            /api/analysis/cohort-question            (scoped to authorized cohort)

# Student (Apprenant — server-checked unlocks on every route)
GET             /api/student/seances                     (unlocked only)
GET             /api/student/seances/:id/pack            (student-facing sections only)
POST            /api/student/learning-checks/:itemId/submit
POST            /api/student/tp-checklist/:seanceId/submit
GET             /api/student/results
POST            /api/student/tutor/turn
GET             /api/student/tutor/conversations/:id
```

Student responses are assembled **only** from `audience = student` rows of published releases unlocked for that learner — the query layer makes instructor-only leakage structurally impossible, not merely filtered.

---

## 17. MVP acceptance criteria (pass/fail gate)

1. A Formateur can produce and validate a useful pack for a real séance in **≤ 15 minutes** of editing after generation.
2. Extracted curriculum data is reviewable with source references; unresolved extraction/source conflicts are visible before generation.
3. A student **cannot** retrieve locked séance content or instructor-only solutions through UI, API, export, search, or tutor under normal **and adversarial** inputs.
4. Every published student-facing pack has explicit Formateur approval and an identifiable version.
5. Tutor responses stay within authorized course material, avoid completing assigned TP work, and offer a productive next step when refusing.
6. After three unproductive hint cycles on one task, the tutor recommends direct Formateur support without disabling the account.
7. Each support/readiness recommendation is traceable to named assessment evidence, distinguishes missing evidence from failure, and is overridable.
8. Formateur cohort questions receive cohort-scoped answers with evidence and uncertainty stated.
9. Learners access only their own profile and results; peer names/grades/progress never appear in learner-facing responses.
10. Core access, publication, schema-validation, and status rules are testable deterministically without live LLM calls.
11. Every published formative activity and TP assessment maps to an approved competency and relevant Guide d'Évaluation criteria, or is explicitly held for Formateur review.
12. **(new, from spec.md)** A TP requiring unavailable equipment is flagged for the Formateur before publication.

Pilot measures: pack-editing time, generation/validation failure rate, student task completion, instructor corrections to generated material, usefulness of follow-up signals. These measure the product; they are not proof of learning impact without a proper study.

---

## 18. Delivery sequence

| Phase | Content | Corresponding issues/ |
|-------|---------|----------------------|
| 1 | Identity + accounts, one module/cohort, document upload, extraction review, editable approved séance plan (curriculum versions, amendments) | 01, 02 |
| 2 | Pack generation (Gate 0 → fabrication → validation → reviewers), instructor-only separation, section editing, approval, publish, unlock; equipment inventory + feasibility | 03, 04 |
| 3 | Student workspace, varied formative activities, TP checklist submission, Formateur review | 05 |
| 4 | Tutor with server-authorized scope, refusal behavior, hint-cycle escalation, Formateur conversation access | 06 |
| 5 | Explainable support indicators, thresholds, manual override, weekly summary | 07 |
| 6 | Retention enforcement + pilot review; then specify exam workflows and advanced analytics as separate phases | 08 |

Build rules (carried from spec.md §21.2): simple explicit architecture over premature abstraction; domain logic out of React; AI reasoning behind ports; DB writes behind controlled services; validate all external input; typed contracts between services; migrations over auto-sync; secrets out of source control; business-rule tests before complex AI behavior; every AI workflow observable and resumable; no agent directly alters official curriculum, grades, or learner status.

---

## 19. Security, privacy, and governance

- Secure password hashing and session/token handling; authorization on every protected endpoint; least privilege; secrets in env/secret manager, never committed.
- **Retention (spec2 verbatim):** tutor conversations and submissions retained through the cohort + 12 months, then deleted. Curriculum source documents and pack versions retained until the Formateur deletes the module. Only the Formateur triggers early deletion. Deletion actor and timestamp recorded.
- Role/cohort access enforced server-side for all learner records and conversations. Named profiles, grades, and progress analysis restricted to authorized Formateurs.
- Learners are told what the Formateur can see and that assessments/tutor activity guide support recommendations. Collect only instruction-necessary data.
- No learner conversations or submissions used for model training without separate explicit policy and consent.
- Secrets and provider credentials never appear in prompts, logs, client code, or exports.
- Generation failures and policy denials recorded without unnecessary sensitive learner content.
- Uploads: validate MIME/extension, size limits, store outside web root, treat text as untrusted, defend against prompt injection in retrieved documents, never execute embedded active content.
- AI governance: output is draft until approved; record model, provider, prompt version, sources; uncertainty and missing information visible; no fabricated citations; no autonomous grade/publication changes; approvals, rejections, and material edits logged.

---

## 20. Testing and evaluation

- **Frontend:** component tests for critical forms/workflows, validation and error states, API integration, e2e for curriculum and séance preparation.
- **Backend:** domain-rule unit tests, API integration, authorization tests, DB constraint tests, transaction and idempotency tests.
- **AI layer (deterministic, no live model):** Zod contract tests; agent tests against mock provider ports; workflow transition tests; RAG retrieval tests on a small known corpus; citation validation; prompt-injection resistance; adapter tests.
- **Security:** adversarial student-side attempts to fetch locked/instructor content across UI, API, export, search, tutor (criterion #3).
- **Pedagogical evaluation:** generated content scored against instructor-defined criteria (alignment, clarity, level, technical correctness, feasibility, safety, assessment validity, source quality) using a small dataset from the real module and instructor-approved examples.
- **Prompt versions are artifacts:** stored in the repo, referenced in provenance; model or prompt upgrades enable diffable regeneration under Formateur review.

---

## 21. Risks and mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Poor source-document quality | Incorrect curriculum extraction | Human validation, source references, extraction warnings, field-level correction without data loss |
| Hallucinated requirements/technical content | Unsafe or wrong training | RAG grounding, source-reference validation, Quality Reviewer, Formateur approval |
| TP requires unavailable equipment | Activity cannot be performed | Equipment inventory + feasibility gate before publication |
| Local model too slow / weak French | Poor UX, weak materials | Hardware check first, model shortlist, async jobs, section-level regeneration |
| Workflow fails mid-generation | Lost work | Postgres-backed runs, checkpointed sections, bounded repair, idempotent retries |
| Leakage of instructor content | Integrity/privacy failure | Structural separation (audience-scoped rows/paths), integrity reviewer, adversarial tests |
| Unfair progress signals | Learner harm | Evidence-based indicators, "Not enough evidence" state, thresholds visible, overrides audited |
| Sensitive data to cloud | Privacy breach | Local-only pilot; any future cloud behind a gated phase with its own privacy review |
| Scope grows too quickly | Delayed MVP | One module/cohort/formateur; deferred list (§3.2) enforced by review |

---

## 22. Open questions to resolve before/during implementation

1. Exact official documents for the pilot module (PDM, Guide Pédagogique, Guide d'Évaluation) and their quality?
2. Real modules, séances, competencies, and hour allocations for the chosen module?
3. Equipment inventory contents (list + quantities) for TP feasibility?
4. Server hardware: CPU, RAM, GPU/VRAM, storage → final model + embedding model + vector dimension?
5. Institutional data-protection requirements and sign-off for the disclosed tutor-review policy?
6. Official assessment scales and competency levels used by the centre?
7. Export format requirements beyond Markdown (Word/PDF) — confirmed as deferred?
8. Weekly digest delivery channel and schedule?
9. Single workstation vs shared LAN server for the pilot deployment?

---

## 23. Final product principle

The Copilot should make the Formateur more effective and support the Apprenant's reasoning — not remove humans from the pedagogical process. Value is measured by the quality, feasibility, traceability, and usefulness of materials and learning signals — not by the number of agents or the sophistication of the architecture. Start with one real module, one cohort, three séances; validate with the Formateur; expand based on observed needs through explicitly scoped later phases.
