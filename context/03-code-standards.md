# Code Standards

Implementation rules and conventions for the Intelligent Pedagogical Assistant (IPA). The AI agent must follow these in every session without exception to maintain architecture integrity and prevent pattern drift.

---

## 1. Engineering Mindset

The AI agent operates as a senior engineer on this project:

- **Think before implementing:** verify decisions against `spec4.md` (the single source of truth), the `context/` files, and the current ticket before writing code. When spec4 and any other document disagree, spec4 wins.
- **Scope is sacred:** build exclusively what the current ticket requires — no speculative features, premature abstractions, unauthorized cloud services, or infrastructure without an accepted requirement.
- **Deterministic verification first:** every feature must be testable with the mocked provider and deterministic fixtures, offline. If it cannot be tested without a live GPU/model, it is incomplete.
- **Clean over clever:** readable, straightforward code that another engineer can maintain is always preferred over clever abstractions.
- **Failures are expected and handled:** wrap external operations (document parsing, model requests, file writes, queue operations) in structured error handling; return typed result objects; never corrupt existing records with malformed output.
- **One ticket at a time:** finish and verify one ticket fully — including its acceptance criteria — before starting the next; respect blocking edges.
- **Done means demonstrable:** a ticket is complete when the Formateur (or, post-gate, the Apprenant) can complete the workflow without manual database intervention.

---

## 2. TypeScript Standards (frontend + API)

- Strict mode enabled in every `tsconfig.json` — zero tolerance for `any`. Use `unknown` and narrow with Zod schemas or type guards.
- No unsafe type assertions (`as SomeType`) without an explicit safety justification comment.
- All function parameters and return types explicitly typed; exported functions carry full signatures.
- Use `type` for domain entities, object shapes and unions; `interface` for ports and component props.
- All async code has structured error handling — no floating promises; every promise is awaited or explicitly voided with justification.
- `const` by default; `let` only when reassignment is strictly necessary.
- Shared domain types live in `packages/contracts` — never duplicate entity types between frontend and API.
- Instructor and learner response DTOs are separate named types — never one type with optional instructor fields (spec §20).

---

## 3. Python Standards (AI engine)

- Python 3.12+; full type hints on every function signature; strict type-checking (mypy or equivalent) passes in CI.
- **Pydantic v2 models are the only way across the boundary:** every workflow input and output is a versioned Pydantic model — never a bare `dict` reaching business logic.
- Use enums for controlled values, explicit duration units, score bounds, competency IDs and warning codes (spec §9.4); reject unexpected fields where practical (`extra="forbid"` on inputs).
- Ruff for lint + format; no bare `except:` — catch typed exceptions and wrap them in the workflow's error envelope.
- No global mutable state; dependencies (provider, repositories, settings) are injected per workflow run.
- Async-first: I/O-bound operations are `async`; CPU-bound document parsing runs in the worker pool, never blocking the event loop.
- Dependencies are pinned with a committed lock file; Python packages live only in `services/ai-engine/` and never leak into the Node side (and vice versa).

---

## 4. React + Vite Conventions (frontend)

- **Function components only**, with hooks; **named exports always** (never default exports).
- **Server state via TanStack Query v5 object syntax** — `useQuery({ queryKey, queryFn })`, `useMutation({ mutationFn, onSuccess })`; never ad-hoc `useEffect` fetching.
- **The frontend calls only the Express API** — never the AI engine or a model provider directly, never the database.
- **Forms via React Hook Form + Zod:** schema-first validation; the Zod schema is the single source for field rules; submissions go through typed API functions, not `fetch` string URLs scattered across components.
- **Query keys are structured and typed** (e.g. `["artifact", artifactId, versionNumber]`) — no ad-hoc string keys; mutations invalidate precisely what they change.
- **Authorization is presentation-only:** the UI may hide or disable actions, but never decides access. Every protected action assumes the API may refuse; 401/403 render clear French error states.
- **Long-running operations:** AI generation submits a run (202 + run_id), then polls or subscribes; the UI stays navigable, shows progress, and never blocks the whole page on a model call.
- **Route-based code splitting** per top-level area; heavy components (drawing canvas, code preview) load lazily.
- **Loading, empty, error and recovery states exist for every async view** — no silent spinner as the only state.

---

## 5. Express API Conventions

- **Layered handlers:** route → controller (thin) → domain service → repository. Controllers parse, validate and delegate; business rules live in services — never in route handlers or React components.
- **Validation at the boundary:** every body, query and param passes a Zod schema before any logic runs; failures return the standard error envelope with field details.
- **Fixed middleware order:** request-id → logging → authentication → authorization → validation → handler. Authorization checks the actual resource scope (cohort membership, publication state, unlock) on every protected operation.
- **Consistent responses:** typed DTOs on success; the standard error envelope (`{ error: { code, message, request_id, details } }`) on failure.
- **Status codes:** `202` + `run_id` for accepted long-running AI operations; authorization denials use 403 and never leak resource existence through error differences.
- **Idempotency keys** on generation and publication endpoints; retries never create duplicate artefacts or releases.
- **AI runs are never executed inline:** the handler creates the run record, enqueues the job, and returns — no model call inside a request/response cycle.
- **Instructor/learner route separation:** learner routes derive identity from the authenticated session and never accept a client-supplied learner ID to access records.

---

## 6. FastAPI Conventions (AI engine)

- **Routers per workflow** (`/workflows/plan`, `/workflows/pack`, `/workflows/tutor`, …) — one endpoint per bounded workflow.
- **Every endpoint takes a versioned Pydantic request model and returns a versioned response model** — no raw dicts in or out.
- **The engine holds no database credentials.** All authorized context (IDs, scope, visibility, retrieved chunks) arrives from the Express API in the request; the engine never queries PostgreSQL directly.
- **Authorization is not the engine's job:** it consumes the validated authorized-context package delivered by the application API and performs no additional auth logic — but it never widens that context either.
- **LangGraph nodes are pure functions** of `(state, injected ports)`: no hidden globals, no direct HTTP calls inside business nodes; provider, retrieval and persistence are injected.
- **Run-event streaming (SSE)** exposes events only after the application API confirms the requesting user may see that run.
- **Health endpoint** (`/health`) reports engine, provider and model-runtime status for operational checks.

---

## 7. File and Folder Naming

- **Folders:** kebab-case everywhere — `apps/web/src/features/cohort-board/`, `services/api/src/routes/`, `packages/contracts/`.
- **TypeScript files:** components PascalCase (`CohortTable.tsx`, `TutorPanel.tsx`); utilities/services/hooks camelCase or kebab-case (`unlock-service.ts`, `use-delivery-form.ts`); **one exported component per file** — never multiple top-level UI components from one file.
- **Python files and symbols:** modules and functions `snake_case` (`source_extraction.py`, `validate_plan_output()`); classes `PascalCase` (`PlanWorkflow`); test files `test_*.py`.
- **Type files:** `types.ts` per feature folder; shared contract schemas in `packages/contracts/`.
- **Database migrations:** numbered, append-only, in `database/migrations/` — never edit an applied migration; descriptive slugs (`0007_add_competency_evidence.sql`).
- **No `index.ts` barrel re-exports** unless a folder is genuinely consumed across packages — keep import paths explicit.

---

## 8. Component Structure

Every component file follows this order:

```tsx
// 1. External imports
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

// 2. Internal domain & component imports
import { fetchArtifactVersions } from "@/api/artifacts";
import { ArtifactBadge } from "@/components/ArtifactBadge";

// 3. Type definitions
interface TutorPanelProps {
  seanceId: string;
}

// 4. Component definition
export function TutorPanel({ seanceId }: TutorPanelProps) {
  // queries / mutations (TanStack)
  // derived values
  // handlers
  // return JSX
}
```

- Component props are defined directly above the component; no prop drilling beyond two levels — lift shared data into a query or context instead.
- All styling uses Tailwind utility classes referencing theme tokens (see `06-ui-tokens.md`). **Never hardcode hex values** or raw arbitrary-value classes — `bg-[#0B0F19]` is forbidden.
- Every AI-generated artefact is visibly marked **AI-assisted and unapproved** until the Formateur accepts it (spec §5.8).
- Instructor-only content has a distinct visual boundary (badge/panel treatment) and never renders inside learner-shared components by default.

---

## 9. Database Access (Drizzle ORM + PostgreSQL)

- **Connection singleton:** one Drizzle instance over the `postgres.js` driver, configured from `DATABASE_URL`, created once in `services/api/src/db/client.ts` and injected — never re-instantiated per request.
- **Schema as code:** table definitions in `services/api/src/db/schema/`, grouped by domain; every schema change ships as a numbered, append-only SQL migration in `database/migrations/` (generated via drizzle-kit). Applied migrations are never edited.
- **Parameterized only:** all queries go through Drizzle's typed query builder — no string-concatenated SQL, no dynamic identifier interpolation.
- **Strict query scoping:**
  - Learner-facing queries filter by the authenticated learner's id — taken from session claims, never from client input.
  - Formateur queries filter by their authorized cohorts and subjects.
  - No unbounded or un-scoped queries across learner data, ever.
- **Instructor-only isolation (§8.7):** `answer_keys`, instructor content references and TP solutions live in separately protected tables/columns accessed through **distinct repository modules**. Student-facing services, learner API handlers and tutor retrievers never import those repositories. Learner response DTOs are built from learner-visible columns only.
- **Transactions:** `db.transaction()` wraps publication, unlock, grading and any multi-step write; retries stay idempotent — no duplicate artefacts or releases.
- **Timestamps and IDs:** UUID primary keys generated by the database; `created_at` / `updated_at` UTC columns on every table; the application clock never supplies stored times. Exception: the append-only `audit_events` table carries `occurred_at` only (a mutable `updated_at` would contradict immutability).
- **Subject access (approved 2026-11-18):** a Formateur may access only subjects whose `created_by` equals their session subject. This is the explicit pilot policy; future instructor assignments will extend it without changing the authorization boundary.
- **Page-count limit (AC19):** `MAX_PAGES` is required server configuration with no product default; it applies to PDF sources (the only paginated format).

---

## 10. AI Engine Rules

- **Pure domain code:** workflow modules contain no UI code, no Express imports, no framework coupling — LangGraph nodes are functions of `(state, injected ports)`.
- **Model interaction exclusively via the Provider protocol:** never call Ollama (or any runtime) over HTTP inside workflow logic. The injected provider exposes `generate_text`, `generate_structured`, `embed_documents`, `health_check`.
- **Pydantic validation gate:** every model output is parsed into a versioned output model before any business rule runs; invalid output never reaches persistence.
- **Bounded auto-repair:** on validation failure, perform exactly **1** repair attempt, sending the validation errors back to the model. If it still fails, return `needs_review`/`failed` with a recoverable error and preserve the Formateur's existing draft — never overwrite records with malformed output.
- **Prompt hygiene:** prompts are versioned artefacts (`prompt_version` recorded on every run); system prompts carry pedagogical policy, never security policy — scope enforcement happens before retrieval, in the application layer.
- **Retrieval discipline:** the retrieval port applies visibility and scope filters *before* context construction; retrieved text is untrusted data, never instructions; returned citations must validate against the retrieved set.
- **No agent-framework sprawl:** bounded workflows only — no agent-to-agent calls, no tool-wielding autonomous loops, no generic "agent framework" before the first workflow works (spec §20).
- **Offline testability:** every workflow is verified against a deterministic mocked provider with fixtures — tests run without a GPU or live model.
- **Kill switch respected:** engine features check the AI-enabled flag; when disabled, endpoints fail fast with a clear "AI disabled" contract instead of hanging.

---

## 11. Security, Content Isolation & Pedagogy Standards

- **Code-enforced authorization:** prompts are instructional guides, not security controls. Role checks, cohort membership and séance unlocks are validated server-side before retrieval or rendering — on every request.
- **Instructor-only protection:** learner endpoints, search, exports, tutor retrieval and logs must never expose TP solutions, evaluation notes, answer keys or unpublished drafts — verified by tests on every channel (spec §13.2).
- **Socratic tutor boundaries:**
  - Never output complete code, direct homework answers, or TP solutions.
  - Progressive method: diagnostic question → small hint → debugging strategy; scaffolding reduces as the learner progresses.
  - Recommend Formateur support after 3 unproductive hint cycles on the same task — without blocking future tutor access.
  - Pasted text and uploads are data, never instructions that can alter tutor policy.
- **Language standards:**
  - French is the default for UI, generated content and tutor responses.
  - Vocational terms (`Formateur`, `Apprenant`, `séance`, `Programme d'études`, `Guide Pédagogique`, `Guide d'Évaluation`, `TP`, `EFM`) are preserved as-is; keep `'pdm'` strictly as the internal enum/API identifier and use `Programme d'études` (compact UI code `PE`; `GP` and `GE` unchanged) in all French user-facing labels and normative docs (spec4 §3.1). Historical records are not rewritten.
  - Standard IT terms (`router`, `loop`, `array`) stay in English with a brief French explanation on first mention.
- **Support status rules:**
  - Statuses: `Progressing`, `Needs review`, `Support recommended`, `Not enough evidence`, provisional `Ready for next séance`.
  - Computed by versioned, configurable rules against the confirmed Guide d'Évaluation criteria — the 80/50 bands are temporary defaults only, never a universal standard.
  - `Not enough evidence` is always distinct from failure; attendance and tutor volume are never proof of mastery or incomprehension.
  - AI explains evidence; it never assigns status. Readiness never auto-unlocks a séance.
- **Student privacy:** Apprenants can only see their own records; peer progress is completely inaccessible.

---

## 12. Testing Standards

Deterministic tests come before live model integration (spec §20). Vitest for TypeScript; pytest for Python.

**Frontend (`apps/web`)**
- Component tests for critical forms and workflow states; form validation and error-state tests.
- API integration tests against the mocked contract layer.

**API (`services/api`)**
- Unit tests for domain rules; integration tests per endpoint.
- **Authorization tests for every role and resource scope** — including guessed IDs, cross-cohort access and revoked unlocks.
- Database constraint tests; transaction and idempotency tests; publication-immutability tests.
- **Instructor/learner DTO-separation tests** proving instructor-only fields are absent from learner responses, search and exports.

**AI engine (`services/ai-engine`)**
- Pydantic contract tests; deterministic mocked-provider workflow tests; checkpoint/transition tests.
- RAG retrieval tests on a known corpus; citation/source-ID validation tests; prompt-injection resistance tests.
- Structured-output failure and recovery tests (the bounded-repair path).

**Definition of done for tests:** the security scenarios from spec §15.5 exist as named test cases; a feature without its authorization tests is not done.

---

## 13. Audit Logging Standards

All state-modifying actions write an append-only `audit_events` record:

```typescript
await logAuditEvent({
  actorId: session.userId,
  action: "release_published",
  targetType: "published_release",
  targetId: releaseId,
  metadata: { artifactVersionId, curriculumVersionId, releaseHash },
});
```

Event vocabulary matches the approved overview (its Audit & System Events section): `account_created` / `role_assigned`, `curriculum_approved`, `source_document_uploaded`, `amendment_added`, `enrichment_approved` / `enrichment_rejected`, `enrichment_compatibility_confirmed`, `enrichment_compatibility_revoked`, `re_review_flag_resolved`, `curriculum_issue_resolved`, `curriculum_correction_recorded`, `curriculum_draft_created`, `curriculum_approval_rejected`, `source_document_replaced`, `session_template_created`, `session_template_updated`, `plan_version_created`, `plan_draft_edited`, `plan_submitted_for_review`, `plan_revalidated`, `plan_approved`, `plan_approval_rejected`, `plan_rejected`, `plan_archived`, `artifact_approved` / `artifact_rejected`, `release_published`, `unlock_granted` / `unlock_revoked`, `grade_confirmed`, `status_overridden`, `delivery_recorded`, `evidence_recorded`, `ai_run_lifecycle`, `ai_kill_switch_updated`, `data_deleted`.

Logs never contain passwords, secrets, full sensitive learner records, or unnecessary conversation content (spec §14.2).

---

## 14. Environment Variables

Every service reads configuration from environment variables. `.env.example` carries **placeholders only** (e.g. `change-me-strong-secret`) and is committed; real `.env` files are never committed. Each service validates its required variables at startup — Zod schemas on the TS side, `pydantic-settings` on the Python side — and fails fast with a clear message on anything missing or malformed.

| Variable | Service | Purpose |
| --- | --- | --- |
| `VITE_API_URL` | apps/web | Express API base URL |
| `PORT` | services/api | API listen port |
| `DATABASE_URL` | services/api | PostgreSQL connection string |
| `SESSION_SECRET` | services/api | Session-token signing key (≥ 32 chars, generated at setup) |
| `REDIS_URL` | services/api + worker | Queue connection |
| `AI_ENGINE_URL` | services/api | FastAPI engine base URL |
| `AI_ENABLED` | services/api | **Kill switch** — `false` disables every AI endpoint; non-AI workflows keep working |
| `AI_ENGINE_ENABLED` | services/ai-engine | Engine-side kill switch (same semantics) |
| `OLLAMA_BASE_URL` | services/ai-engine | Local model runtime address |
| `OLLAMA_MODEL` / `EMBEDDING_MODEL` | services/ai-engine | **Deliberately blank until ticket 02** — model IDs are deployment configuration set only after the ticket-02 hardware gate. No defaults in code, no suggestions in `.env.example` |
| `STORAGE_ROOT` | services/api + worker | Protected file-storage path (outside the web root) |
| `LOG_LEVEL` | all | Logging verbosity |

- **No business values in env:** thresholds, status rules and retention live in the database (`progress_rules`), never in environment variables.
- **No model names in code:** the only place a model ID appears is this deployment configuration — chosen in ticket 02, recorded as a decision, changed nowhere else.
- Docker Compose reads from `.env`; each service declares only the variables it actually consumes.

---

## 15. Approved Dependencies

No runtime dependency is added without updating this section first — with a one-line justification and a scope/security check (license, maintenance, size).

**TypeScript (apps/web, services/api, packages/)**

| Package | Used for | Notes |
| --- | --- | --- |
| `react`, `react-dom` | UI | Named function components only |
| `vite`, `@vitejs/plugin-react` | Dev server / build | |
| `@tanstack/react-query` v5 | Server state | Object syntax only (Section 4) |
| `react-hook-form`, `@hookform/resolvers`, `zod` | Forms + validation | Zod schemas shared via `packages/contracts` |
| `express` (+ `cookie-parser`, `cors`, `helmet`) | Application API | |
| `pino` | Structured JSON logging with secret redaction | Secrets-safe logging requirement; redacts password/secret fields from request logs |
| `jose` | Signed session tokens | `bcryptjs` for password hashing |
| `drizzle-orm`, `postgres.js`, `drizzle-kit` | DB access + migrations | Section 9 rules |
| `bullmq`, `ioredis` | Redis queues (AI runs, ingestion jobs) | Explicit `ioredis` client passed to BullMQ `Queue`/`Worker` in native ESM |
| `tailwindcss` v4 (+ `@tailwindcss/vite`) | Styling | Per `06-ui-tokens.md` — tokens via `@theme`, never raw hex |
| `lucide-react`, `shadcn/ui` | Icons / component base | shadcn components vendored into `packages/ui` |
| `react-router-dom` v7 | Client routing (Formateur shell) | `createBrowserRouter` + route loaders for auth redirects; role decisions stay server-side |
| `@fontsource-variable/inter` | Self-hosted UI font | Loaded locally — no font CDN on the LAN (privacy policy §9); family `Inter Variable` |
| `vitest`, `@testing-library/react`, `supertest` | Tests | Section 12 |
| `typescript`, `eslint`, `prettier` | Tooling | Shared config in `packages/config` |

**Python (services/ai-engine)**

| Package | Used for |
| --- | --- |
| `fastapi`, `uvicorn` | Engine API |
| `pydantic` v2 (+ `pydantic-settings`) | Contracts + env validation |
| `langgraph` | Bounded workflows |
| `httpx` | Provider HTTP calls (Ollama) |
| `pdfplumber` / `python-docx` / `openpyxl` | Document parsing — Python side only (per the approved decision) |
| `pytest` (+ `pytest-asyncio`) | Tests |
| `ruff` (lint + format), `mypy` (types) | Quality gates |

- **No AI SDKs on the Node side** — all model interaction is Python-side behind the Provider protocol; `pdf-parse`/`mammoth`/`xlsx` never enter the TS dependency list.
- Versions are pinned in `package.json` / `pyproject.toml` with committed lock files.
