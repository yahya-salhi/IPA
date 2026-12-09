# Ticket 08 — Slice 4 Decision Record & Implementation Plan

**Status:** Decisions D1–D6, H1-A, H2-A, H1-T3 Option A, and Repair-Mode Engine-Side `AI_DISABLED` Mapping Approved & Documented; ADR-05 Reconciliation Complete (Working Tree; Audited `CONSISTENT WITH NON-BLOCKING OBSERVATIONS`) — **READ-ONLY Planning Artifact**  
**Implementation Authorization:** **NOT GRANTED** (Slice 4A and Slice 4B remain NOT GRANTED / NOT YET IMPLEMENTED / NOT YET VERIFIED; wait for separate explicit human authorization for Slice 4A, then separate human acceptance of 4A before Slice 4B)  
**Date:** 2026-12-09  
**Branch Baseline:** `feature/ticket-08-pedagogical-plan-approval` (`219e63a` — Slices 0, 1, 1B Hardening Pillars 1–4, Slice 2, and Slice 3 complete)  
**Upstream Authority:** `.scratch/pedagogical-ai-copilot/spec4.md` · `.scratch/pedagogical-ai-copilot/issues/08-pedagogical-plan-approval.md` · `docs/adr/ticket-08-pedagogical-plan-adrs.md` (ADR-01..ADR-10, C1–C3; ADR-05 reconciled on 2026-12-09 in working tree: §4.2 M2–M4 `L863–L877`, §7 M5–M9 `L925–L933`, §8 state-qualified + F1/F2 `L943–L944`; audited `CONSISTENT WITH NON-BLOCKING OBSERVATIONS`; ADR-03, ADR-10, and ADR-05 §§4.3/9 remain untouched)

---

## 1. Inspected Authoritative Sources

All decisions, contracts, paths, middleware orders, error codes, and database invariants below were verified directly against the current repository:

- **Product & Architecture:**
  - `.scratch/pedagogical-ai-copilot/issues/08-pedagogical-plan-approval.md`
  - `docs/adr/ticket-08-pedagogical-plan-adrs.md` (ADR-01..ADR-10, especially ADR-03 §2.1/§3.4/§4–§5, ADR-05 §2–§9, ADR-07 §4.10–§4.12, ADR-10 Decision 1 §1.1–§1.6 & Decision 4 C1)
  - `context/05-build-plan.md`, `context/09-progress-tracker.md`, `memory.md`
- **Contracts & Database (Slices 0–1):**
  - `packages/contracts/src/ai-runs.ts` (`ndjsonStreamFrameV11Schema`, `ndjsonResultFrameV11Schema`, `ndjsonPlanSourceCitationSchema`)
  - `packages/contracts/src/pedagogical-plan.ts`
  - `database/migrations/0013_pedagogical_plan_and_role_isolation.sql` (`ipa_internal.lock_and_verify_plan_stage5_context`, `enforce_session_template_integrity`, `enforce_plan_run_source_snapshot_membership`, `verify_plan_stage5_provenance_completeness`, `curriculum_re_review_flags` constraints, 3-role privileges)
- **Python AI Engine (Slice 3 — Frozen Reference Contract, Out of Scope for Slice 4):**
  - `services/ai-engine/src/ai_engine/api.py` (`POST /workflows/plan`, `POST /embeddings` HTTP 429 + `Retry-After` + `detail.retry_after_seconds`)
  - `services/ai-engine/src/ai_engine/workflows/pedagogical_plan.py` (single-pass LangGraph workflow, NDJSON v1.1 streaming, `SCHEMA_VALIDATION_REPAIRABLE`, `AI_PROVIDER_RATE_LIMITED` failure frame with `data.retry_after_seconds`, Checkpoint #3 `state.planOutput`)
  - `services/ai-engine/src/ai_engine/workflows/plan_contracts.py` (`PlanWorkflowRequest`, `ResultFrameV11`, `ResultPayloadV11`)
- **Node API & Worker Baseline (`services/api`):**
  - `services/api/src/ports/ai-engine-client.ts` (`AiEngineRequestError`, `AiEngineClient`)
  - `services/api/src/services/ai-engine-client-http.ts` (`getHealth`, `embedTexts`, `executeWorkflow`)
  - `services/api/src/services/ai-worker-service.ts` (`publishPendingOutboxBatch`, `reapExpiredLeases`, `processAiRunJob`, claim/attempt/backoff/outbox logic)
  - `services/api/src/services/ai-runs-service.ts` (`retryAiRun`, `listAiRuns`, `getAiRunDetail`)
  - `services/api/src/repositories/formateur-retrieval-repository.ts` (`queryFormateurRetrievalCandidates`)
  - `services/api/src/services/formateur-retrieval-service.ts` (`queryFormateurGroundedSources`)
  - `services/api/src/domain/retrieval-ranking.ts` (`rankRetrievalCandidates`, `matchesUnlockedSessionKeys`)
  - `services/api/src/ports/downstream-rereview-marker.ts` (`DownstreamReReviewMarker`, `createDefaultReReviewMarkers`)
  - `services/api/src/app.ts`
  - `services/api/src/routes/auth-routes.ts`, `services/api/src/routes/subject-routes.ts`, `services/api/src/routes/curriculum-routes.ts`, `services/api/src/routes/ai-routes.ts`, `services/api/src/routes/health-routes.ts`
  - `package.json`, `services/api/package.json`

---

## 2. Formal Decision Record (D1–D6, H1-A, H2-A, H1-T3 Option A & Repair-Mode `AI_DISABLED`)

| ID | Topic | Approved Choice | Status |
| --- | --- | --- | --- |
| **D1** | Node AI Engine Client (HTTP 429, `Retry-After`, `AiEngineRequestError`, `executePlanWorkflow`) | **Option A** — Strict RFC 9110 header-first parsing + JSON fallback, raw `retryAfterSeconds`, HTTP 429 retryable across all 3 methods, dedicated `executePlanWorkflow()` | Human-approved |
| **D2** | Worker Retry Policy, NDJSON v1.1 Failures & `[1, 60]` Backoff Clamping | **Option A** — Worker-owned ADR-05 §8 transient allowlist on thrown errors & `mode='generate'` `ResultFrameV11(status='failed')`, `[1, 60]` clamp / `min(30, 2 ** attempts)` fallback via `job_outbox.next_attempt_at`, irreversible post-`schema_repair_claimed` terminal boundary | Human-approved |
| **D3** | Stage 1 Role-Partitioned Retrieval, Enrichment Scoping & Bucket Budgets | **Option A** — 4 independent role-tailored passes (`6 / 5 / 4 / 4`, max 19), 1 batched `embedTexts()` call for active queries, dedicated `queryFormateurEnrichmentCandidates(amendmentIds)`, Checkpoint #1 `enrichmentAuthorization`, zero synthetic chunks | Human-approved |
| **D4** | Auth-Before-JSON Middleware Refactor Scope in `app.ts` | **Option A** — Remove global `express.json({ limit: "100kb" })`, move `requestContext(deps.logger)` first, auth-before-JSON on all protected routers, route-local JSON on `/api/curriculum`, preserve `express.raw({ type: () => true })` on upload/replace routes | Human-approved |
| **D5** | Service Modularization & Implementation Sub-Slice Sequencing | **Option A** — Modular services/routes (`plan-worker-pipeline.ts`, `session-template-service.ts`, `curriculum-hierarchy-service.ts`, `routes/session-template-routes.ts`, `sessionTemplateReReviewMarker`) delivered as two independently accepted atomic sub-slices (**4A → gate → 4B**) | Human-approved |
| **D6** | Designated Slice 4 Documentation Target Path(s) | **Option A** — Dedicated `docs/plans/ticket-08-slice-4-plan.md` + 1-line link in `context/09-progress-tracker.md`; `docs/adr/ticket-08-pedagogical-plan-adrs.md` preserved untouched at decision time (reconciled 2026-12-09 in working tree: ADR-05 §4.2 M2–M4 `L863–L877`, §7 M5–M9 `L925–L933`, §8 state-qualified + F1/F2 `L943–L944`; audited `CONSISTENT WITH NON-BLOCKING OBSERVATIONS`; ADR-03, ADR-10, ADR-05 §§4.3/9 untouched) | Human-approved |
| **H1** | Kill Switch Placement Relative to `schema_repair_claimed` Commit *(refines D2)* | **Option A** — Kill Switch before repair claim commit | Human-approved |
| **H2** | Worker Attempt Counter Semantics on Kill Switch Deferral *(refines D2)* | **Option A** — Preserve Ticket 06 attempt semantics | Human-approved |
| **H1-T3** | Post-Repair-Claim Final Availability Check *(refines H1-A / D2)* | **Option A** — Sequential best-effort decision-point check (`AI_ENABLED=false` short-circuit → Python Health → fresh PostgreSQL `ai_runtime_settings.ai_enabled` read → immediate decision; never `Promise.all`; OFF → `SCHEMA_VALIDATION_FAILED` + `disableReasons`; ON → best-effort dispatch, no strict cancellation guarantee) | Human-approved |
| **Repair `AI_DISABLED`** | Python Engine-Side `AI_DISABLED` in `mode="repair"` After Repair Claim *(refines H1-A / D2)* | Terminal `failed` with `SCHEMA_VALIDATION_FAILED` (never `AI_DISABLED`), `run_failed` payload `disableReasons: ["env_engine_disabled"]`, zero requeue / new Outbox row / auto-retry (not generalized to `mode="generate"` before repair claim) | Human-approved |

**Decision Interaction:** **H1-A**, **H2-A**, **H1-T3 Option A**, and the **repair-mode engine-side `AI_DISABLED` mapping** refine **D2**'s worker retry and repair-boundary planning without altering **D1–D6**. All corresponding ADR-05 amendments (§4.2 M2–M4, §7 M5–M9, §8 F1/F2) are complete and audited consistent in the working tree; Slice 4A and Slice 4B remain **NOT GRANTED / NOT YET IMPLEMENTED / NOT YET VERIFIED**.

---

### D1 — Node AI Engine Client (`AiEngineRequestError`, HTTP 429, `Retry-After` & `executePlanWorkflow`)

- **Approved Choice:** **Option A — Strict RFC 9110 Header-First Parsing & Dedicated `executePlanWorkflow()`.**
- **Rejected Alternatives:**
  - *Option B (JSON `detail.retry_after_seconds` only, no RFC 9110 header parsing):* Rejected because upstream proxies/gateways or RFC 9110 HTTP-date headers would be lost.
  - *Option C (Clamp `[1, 60]` inside `ai-engine-client-http.ts`):* Rejected because it collapses raw `Retry-After: 0` vs `1` inside transport code and conflates HTTP client transport with worker scheduling policy.
- **Exact Technical Behavior:**
  1. **Strict Header-First `Retry-After` Parsing (HTTP 429):**
     - Parse HTTP `Retry-After` response header **first**, supporting both RFC 9110 §10.2.3 forms (mirroring Slice 3's reference semantics):
       - OWS-trimmed (`" \t"` only) ASCII unsigned integer delay-seconds (`^[0-9]+$`), preserving explicit `0` as `0`.
       - Strict RFC 9110 §5.6.7 HTTP-date (IMF-fixdate / obsolete RFC 850 with one-sided `> 50` year century pullback and strict post-resolution UTC weekday check / ANSI C asctime), converted to non-negative remaining seconds (`Math.max(0, Math.ceil((targetMs - nowMs) / 1000))` or past dates → `0`).
     - Reject invalid, signed (`-5`, `+5`), fractional (`1.5`), empty, or non-conforming values.
     - If the header is absent or invalid, fall back to JSON body `detail.retry_after_seconds` (strictly non-negative safe integer; reject booleans, floats, strings, negatives).
     - If neither source yields a valid value, use `null`.
     - Preserve strict distinction between `0` (valid explicit zero-second delay) and `null` (absent/invalid); never use truthiness checks (`if (retryAfter)`) that treat `0` as missing.
  2. **`AiEngineRequestError` Contract (`services/api/src/ports/ai-engine-client.ts`):**
     - Extend with `readonly retryAfterSeconds: number | null` (default `null`).
     - Must carry the **raw, unclamped** validated delay. `[1, 60]` clamping is strictly prohibited inside `ai-engine-client-http.ts`.
  3. **HTTP 429 Retryability (`services/api/src/services/ai-engine-client-http.ts`):**
     - Classify HTTP `429` as `retryable: true` across **all three** AI Engine client methods:
       - `embedTexts()` (`POST /embeddings`)
       - `executeWorkflow()` (`POST /workflows/execute`)
       - `executePlanWorkflow()` (`POST /workflows/plan`)
     - Propagate parsed `retryAfterSeconds` on the thrown `AiEngineRequestError` (defaulting error `code` to `"AI_PROVIDER_RATE_LIMITED"` when status is `429` and body carries no `detail.code`).
  4. **Dedicated `executePlanWorkflow()` Method:**
     - Add `executePlanWorkflow(input: EnginePlanWorkflowInput, options?: { signal?: AbortSignal; timeoutMs?: number }): AsyncIterable<NdjsonStreamFrameV11>` on `AiEngineClient` and implement in `ai-engine-client-http.ts` targeting `POST /workflows/plan` and parsing each NDJSON line strictly with `ndjsonStreamFrameV11Schema` (`packages/contracts/src/ai-runs.ts`).
     - **Pre-stream HTTP 429 (Python or proxy/gateway):** Throw retryable `AiEngineRequestError` with raw `retryAfterSeconds: number | null`.
     - **Post-start stream failures (HTTP 200 NDJSON v1.1):** Yield every frame (including `ResultFrameV11(status="failed", ...)`) verbatim to the worker. Never reinterpret a mid-stream failure frame as a pre-stream HTTP 429, never auto-retry inside the HTTP client, and never restart/replay the stream.
     - **Truncated/aborted stream without terminal result frame:** Surface `AI_ENGINE_INCOMPLETE_STREAM` (retryable) to the worker (or `EXECUTION_ABORTED` non-retryable on external abort signal).
- **Responsibility Boundary:**

| Component | Owned Responsibility |
| --- | --- |
| `ai-engine-client-http.ts` | Strict RFC 9110 header-first + JSON fallback parsing; propagate raw `retryAfterSeconds: number \| null`; classify HTTP 429 retryable; stream NDJSON v1.1 verbatim |
| `AiEngineRequestError` | Immutable transport error carrying `code`, `message`, `status`, `retryable`, `retryAfterSeconds: number \| null` |
| `executePlanWorkflow()` | Strict pre-stream HTTP error vs post-start NDJSON v1.1 frame separation; zero client-side retry |
| Worker retry scheduler (`D2`) | ADR-05 §8 allowlist classification, `[1, 60]` clamping, `min(30, 2 ** attempts)` fallback, fenced `job_outbox.next_attempt_at` requeue |

- **Slice 3 Compatibility:** Preserves Slice 3 Python `POST /workflows/plan` (true NDJSON v1.1 streaming, zero per-request `health_check()`, mid-stream 429 as `ResultFrameV11`) and `POST /embeddings` (HTTP 429 + `Retry-After` + `detail.retry_after_seconds`) with **zero Python changes**.

---

### D2 — Worker Retry Policy, NDJSON v1.1 Failures & `[1, 60]` Backoff Clamping

- **Approved Choice:** **Option A — Worker-Owned ADR-05 §8 Transient Retry Policy with Strict Irreversible Post-`schema_repair_claimed` Boundary.**
- **Rejected Alternatives:**
  - *Option B (Treat all mid-stream `ResultFrameV11(status='failed')` as immediately terminal):* Rejected because Slice 3 Decision Q1 (Option B1) delivers mid-stream provider 429/timeout/unavailable errors via HTTP 200 NDJSON v1.1 failure frames; refusing to retry them would break ADR-05 §8 transient resilience.
  - *Option C (Auto-retry transient `ResultFrameV11` failures during `mode='repair'`):* Rejected because it violates ADR-05 §4.3's strict one-repair-per-epoch invariant.
- **Exact Technical Behavior:**
  1. **Single Authoritative Transient Allowlist (ADR-05 §8):**
     - Do **not** invent a new error allowlist. Apply ADR-05 §8's exact transient allowlist (`AI_ENGINE_UNREACHABLE`, `AI_RUN_TIMEOUT`, `AI_PROVIDER_TIMEOUT`, `AI_PROVIDER_UNAVAILABLE`, `AI_PROVIDER_RATE_LIMITED`, `AI_ENGINE_INCOMPLETE_STREAM`, `WORKER_LEASE_EXPIRED`, and transient HTTP 5xx / network reset transport failures) to **both**:
       1. Thrown `AiEngineRequestError` instances (e.g., Stage 1 `embedTexts()` HTTP 429/5xx/timeout, or Stage 2 pre-stream `executePlanWorkflow()` HTTP 429/5xx/unreachable/timeout/incomplete stream).
       2. Mid-stream `ResultFrameV11(status="failed")` received during **`mode = "generate"`** (before `schema_repair_claimed` is committed).
     - Any non-allowlisted error code terminates immediately as `failed` (zero auto-retry).
  2. **Retry Delay Calculation & `[1, 60]` Clamping (Worker-Owned):**
     - Source of raw delay:
       - From `AiEngineRequestError`: `error.retryAfterSeconds` (`number | null`).
       - From `ResultFrameV11(status="failed")`: validate `payload.data.retry_after_seconds` strictly as a non-negative safe integer (`typeof v === "number" && Number.isInteger(v) && v >= 0`); otherwise `null`.
     - Formula:
       - When `retryAfterSeconds !== null` (explicitly distinguishing `0` from `null`, zero truthiness checks):
         `delaySeconds = Math.min(60, Math.max(1, retryAfterSeconds))`
         (`0 -> 1s`, `1 -> 1s`, `15 -> 15s`, `60 -> 60s`, `120 -> 60s`).
       - When `retryAfterSeconds === null`:
         `delaySeconds = Math.min(30, 2 ** job.attempts)`
     - **Verified `attempts` Counter Convention (`services/api/src/services/ai-worker-service.ts:662-684, 1427-1429`):**
       - `background_jobs.attempts` starts at `0` while queued/unclaimed.
       - Atomic worker claim increments `nextAttempt = job.attempts + 1` immediately upon transitioning `queued -> running` (so attempt 1 has `job.attempts === 1`, attempt 2 has `2`, etc.).
       - On transient failure, the worker checks `job.attempts < job.maxAttempts` and computes `Math.min(30, 2 ** job.attempts)` using that already-incremented integer (`1 -> 2s`, `2 -> 4s`, `3 -> 8s`, `4 -> 16s`, `5+ -> 30s`), which is strictly within `[1, 60]` and 100% consistent with ADR-05 §8 and existing Ticket 06/07 retry code.
  3. **Fenced PostgreSQL Outbox Requeue & Checkpoint #1 Resumption:**
     - Reuse the existing `job_outbox.next_attempt_at` + `publishPendingOutboxBatch` mechanism (`ai-worker-service.ts:106-195, 1408-1478`) — **no** parallel retry queue, in-memory timer, or BullMQ delay replacement.
     - Inside the fenced recovery transaction (`background_jobs FOR UPDATE` verifying `status = 'running' AND lease_token = leaseToken` → `ai_runs FOR UPDATE` verifying `status = 'running' AND retry_epoch = retryEpoch`):
       - Set `background_jobs.status = 'queued'`, `dispatch_seq = job.dispatchSeq + 1`, clear lease columns, record `last_error = errorCode`.
       - Set `ai_runs.status = 'queued'`.
       - Insert `job_outbox` row (`status = 'pending'`, `next_attempt_at = now() + make_interval(secs => delaySeconds)`, `bullmq_job_id = "{runId}:e{retryEpoch}:a{nextDispatchSeq}"`).
       - Insert deduped `ai_run_events` (`event = 'attempt_failed_retrying'`, including `errorCode`, `attempts`, `maxAttempts`, `delaySeconds`).
     - On next claim in the same `retry_epoch`, load committed checkpoints for `(run_id, retry_epoch)`:
       - If Checkpoint #1 (`context_snapshot_assembled`) exists and neither `schema_repair_claimed` nor `model_output_validated` exists: **skip Stage 1 retrieval/embeddings** and resume directly at Stage 2 `mode = "generate"` using Checkpoint #1's frozen context (re-verifying live Kill Switch and authorization before invoking Python).
       - If Checkpoint #3 (`model_output_validated`) exists: **skip Stage 1 & Stage 2 LLM invocation** and resume at Stage 3/4/5 (re-verifying live authorization).
  4. **Irreversible Post-`schema_repair_claimed` Terminal Boundary (ADR-05 §4.2–§4.3):**
     - **Before `schema_repair_claimed` commits:** Qualifying transient `AiEngineRequestError` and `mode = "generate"` `ResultFrameV11(status="failed")` failures may requeue via `job_outbox.next_attempt_at` up to `job.maxAttempts`.
     - **Pre-repair-claim check & atomic claim transition (H1-A / ADR-05 §4.2 `L863–L875`):** When `mode = "generate"` returns `ResultFrameV11(status="failed", error_code="SCHEMA_VALIDATION_REPAIRABLE")` (and no `schema_repair_claimed` exists yet for this `retry_epoch`), Node **first** performs the pre-repair-claim effective AI availability check:
       - If **OFF:** defer through the permitted fenced lease-release path (`running -> queued`) **without** committing `schema_repair_claimed`, preserving Checkpoint #1 and the unused repair allowance (retaining already-incremented `background_jobs.attempts`, never decremented/reset).
       - Only if **ON:** execute the fenced PostgreSQL transaction (`background_jobs FOR UPDATE` verifying `lease_token`) inserting `INSERT INTO ai_run_checkpoints (..., checkpoint_key = 'schema_repair_claimed', checkpoint_order = 2, ...) ON CONFLICT (run_id, retry_epoch, checkpoint_key) DO NOTHING RETURNING id`:
         - `0` rows returned → already claimed in this epoch → immediately finalize as `failed` (`SCHEMA_VALIDATION_FAILED`).
         - `1` row returned → claim durably committed → run the H1-T3 **sequential** final check (never `Promise.all`; static Node `AI_ENABLED = false` short-circuits to OFF without a Health call; otherwise (1) complete the Python Health check, then (2) perform a fresh, uncached PostgreSQL read of `ai_runtime_settings.ai_enabled`, then decide immediately with no intervening awaited worker operation). **OFF at this decision point:** no repair HTTP request, no requeue, no new `job_outbox` row, terminal `failed` (`SCHEMA_VALIDATION_FAILED`, `run_failed` payload carries `disableReasons`). **ON:** invoke `executePlanWorkflow(mode = "repair")`. This is a best-effort decision-point guarantee only; a later ON → OFF transition may not stop an already-authorized request (see H1-T3 below).
     - **After `schema_repair_claimed` commits:** **ANY failure** during `mode = "repair"` — whether schema failure (`SCHEMA_VALIDATION_FAILED`), provider rate limit (`AI_PROVIDER_RATE_LIMITED` with any `Retry-After`), timeout (`AI_PROVIDER_TIMEOUT` / `AI_RUN_TIMEOUT`), unreachable engine (`AI_ENGINE_UNREACHABLE`), or incomplete stream — **terminates immediately as `ai_runs.status = 'failed'` and `background_jobs.status = 'failed'` with ZERO automatic retries and ZERO `job_outbox` requeue**.
     - **Uncertain crash / timeout recovery (authoritative persisted-state check):** On any worker restart/reclaim within the same `retry_epoch`, never infer repair state from memory; query `ai_run_checkpoints` for `(run_id, retry_epoch)`:
       - `schema_repair_claimed` **absent** → claim did not commit → safe to resume `mode = "generate"` from Checkpoint #1.
       - `schema_repair_claimed` **present** AND `model_output_validated` **present** → repair succeeded and Checkpoint #3 committed → safe to resume at Stage 3/4/5 without re-calling Python.
       - `schema_repair_claimed` **present** AND `model_output_validated` **absent** → repair slot was permanently consumed before a valid output committed → terminate immediately as `failed` (`SCHEMA_VALIDATION_FAILED`) per ADR-05 §4.3 (no Kill Switch deferral/requeue exists in this interval; OFF or engine-side `AI_DISABLED` here is terminal per H1-T3).
  5. **Complete Failure-Classification Matrix (`pedagogical_plan_generation`):**

| Stage / Source | Condition / `error_code` | Before `schema_repair_claimed` | After `schema_repair_claimed` (no CP #3) | Delay / Persistence |
| --- | --- | --- | --- | --- |
| Kill Switch (before worker job claim) | Effective AI OFF | Job stays `queued`; `background_jobs.attempts` unchanged (the **only** zero-attempt window) | N/A (no worker job claim has occurred) | Pending outbox ensured; sweep on re-enable |
| Kill Switch (after worker job claim) | Node-side effective OFF, or Python engine-side `AI_DISABLED` in `mode = 'generate'`, **before** `schema_repair_claimed`; or OFF **after** Checkpoint #3 | Defer `running -> queued`; CP #1 preserved; repair allowance unconsumed; `attempts` already incremented, never decremented/reset, next claim increments again | After repair claim and before CP #3: **no deferral** — Node-side OFF at the final decision point and Python `AI_DISABLED` in `mode = 'repair'` are **Terminal `failed`** (`SCHEMA_VALIDATION_FAILED`, `disableReasons`; engine-side case `["env_engine_disabled"]`), no requeue, no new outbox row. After CP #3: defer `running -> queued`, CP #3 preserved, resume Stage 3/4/5 without LLM call | New pending outbox row only if no pending row blocks insertion (`job_outbox_one_pending_per_job_uidx` + `ON CONFLICT DO NOTHING`); sweep on re-enable |
| Stage 1 / 2 Transport (`AiEngineRequestError`) | HTTP `429` (`AI_PROVIDER_RATE_LIMITED`) | **Auto-retry** (`job.attempts < maxAttempts`) | **Terminal `failed`** (0 auto-retry) | `clamp(raw, 1, 60)` if numeric `>= 0`; else `min(30, 2 ** attempts)` |
| Stage 1 / 2 Transport (`AiEngineRequestError`) | `AI_ENGINE_UNREACHABLE`, `AI_RUN_TIMEOUT`, `AI_PROVIDER_TIMEOUT`, `AI_PROVIDER_UNAVAILABLE`, `AI_ENGINE_INCOMPLETE_STREAM`, HTTP 5xx | **Auto-retry** (`job.attempts < maxAttempts`) | **Terminal `failed`** (0 auto-retry) | `min(30, 2 ** attempts)` |
| Stage 2 NDJSON v1.1 (`ResultFrameV11`) | `SCHEMA_VALIDATION_REPAIRABLE` (`mode='generate'`) | Claim `schema_repair_claimed` → 1× `mode='repair'` | N/A (already claimed → **Terminal `failed`** `SCHEMA_VALIDATION_FAILED`) | Durable CP #2 |
| Stage 2 NDJSON v1.1 (`ResultFrameV11`) | `AI_PROVIDER_RATE_LIMITED` (`mode='generate'`) | **Auto-retry** (`job.attempts < maxAttempts`) | **Terminal `failed`** (0 auto-retry) | `clamp(data.retry_after_seconds, 1, 60)` if int `>= 0`; else `min(30, 2 ** attempts)` |
| Stage 2 NDJSON v1.1 (`ResultFrameV11`) | `AI_PROVIDER_TIMEOUT`, `AI_PROVIDER_UNAVAILABLE` (`mode='generate'`) | **Auto-retry** (`job.attempts < maxAttempts`) | **Terminal `failed`** (0 auto-retry) | `min(30, 2 ** attempts)` |
| Stage 2 NDJSON v1.1 (`ResultFrameV11`) | `SCHEMA_VALIDATION_FAILED`, `AI_PROVIDER_AUTH_FAILED`, `AI_PROVIDER_MISCONFIGURED`, `UNSUPPORTED_CAPABILITY`, `MOCK_SCENARIO_FORBIDDEN` | **Terminal `failed`** (0 auto-retry) | **Terminal `failed`** (0 auto-retry) | No plan/sources/outputs persisted |
| Stage 1 Domain Preflight | `CURRICULUM_NOT_APPROVED`, `SOURCE_INDEX_NOT_READY`, `EMBEDDING_MODEL_MISMATCH`, `SOURCE_NOT_FOUND` | **Terminal `failed`** (0 auto-retry) | N/A | No plan/sources/outputs persisted (`EMBEDDING_MODEL_MISMATCH` marks manifest `reembed_required`) |
| Stage 3 Citation Verifier | `CITATION_VERIFICATION_FAILED` | **Terminal `failed`** (0 auto-retry, no Python repair) | **Terminal `failed`** (0 auto-retry) | Record `rejected_citations_json` + `citation_rejected` + `run_failed`; 0 plan/sources/outputs |
| Stage 4 Validation | Tier 1 non-fixable integrity (`PLAN_INTEGRITY_FAILED`) | **Terminal `failed`** (0 auto-retry) | **Terminal `failed`** (0 auto-retry) | 0 plan/sources/outputs persisted |
| Stage 4 Validation | Fixable Tier 2/3 issues or warnings only | Persist `draft` + `ai_runs.status = 'needs_review'` | Persist `draft` + `ai_runs.status = 'needs_review'` | Atomic Stage 5 TX 1 |
| Stage 5 (`lock_and_verify_plan_stage5_context`) | `IP502` / `LeaseLostError` (Category A) | Return `{ outcome: "lease_lost" }` (NO TX 2) | Return `{ outcome: "lease_lost" }` (NO TX 2) | TX 1 rolled back; zero writes |
| Stage 5 (`lock_and_verify_plan_stage5_context`) | `IP501`/`IP503`/`IP504`/`IP507` (`PLAN_INTEGRITY_FAILED`), `IP505` (`CURRICULUM_NOT_APPROVED`), `IP506` (`STALE_AUTHORIZATION_CONTEXT`) (Category B) | TX 1 rollback → fenced TX 2 **Terminal `failed`** (0 auto-retry) | TX 1 rollback → fenced TX 2 **Terminal `failed`** (0 auto-retry) | TX 2 re-verifies `lease_token` & `clock_timestamp()` before failing |
| Worker Lease Reaper | `WORKER_LEASE_EXPIRED` | Existing Ticket 06 reaper redelivery if `attempts < maxAttempts`; `WORKER_LEASE_EXPIRED` at `maxAttempts` | Ticket 06 lease-reaper redelivery remains permitted after crash/lease loss while `attempts < maxAttempts` (this is lease-reaper redelivery, **not** a second repair request); redelivered worker inspects durable checkpoints, finds `schema_repair_claimed` without CP #3, and terminates under ADR-05 §4.3 (`SCHEMA_VALIDATION_FAILED`) without issuing another repair request; at `maxAttempts`, preserve `WORKER_LEASE_EXPIRED` | Preserves Ticket 06 reaper & one-repair-per-epoch |

---

### D3 — Stage 1 Role-Partitioned Retrieval, Enrichment Scoping & Bucket Budgets

- **Approved Choice:** **Option A — Four Independent Role-Tailored Retrieval Passes, One Batched `embedTexts()` Call, Dedicated `queryFormateurEnrichmentCandidates(amendmentIds)`, Bounded `6 / 5 / 4 / 4` Budgets & Zero Synthetic Chunks.**
- **Rejected Alternatives:**
  - *Option B (Single shared generic query + flags on `queryFormateurRetrievalCandidates`):* Rejected due to lower documentary-role precision and risk of entangling Ticket 07's subject-wide retrieval contract.
  - *Option C (4 separate `POST /embeddings` round-trips + uniform `topK = 8`):* Rejected due to unnecessary embedding latency/rate-limit pressure and excessive 32-chunk prompt bloat.
- **Exact Technical Behavior:**
  1. **Four Independent Role-Tailored Buckets & Strict `topK` Budgets:**

| Retrieval Bucket | Authoritative Scope | Max `topK` | Activation Condition |
| --- | --- | ---: | --- |
| `pdm` | Official `curriculum_version_sources` (`document_category = 'pdm'`) | **6** | `pdm` document exists in `curriculum_version_sources` (else `document_not_provided`) |
| `guide_pedagogique` | Official `curriculum_version_sources` (`document_category = 'guide_pedagogique'`) | **5** | `guide_pedagogique` document exists in `curriculum_version_sources` (else `document_not_provided`) |
| `guide_evaluation` | Official `curriculum_version_sources` (`document_category = 'guide_evaluation'`) | **4** | `guide_evaluation` document exists in `curriculum_version_sources` (else `document_not_provided`) |
| `instructor_defined` | Authorized, approved, non-superseded, version-compatible, affected-session-scoped `instructor_amendments` | **4** | `planInputs.includeEnrichment === true` AND `scopedAmendmentIds.length > 0` (else `excluded_by_request` or `no_scoped_enrichment`) |
| **Combined Ceiling** | All 4 buckets active and full | **19** | Upper bound only — never a target; unused capacity never transfers across buckets |

  2. **Role-Tailored Query Construction & Single Batched `embedTexts()` Call:**
     - Construct one French role-tailored query string per **active** bucket only, derived from structured approved curriculum context (module/sequence/séance titles & codes, approved objectives/competencies/criteria, template title/delivery type — never relying on untrusted free text as authorization):
       - `pdm`: official requirements, competencies, learning objectives, and durations for the séance/sequence/module.
       - `guide_pedagogique`: pedagogical methods, séance structure, learning activities, and teaching approaches.
       - `guide_evaluation`: assessment methods, evaluation criteria, and formative evaluation design.
       - `instructor_defined` (only when `includeEnrichment === true` and `scopedAmendmentIds.length > 0`): Formateur enrichment/adaptations for the target séance/sequence/module.
     - Batch all active query texts into **one** `aiEngineClient.embedTexts(activeQueries, { signal })` invocation (preserving Slice 3's single-batch contract and D1's HTTP 429 propagation).
     - Verify exact 5-tuple `EmbeddingIdentity` against `source_index_manifests` (fail closed with `EMBEDDING_MODEL_MISMATCH` and mark manifest `reembed_required` on drift).
     - Map each returned vector to its bucket and execute independent SQL retrieval + `rankRetrievalCandidates(..., { topK: bucketCap })`.
     - **When `includeEnrichment === false`:** Build no enrichment query, omit it from `embedTexts()`, execute zero enrichment SQL, record `retrieval_bucket_statuses.instructor_enrichment = 'excluded_by_request'`, record `enrichmentAuthorization = { scopedAmendmentIds: [], compatibilityBindings: [] }`, and create zero synthetic chunks.
  3. **Dedicated Repository Helper & Ticket 07 Backward Compatibility (`services/api/src/repositories/formateur-retrieval-repository.ts`):**
     - Keep `queryFormateurRetrievalCandidates(...)` **100% backward-compatible** for Ticket 07 (`formateur-retrieval-service.ts` and all existing Ticket 07 tests unchanged).
     - Add dedicated **`queryFormateurEnrichmentCandidates(db, input)`** accepting explicit `amendmentIds: readonly string[]` alongside `subjectId`, `curriculumVersionId`, `queryText`, `queryEmbedding`, `embeddingIdentity`, `candidateLimit`:
       - Fail closed immediately (returning `[]` without executing SQL) when `amendmentIds.length === 0`.
       - Queries **only** `sc.origin = 'instructor_defined' AND sc.source_kind = 'instructor_amendment' AND sc.is_active = true AND sc.amendment_id IN (...)` joined live with `curriculum_versions (status = 'approved')`, `instructor_amendments (lifecycle_status = 'approved' AND superseded_by_id IS NULL)`, and `(ia.pinned_curriculum_version_id = cv.id OR EXISTS active unrevoked amendment_version_compatibilities)`.
       - Never falls back to subject-wide enrichment and never consults `metadata_json` or user free text for authorization.
  4. **Stage 1 Authorization Data Flow & Checkpoint #1 (`context_snapshot_assembled`):**
     - **Step A (Live authorization & baseline load):** Verify Formateur ownership (`subjects.created_by`), `curriculum_versions.status = 'approved'`, `source_index_manifests` readiness (`status = 'indexed' AND active_generation > 0`), and load structured approved curriculum baseline (`modules`, `sequences`, `seances`, `proposal_json`, `competencies`, `evaluation_criteria`, `curriculum_version_sources`, `curriculum_source_links`).
     - **Step B (Affected-session amendment authorization resolution — when `includeEnrichment === true`):**
       - Query live PostgreSQL `instructor_amendments` for `subject_id` where `lifecycle_status = 'approved' AND superseded_by_id IS NULL` and either `pinned_curriculum_version_id = curriculumVersionId` OR an active unrevoked `amendment_version_compatibilities` row (`revoked_at IS NULL`) exists for `(amendment_id, curriculumVersionId, subjectId)`.
       - Filter strictly in Node using authoritative `instructor_amendments.affected_sessions` against the template's canonical scope keys (`session_template.id`, optional `canonical_seance_key`, `canonical_sequence_key`, parent `canonical_module_key` via existing `canonicalAffectedSessionKey` / `matchesUnlockedSessionKeys` rules).
       - Derive `scopedAmendmentIds` (sorted deduplicated UUIDs) and `compatibilityBindings: Array<{ amendmentId, compatibilityId }>` (exact active `amendment_version_compatibilities.id` for every non-pinned scoped amendment).
       - If any scoped amendment has zero active chunks in `source_chunks` for `active_generation`, emit `RunWarning(code = 'ENRICHMENT_NOT_INDEXED_YET', requiresInstructorReview = true)` — **zero synthetic chunks**.
     - **Step C (Deterministic PDM baseline sufficiency — ADR-03 §3.2):** Evaluate `evaluatePdmBaselineSufficiency(...)` (already built in Slice 2 `pedagogical-plan-validation.ts`). Fail closed with `SOURCE_NOT_FOUND` (zero plan created) if `pdm` retrieval is empty AND `PDM_STRUCTURED_BASELINE_AVAILABLE === false`.
     - **Step D (Persist Checkpoint #1 `context_snapshot_assembled`, `checkpoint_order = 1`):**
       - Persists immutable snapshot (under fenced `lease_token` check): `subjectId`, `curriculumVersionId`, `sessionTemplateId`, `includeEnrichment`, `enrichmentAuthorization: { scopedAmendmentIds, compatibilityBindings }`, `templateContext`, `planningBaseline`, `retrievalBucketStatuses`, `manifestId`, `manifestGeneration`, `embeddingIdentity`, `warnings`, and full `retrievedChunks[]` (full text, `chunkId`, `origin`, `sourceKind`, `visibility`, `documentVersionId`, `documentCategory`, `amendmentId`, `amendmentKind`, `pinnedCurriculumVersionId`, `enrichmentCompatibilityConfirmed`, `pageNumber`, `section`, `location`, `contentSha256`, ranking scores).
       - Explicitly separates: (i) **recording** the snapshot at Stage 1, (ii) **validating** live authorization at enqueue/claim/Stage 5, and (iii) **verifying** chunk conformance at Stage 3 (`verifyPedagogicalPlanCitations`) and Stage 5 DB triggers.
  5. **D3 → Migration 0013 Stage 5 Verification Matrix (Empirically Verified Against `0013_pedagogical_plan_and_role_isolation.sql`):**

| D3 Requirement | Authoritative Enforcement / Verification Point | Status & Honest Boundary |
| --- | --- | --- |
| Run-to-CP #1 domain bindings (`subjectId`, `curriculumVersionId`, `sessionTemplateId`) | `0013:520-525` (`lock_and_verify_plan_stage5_context`, `IP507`) | **SQL-enforced in Stage 5** |
| `includeEnrichment = false` blocks any cited amendment | `0013:541-545` (`IP504`) | **SQL-enforced in Stage 5** |
| Every cited & retrieved enrichment chunk's `amendmentId ∈ scopedAmendmentIds` | `0013:546-575` (`IP504`) & `0013:1261-1281` (`plan_run_source_snapshot_membership`, `IP504`) | **SQL-enforced in Stage 5** |
| Every scoped/retrieved amendment is still live `approved`, same-subject, `superseded_by_id IS NULL` | `0013:621-638` (`instructor_amendments FOR SHARE ORDER BY id ASC`, `IP506`) | **SQL-enforced in Stage 5** |
| Every `compatibilityBindings[].compatibilityId` is live, same-subject, same-version, `revoked_at IS NULL`, and covers every non-pinned amendment | `0013:641-686` (`amendment_version_compatibilities FOR SHARE ORDER BY id ASC`, `IP506`) | **SQL-enforced in Stage 5** |
| Chunk provenance (`chunkId`, `origin`, `contentSha256`, `location`, `documentCategory`, `documentVersionId`/`amendmentId`) matches CP #1 | `0013:1246-1282` (`BEFORE INSERT ON ai_run_sources`, `IP504`) & `0013:1363-1446` (`DEFERRABLE INITIALLY DEFERRED` on `ai_run_outputs`, `IP504`) | **SQL-enforced in Stage 5** |
| `instructor_amendments.affected_sessions` JSONB matches target template/séance/sequence/module | **Stage 1 Node application scoping + Stage 1/E2E integration tests** | **Honest SQL gap (Risk R1):** Migration `0013` does *not* re-parse `affected_sessions` JSONB in SQL; Stage 5 trusts Stage 1's `enrichmentAuthorization.scopedAmendmentIds` for session-scope matching and re-verifies all live relational authorization & snapshot containment in SQL. |

---

### D4 — Auth-Before-JSON Middleware Refactor Scope in `services/api/src/app.ts`

- **Approved Choice:** **Option A — Strict Route-Scoped JSON Parsing After Authentication and Authorization.**
- **Rejected Alternatives:**
  - *Option B (Router-wide `express.json()` on `/api/curriculum` relying on Content-Type matching):* Rejected because a forged `Content-Type: application/json` sent to a binary upload/replace route would be consumed by `express.json()` before `express.raw({ type: () => true })` runs.
  - *Option C (Keep global `express.json()` on existing Ticket 03–07 routers, auth-before-JSON only on `/api/session-templates`):* Rejected because it leaves Ticket 03–07 protected routes parsing untrusted JSON before `requireAuth`/`requireRole`.
- **Exact Technical Behavior:**
  1. **Global Middleware (`services/api/src/app.ts`):**
     - Remove global `app.use(express.json({ limit: "100kb" }))` (currently `app.ts:41`).
     - Move `app.use(requestContext(deps.logger))` immediately after `helmet()` and `cookieParser()` — strictly **before** all body parsers and routers so every `400`/`401`/`403`/`413` error envelope carries a valid `request_id`.
     - Preserve `100kb` JSON limit everywhere JSON parsing is mounted; introduce no global body parser.
  2. **Note on Actual Repository File Paths:**
     - All Express routers live under `services/api/src/routes/`: `auth-routes.ts`, `subject-routes.ts`, `curriculum-routes.ts`, `ai-routes.ts`, `health-routes.ts`, and new `session-template-routes.ts` (matching ADR-10 Decision 1 §1.2).
  3. **Route-by-Route Middleware Ordering Matrix:**

| Router / Route | Exact Middleware Execution Order | Body Parser | Isolation Guarantee |
| --- | --- | --- | --- |
| `GET /api/health`, `GET /api/ready` (`routes/health-routes.ts`) | `helmet` → `cookieParser` → `requestContext` → handler | None | Public, zero body parsing |
| `POST /api/auth/login` (`routes/auth-routes.ts`) | `helmet` → `cookieParser` → `requestContext` → `express.json({ limit: "100kb" })` → `validate(body)` → handler | Route-local JSON (`100kb`) | Login remains functional; zero effect on other routes |
| `GET /api/auth/me` (`routes/auth-routes.ts`) | `helmet` → `cookieParser` → `requestContext` → `requireAuth` → handler | None | No body parser |
| `POST /api/auth/logout` (`routes/auth-routes.ts`) | `helmet` → `cookieParser` → `requestContext` → handler | None | No body parser |
| `/api/subjects/*` (`routes/subject-routes.ts`, 5 routes: `GET /`, `POST /`, `GET /:subjectId`, `PATCH /:subjectId`, `DELETE /:subjectId`) | `helmet` → `cookieParser` → `requestContext` → `requireAuth` → `requireRole("formateur")` → `express.json({ limit: "100kb" })` → `validate(...)` → handler | Router-level JSON (`100kb`) **after** auth & role | Unauthenticated/non-Formateur rejected (`401`/`403`) before JSON parse |
| `/api/ai/*` (`routes/ai-routes.ts`, 10 routes: `GET/PATCH /status`, `POST/GET /runs`, `GET /runs/:runId`, `GET /runs/:runId/events`, `POST /runs/:runId/retry`, `GET /subjects/:subjectId/retrieval/status`, `POST /subjects/:subjectId/retrieval/reindex`, `POST /subjects/:subjectId/retrieval/query`) | `helmet` → `cookieParser` → `requestContext` → `requireAuth` → `requireRole("formateur")` → `express.json({ limit: "100kb" })` → `validate(...)` → handler | Router-level JSON (`100kb`) **after** auth & role | Zero binary routes on `/api/ai`; unauthenticated/non-Formateur rejected before JSON parse |
| `/api/session-templates/*` (`routes/session-template-routes.ts`, 16 Formateur routes) | `helmet` → `cookieParser` → `requestContext` → `requireAuth` → `requireRole("formateur")` → `express.json({ limit: "100kb" })` → `validate(...)` → handler | Router-level JSON (`100kb`) **after** auth & role | Unauthenticated/non-Formateur rejected before JSON parse |
| `/api/curriculum` **binary upload/replace routes** (`routes/curriculum-routes.ts`: `POST /subjects/:subjectId/sources`, `POST /sources/:sourceId/replace`) | `helmet` → `cookieParser` → `requestContext` → `requireAuth` → `requireRole("formateur")` → `validate(params)` → `assertSubjectAccess`/`assertSourceAccess` → **`express.raw({ type: () => true, limit: deps.env.MAX_UPLOAD_BYTES })`** → `validate(params, query)` → handler | Route-local **RAW** only (ZERO `express.json` on router or route) | Even forged `Content-Type: application/json` reaches `express.raw` intact and is validated as raw upload MIME |
| `/api/curriculum` **JSON mutation routes** (`routes/curriculum-routes.ts`: `PATCH /versions/:versionId/corrections`, `POST /issues/:issueId/resolve`, `POST /versions/:versionId/approve`, `POST /re-review-flags/:flagId/resolve`, `POST /subjects/:subjectId/amendments`, `PATCH /amendments/:amendmentId`, `POST /amendments/:amendmentId/versions`, `POST /amendments/:amendmentId/submit`, `POST /amendments/:amendmentId/approve`, `POST /amendments/:amendmentId/reject`, `POST /amendments/:amendmentId/compatibility`, `POST /amendments/:amendmentId/compatibility/:compatibilityId/revoke`, plus `POST /subjects/:subjectId/extract` if empty/optional JSON) | `helmet` → `cookieParser` → `requestContext` → `requireAuth` → `requireRole("formateur")` → **route-local `express.json({ limit: "100kb" })`** → `validate(...)` → handler | Route-local JSON (`100kb`) **after** auth & role | Isolated from raw upload/replace routes; auth/role always runs before JSON parse |
| `/api/curriculum` **GET routes** (existing 8 GET routes + new C1 `GET /versions/:versionId/hierarchy`) | `helmet` → `cookieParser` → `requestContext` → `requireAuth` → `requireRole("formateur")` → `validate(...)` → handler | None | Read-only, zero body parsing |

  4. **D4 Security Verification Matrix (Planned Tests in Slice 4B):**

| Requirement | Target Routes | Planned Verification |
| --- | --- | --- |
| `requestContext` runs before body parsers/routers | All routes (incl. malformed JSON `400`, `401`, `403`, `413`) | Assert non-empty `request_id` on malformed JSON to `/api/auth/login`, unauthenticated `401` with malformed JSON, and oversized `413` |
| Unauthenticated rejected before JSON parse | `/api/subjects`, `/api/ai`, `/api/curriculum` JSON routes, `/api/session-templates` | Send malformed JSON `{broken` without session cookie → assert `401 UNAUTHENTICATED` (not `400` JSON parse error) |
| Non-Formateur (`apprenant`) rejected before JSON parse | `/api/subjects`, `/api/ai`, `/api/curriculum` JSON routes, `/api/session-templates` | Send malformed JSON `{broken` with `apprenant` session cookie → assert `403 RESOURCE_NOT_ACCESSIBLE` (not `400`) |
| Authorized Formateur JSON parsing works | All JSON routes + `POST /api/auth/login` | Existing Ticket 03–07 suites + new Slice 4B tests pass with valid & malformed JSON (`400` after auth) |
| Binary upload/replace isolated from JSON parser | `POST /api/curriculum/subjects/:subjectId/sources`, `POST /api/curriculum/sources/:sourceId/replace` | Existing binary PDF/DOCX/XLSX upload/replace tests pass + forged `Content-Type: application/json` test reaches raw handler and fails MIME validation (`400`/`415`), never JSON syntax error |
| Existing Ticket 03–07 compatibility | All existing API test suites | Zero regression across all 250 existing PG17 API tests |

---

### D5 — Service Modularization & Two-Sub-Slice Sequencing (4A → Gate → 4B)

- **Approved Choice:** **Option A — Clean Service Modularization with Two Independently Verified Atomic Sub-Slices (`Slice 4A` → explicit human acceptance → `Slice 4B`).**
- **Rejected Alternatives:**
  - *Option B (Monolithic single pass):* Rejected because combining worker/client/retrieval/Stage-5 work with 16 REST routes + `app.ts` refactor + C1 + Ticket 05 marker degrades reviewability and fault isolation.
  - *Option C (Inline inside `ai-worker-service.ts` and `curriculum-service.ts`):* Rejected because `ai-worker-service.ts` is already 1,538 lines and inline growth blurs workflow ownership.

#### Target Module Ownership Boundaries

| Module Path | Owner & Responsibilities | Explicitly Excluded (Owned Elsewhere) |
| --- | --- | --- |
| `services/api/src/ports/ai-engine-client.ts` & `services/api/src/services/ai-engine-client-http.ts` | D1 HTTP 429 retryability, RFC 9110 header-first + JSON fallback `Retry-After` parsing, raw `retryAfterSeconds` on `AiEngineRequestError`, dedicated `executePlanWorkflow()` NDJSON v1.1 streaming | `[1, 60]` clamping, retry scheduling, DB access, worker checkpoints |
| `services/api/src/repositories/formateur-retrieval-repository.ts` | D3 additive `queryFormateurEnrichmentCandidates(amendmentIds)` (fail-closed on empty list, `instructor_defined` only) while keeping Ticket 07 `queryFormateurRetrievalCandidates(...)` backward-compatible | Learner retrieval (`learner-retrieval-repository.ts` untouched), synthetic chunks |
| `services/api/src/services/plan-worker-pipeline.ts` *(NEW)* | Dedicated 5-stage `pedagogical_plan_generation` pipeline extracted from `ai-worker-service.ts`: Stage 1 live auth + D3 4-pass retrieval + 1 batched `embedTexts()` + PDM sufficiency + CP #1 (`context_snapshot_assembled`); Stage 2 `executePlanWorkflow` + durable `schema_repair_claimed` (CP #2) + `model_output_validated` (CP #3); Stage 3 `verifyPedagogicalPlanCitations`; Stage 4 canonical mapping + deterministic validation; Stage 5 two-TX fencing via `ipa_internal.lock_and_verify_plan_stage5_context` (`IP501`–`IP507`); D2 transient allowlist + `[1, 60]` clamp + `job_outbox.next_attempt_at` requeue + irreversible post-CP #2 terminal boundary | BullMQ consumer bootstrap (`worker.ts`), outbox publisher (`publishPendingOutboxBatch`), lease reaper (`reapExpiredLeases`), atomic job claim/heartbeat wrapper, Ticket 06 `source_grounding_check`, Ticket 07 `source_index_rebuild` (all stay in `ai-worker-service.ts`) |
| `services/api/src/services/ai-worker-service.ts` *(EXTENDED)* | Retains job claim, heartbeat lease renewal, `publishPendingOutboxBatch`, `reapExpiredLeases`, Kill Switch deferral helper (`releaseLeaseForAiDisabled`), Ticket 06/07 workflows, and delegates `workflow === "pedagogical_plan_generation"` cleanly to `executePedagogicalPlanJob(...)` in `plan-worker-pipeline.ts` (passing leased job context, `abortController`, `leaseToken`, `hooks`, and shared fenced outbox requeue helper) | Plan-specific Stage 1–5 orchestration logic |
| `services/api/src/services/curriculum-hierarchy-service.ts` *(NEW)* | C1 `GET /api/curriculum/versions/:versionId/hierarchy` (persisted PostgreSQL `modules → sequences → seances` UUIDs; `approved` and read-only `superseded` eligible, `draft`/other rejected `409 CURRICULUM_NOT_APPROVED`) + shared server-side canonical official baseline projection (`buildTemplatePlanningBaseline`) reused by `GET /api/session-templates/:sessionId` and Stage 1 Checkpoint #1 so `baseline:objective:*` keys are single-sourced | Ticket 04/05 `GET /api/curriculum/versions/:versionId` extraction DTO (untouched), enrichment/amendments (excluded from `planningBaseline`) |
| `services/api/src/ports/downstream-rereview-marker.ts` & `services/api/src/services/curriculum-service.ts` *(EXTENDED)* | Ticket 05 `sessionTemplateReReviewMarker` registered in `createDefaultReReviewMarkers()` (emits `targetType = 'session_template'`, `targetId = null`, `sessionTemplateId = template.id`, `targetKey = 'session_template:' + template.id`, `scopePolicy = 'future_sessions_only'`); extends `ReReviewFlagDraft` discriminated union, `approveCurriculumVersion` insert mapping, `listReReviewFlags` projection, and `resolveReReviewFlag` dispatching `session_template` → `'template_re_review_acknowledged'` (keeping `amendment` and `module`/`sequence`/`seance` rules untouched) | Altering `re_review_flags_amendment_same_subject_fk` or Ticket 05 immutability triggers |
| `services/api/src/services/session-template-service.ts` *(NEW)* | Business logic & locked ADR-05 §5 / ADR-07 §4.11 transactions for all 16 `/api/session-templates` operations: template CRUD (immutable pinning, ASCII `code` uniqueness), manual version creation/edit/clone, `submit-review`, GUC-fenced `revalidate` (`ipa.plan_version_op = 'revalidate'`), `approve` (Tier 3 acknowledgement + old-first/new-second superseding + committed `plan_approval_rejected` on `{ ok: false }`), `reject`, `archive`, async `202` `generate-plan` (outbox enqueue, single-active-run exclusivity, `parentVersionId` Node-only lineage, non-prod `mockScenario` guard), version detail (Layer A `aiRunProvenance` fail-closed + Layer B `validationReport`), and version audit history | Direct Express req/res handling, worker execution |
| `services/api/src/services/ai-runs-service.ts` *(EXTENDED)* | Additive `sessionTemplateId` filtering/projection on `listAiRuns` & `getAiRunDetail`; ADR-07 §4.11 lock-prefix extension on `retryAiRun` for `pedagogical_plan_generation` (`ai_runs FOR UPDATE` → `subjects FOR SHARE` → `curriculum_versions FOR SHARE` → `session_templates FOR UPDATE`, verifying approved curriculum, index readiness, single-active-run exclusivity, and preserving `input_refs_json.parentVersionId`) | Changing Ticket 06 `POST /api/ai/runs` (`source_grounding_check`) |
| `services/api/src/services/subject-access.ts` *(EXTENDED)* | Centralized Formateur ownership & parent-child tuple assertions (`assertSequenceAccess`, `assertSessionTemplateAccess`, `assertSessionTemplateVersionAccess`) returning uniform `403 RESOURCE_NOT_ACCESSIBLE` | Any non-DB authorization claim |
| `services/api/src/routes/session-template-routes.ts` *(NEW)* | Thin Express router mounted at `/api/session-templates` (`requireAuth` → `requireRole("formateur")` → `express.json({ limit: "100kb" })` → Zod `validate(...)` → `session-template-service.ts`) exposing all 16 Formateur routes | Business rules or direct DB transactions |
| `services/api/src/app.ts` & existing routers (`auth`, `subject`, `curriculum`, `ai`) | D4 middleware ordering refactor (`requestContext` before parsers/routers; router/route-scoped JSON after auth/role; `express.raw` preserved on upload/replace) + mount `/api/session-templates` + add C1 `GET /versions/:versionId/hierarchy` on `/api/curriculum` | Global `express.json()` |

---

### H1-A — Kill Switch Check Before Committing `schema_repair_claimed` *(Refines D2)*

- **Approved Choice:** **Option A — Evaluate Kill Switch BEFORE Committing `schema_repair_claimed`.**
- **Status:** Human-approved (2026-12-08); refines D2's repair-boundary planning without altering D1–D6.
- **Exact Approved Operational Sequence:**
  1. The worker reaches the schema-repair decision after generation validation (`mode = "generate"` returns `ResultFrameV11(status="failed", error_code="SCHEMA_VALIDATION_REPAIRABLE")`).
  2. **Before** persisting `schema_repair_claimed`, the worker evaluates the Kill Switch (`isAiEffectivelyEnabled(deps)`).
  3. **If the Kill Switch is OFF:**
     - Defer the job safely from Checkpoint #1 (`releaseLeaseForAiDisabled`: `running -> queued` + pending `job_outbox` row).
     - Do **not** persist or commit `schema_repair_claimed`.
     - Do **not** send a repair HTTP request.
     - Preserve the existing retry/outbox and Checkpoint #1 semantics so a later eligible execution resumes cleanly from Checkpoint #1.
  4. **If the Kill Switch is ON:**
     - Persist and commit `schema_repair_claimed` (`checkpoint_order = 2`, `ON CONFLICT (run_id, retry_epoch, checkpoint_key) DO NOTHING RETURNING id`) as the irreversible repair-claim boundary.
     - Continue with the approved repair workflow (`executePlanWorkflow(mode = "repair")`) only after the H1-T3 sequential final check (below) observes ON.
  5. **After `schema_repair_claimed` commits and before Checkpoint #3 (`model_output_validated`) commits:**
     - **Worker-level deferral/requeue prohibited:** No ordinary Kill Switch deferral, no transient-error worker-level requeue, and no automatic repair HTTP request replay within the same `retry_epoch` are permitted. Effective AI OFF at the H1-T3 sequential final decision point and Python engine-side `AI_DISABLED` in `mode = "repair"` terminate the current `retry_epoch` as `failed` with `SCHEMA_VALIDATION_FAILED` and the applicable `disableReasons`; any other repair-path failure terminates the current `retry_epoch` as `failed` following ADR-05 §4.2's error-code rule (not silently remapped to `SCHEMA_VALIDATION_FAILED`).
     - **Crash or lease loss (Ticket 06 lease-reaper boundary):** Existing Ticket 06 lease-reaper redelivery remains permitted while `attempts < max_attempts` (this is lease-reaper redelivery, not a repair HTTP replay). The redelivered worker must inspect durable checkpoint state; finding `schema_repair_claimed` without Checkpoint #3, it must not treat the state as an ordinary Kill Switch deferral, must not issue another repair request, and must terminate the same `retry_epoch` under ADR-05 §4.3 (`SCHEMA_VALIDATION_FAILED`). If the lease reaper reaches `max_attempts`, the existing `WORKER_LEASE_EXPIRED` terminal outcome is preserved.
     - **Post-decision ON → OFF race:** Only effective OFF observed at the H1-T3 final decision point guarantees zero repair HTTP dispatch; an ON → OFF transition after the final ON decision falls within the accepted best-effort boundary (no strict cancellation guarantee).
  6. A subsequent repair attempt requires the explicitly authorized manual recovery procedure using `retry_epoch + 1`, subject to the existing ADR-05 constraints.
- **Rationale:** Checking the Kill Switch before committing the repair claim avoids consuming the one-repair-per-epoch opportunity when repair execution is disabled. Once the claim is committed, prohibiting worker-level requeue/repair replay while preserving Ticket 06 lease-reaper redelivery + §4.3 replay termination prevents duplicate repair invocation when the system cannot reliably establish whether the previous repair request was sent or completed.

#### H1-T3 — Best-Effort Decision-Point State-Check (Human-Approved Option A)

- **Sequential final check after `schema_repair_claimed` commits (never `Promise.all`; existing parallel `isAiEffectivelyEnabled` used by other workflows is unchanged; a separate sequential path is required):**
  1. Static Node `AI_ENABLED = false` → OFF immediately (`disableReasons: ["env_api_disabled"]`), no Health call.
  2. Otherwise complete the Python AI Engine Health check (`getHealth()` never throws; unreachable → `reachable: false`).
  3. Then perform a fresh, uncached PostgreSQL read of `ai_runtime_settings.ai_enabled`.
  4. Evaluate effective availability (`evaluateEffectiveAiAvailability`) and make the repair-dispatch decision immediately, with no other awaited worker operation in between.
- **OFF at the decision point:** do not invoke `executePlanWorkflow(mode = "repair")`, no repair HTTP request, no worker-level requeue, no new `job_outbox` row; terminal `failed` with final error code `SCHEMA_VALIDATION_FAILED`; the `run_failed` event payload includes `disableReasons` (existing values: `env_api_disabled`, `env_engine_disabled`, `engine_unreachable`, `runtime_disabled`). `background_jobs.last_error` / `ai_runs.error_code` stay `SCHEMA_VALIDATION_FAILED`. *Existing behavior:* `isAiEffectivelyEnabled` discards `disableReasons` and the current `run_failed` payload is `{errorCode, attempts, maxAttempts}`; the event payload contract is an open record, so no schema/migration change is needed. *Slice 4A requirement (not yet implemented):* return and record the reasons.
- **Python engine-side `AI_DISABLED` in `mode = "repair"` after `schema_repair_claimed` and before Checkpoint #3 (human-approved):** terminal `failed`, final error code `SCHEMA_VALIDATION_FAILED`, `disableReasons: ["env_engine_disabled"]`, no worker-level requeue, no new outbox row, no automatic repair retry in the same `retry_epoch`. It must not fall through to the generic `AI_DISABLED` deferral handler (`ai-worker-service.ts:1387-1398`). **Not generalized:** Python `AI_DISABLED` in `mode = "generate"` before `schema_repair_claimed` follows the ordinary deferral rule (H1-T1b).
- **Guarantee boundary:** best-effort decision-point guarantee, not a dispatch lock or strict cancellation guarantee. An ON → OFF transition after the final ON decision point may not prevent an already-authorized request from being dispatched or processed (PostgreSQL state and HTTP dispatch are separate operations). The one-repair-per-epoch rule remains strict.
- **Deferral windows, attempts (H2-A), and post-claim boundaries:** ordinary Kill Switch deferral is permitted only (a) before the worker job claim (attempts unchanged — the only zero-attempt state), (b) after job claim and before `schema_repair_claimed` commits, and (c) after Checkpoint #3 commits. In (b) and (c) the already-incremented `background_jobs.attempts` is retained, never decremented or reset, and the next worker job claim increments it again (Ticket 06). Between committed `schema_repair_claimed` and Checkpoint #3: no ordinary Kill Switch deferral, worker-level transient requeue, or repair HTTP replay is permitted; other repair-path failures follow ADR-05 §4.2's error-code rule; crash/lease loss retains Ticket 06 lease-reaper redelivery (`attempts < max_attempts` → redelivered worker terminates under §4.3 without another repair request; `max_attempts` → `WORKER_LEASE_EXPIRED`).
- **ADR-05 Reconciliation Record (COMPLETE in Working Tree — Audited Consistent):**
  - ADR-05 in `docs/adr/ticket-08-pedagogical-plan-adrs.md` was formally reconciled on 2026-12-09 across §4.2 (M2–M4, `L863–L877`), §7 (M5–M9, `L925–L933`), and §8 (state-qualified rules + F1/F2 reconciliation, `L943–L944`), while keeping §4.3 (`L878–L881`), §9 (`L951–L961`), ADR-03, and ADR-10 untouched.
  - The final read-only ADR-05 cross-section audit verified §§4.2, 4.3, 7, 8, and 9 as **`CONSISTENT WITH NON-BLOCKING OBSERVATIONS`**. ADR-05 reconciliation is no longer an open dependency; **separate explicit human authorization to begin Slice 4A implementation remains required (NOT GRANTED)**.

---

### H2-A — Preserve Ticket 06 `background_jobs.attempts` Semantics *(Refines D2)*

- **Approved Choice:** **Option A — Preserve Existing Ticket 06 `background_jobs.attempts` Semantics (Zero New Column, Zero Migration 0014).**
- **Status:** Human-approved (2026-12-08); refines D2's worker retry planning without altering D1–D6.
- **Exact Approved Contract:**
  - Preserve the existing `background_jobs.attempts` behavior (`services/api/src/services/ai-worker-service.ts:399-471, 662-684, 1427-1429`).
  - Do **not** introduce a separate `failure_attempts` column.
  - Do **not** create Migration `0014`.
  - Do **not** reset, decrement, or repurpose the existing attempt counter.
  - Preserve the verified pre-incremented `job.attempts` semantics used by the current worker implementation (`nextAttempt = job.attempts + 1` at atomic claim; backoff `Math.min(30, 2 ** job.attempts)` evaluated against that pre-incremented value when `job.attempts < job.maxAttempts`).
  - Preserve existing job claiming, outbox scheduling, checkpointing, `ai_run_events` deduplication (`e{retryEpoch}:a{attemptNumber}:...`), and `retry_epoch` behavior.
- **Explicit Distinction Between Pre-Claim vs Post-Claim Deferral:**
  - **A. Deferral before the worker claims the job (`ai-worker-service.ts:629-632`):**
    - No execution attempt is consumed (`background_jobs.attempts` remains unchanged, e.g., `0`).
    - The job remains `queued` and eligible for later processing under existing scheduling rules.
  - **B. Deferral after the worker has claimed the job (`ai-worker-service.ts:399-471, 711-722, 1131-1146`):**
    - The worker claim counts according to existing Ticket 06 attempt semantics.
    - A Kill Switch deferral transitions `running -> queued` via `releaseLeaseForAiDisabled` and does **not** convert the operation into a failed pedagogical plan.
    - Do **not** decrement or reset `attempts` to make the counter appear unchanged (preserving monotonic `attemptNumber` for event and checkpoint deduplication).
    - Retry delay calculations continue using the verified pre-incremented `job.attempts` semantics.
- **Rationale:** Minimizes schema and migration risk, preserves full Ticket 06 compatibility, and avoids introducing a second counter whose lifecycle could diverge from job claiming, retries, event deduplication, and outbox scheduling.

---

## 3. Sequenced Implementation Plan (Slice 4A → Gate → Slice 4B)

```mermaid
flowchart LR
  Gate0["Human Approval<br/>to Start Slice 4A"] --> S4A["Slice 4A<br/>D1 Client + D3 Retrieval +<br/>D2 Worker Pipeline & Stage 5"]
  S4A --> Verify4A["Independent 4A Verification<br/>Unit + PG17 Worker/Retry/Stage 5 +<br/>Ticket 03–07 Regressions + Build/Lint"]
  Verify4A --> Gate4A["Explicit Human<br/>Acceptance of 4A"]
  Gate4A --> S4B["Slice 4B<br/>D4 app.ts Refactor + C1 Hierarchy +<br/>Ticket 05 Marker + 16 Routes + retryAiRun"]
  S4B --> Verify4B["Independent 4B Verification<br/>Middleware/IDOR/E2E/Pino-Redaction +<br/>Ticket 03–07 Regressions + Build/Lint"]
  Verify4B --> Done4["Slice 4 Complete<br/>(Unblocks Slice 5 UI)"]
```

### Stable 4A ↔ 4B Integration Contracts (Zero Circular Dependencies)

1. **`@ipa/contracts` (`packages/contracts/src/ai-runs.ts`, `pedagogical-plan.ts`, `curriculum.ts`):** Already frozen in Slice 0 (NDJSON v1.1 frames, `PedagogicalPlanContent v1.0`, `PlanGenerationInputs v1.0`, `PedagogicalPlanValidationReport v1.0`, `AiRunProvenanceSummary`, C1 hierarchy/baseline DTOs, re-review flags).
2. **`ai_runs` Job Handoff Contract (`pedagogical_plan_generation`):**
   - `ai_runs.session_template_id`, `ai_runs.subject_id`, `ai_runs.curriculum_version_id` (3-part composite FK in Migration 0013).
   - `ai_runs.input_refs_json`: `{ planInputs: PlanGenerationInputs, parentVersionId: string | null, mockScenario: PlanMockScenario | null }` (Node-only lineage; `parentVersionId` content is never sent to Python).
   - `background_jobs.payload_json`: `{ runId, retryEpoch, workflow: "pedagogical_plan_generation" }`.
   - `ai_run_outputs` epoch keys (ADR-09 D2 / Migration 0013): `raw_plan_output`, `canonical_plan_baseline`, `citation_provenance_map`.
3. **Shared Official Baseline Builder (`buildTemplatePlanningBaseline`):** Pure/repository-backed server projection producing opaque `baseline:*` keys identically for both Stage 1 Checkpoint #1 (4A) and `GET /api/session-templates/:sessionId` (4B). (In 4A, define a clean standalone helper e.g. `services/api/src/services/planning-baseline-loader.ts` or `curriculum-hierarchy-service.ts` so 4B reuses it directly without circular imports.)
4. **PostgreSQL Role Boundaries (Migration 0013):**
   - Slice 4A worker code runs under `ipa_worker` (`SELECT`-only on the 5 Stage 5 domain tables; `EXECUTE` on `ipa_internal.lock_and_verify_plan_stage5_context`; `INSERT`/`UPDATE` per Migration 0013 matrix).
   - Slice 4B API code runs under `ipa_api` (`EXECUTE` on `ipa_internal.assert_curriculum_version_approved_for_share`; never holds `ipa_worker`-only privileges).

---

### Slice 4A — AI Engine Client (D1), Stage 1 Retrieval (D3) & Worker Pipeline (D2)

#### Implementation Order inside 4A

1. **4A.1 — D1 Node AI Engine Client (`ports/ai-engine-client.ts`, `services/ai-engine-client-http.ts`):**
   - Implement strict RFC 9110 `parseRetryAfterHeader(headerValue, nowMs?)` helper (matching Slice 3 Python semantics: OWS-only trim, `^[0-9]+$` preserving `0`, strict IMF-fixdate / RFC 850 + one-sided `> 50`y pullback + UTC weekday validation / asctime) and strict non-negative integer JSON fallback `detail.retry_after_seconds`.
   - Add `readonly retryAfterSeconds: number | null` to `AiEngineRequestError` (raw, unclamped).
   - Classify HTTP `429` as `retryable: true` across `embedTexts`, `executeWorkflow`, and new `executePlanWorkflow`.
   - Add `executePlanWorkflow(input, options)` targeting `POST /workflows/plan`, validating NDJSON v1.1 frames with `ndjsonStreamFrameV11Schema`, keeping pre-stream HTTP errors distinct from yielded post-start NDJSON failure frames, and raising retryable `AI_ENGINE_INCOMPLETE_STREAM` on truncated streams without a terminal result frame.
2. **4A.2 — D3 Stage 1 Retrieval & Baseline Assembly (`repositories/formateur-retrieval-repository.ts`, baseline loader):**
   - Add `queryFormateurEnrichmentCandidates(db, { subjectId, curriculumVersionId, amendmentIds, queryText, queryEmbedding, embeddingIdentity, candidateLimit })` (fail-closed `[]` when `amendmentIds` is empty; `instructor_defined` only; Ticket 07 `queryFormateurRetrievalCandidates` untouched).
   - Build Stage 1 role-partitioned retrieval orchestrator: resolve active buckets (`pdm`: 6, `guide_pedagogique`: 5, `guide_evaluation`: 4, `instructor_defined`: 4; max 19; zero synthetic chunks), resolve live affected-session-scoped amendments + `compatibilityBindings`, emit `ENRICHMENT_NOT_INDEXED_YET` for unindexed scoped amendments, batch active queries into 1 `embedTexts()` call, verify 5-tuple `EmbeddingIdentity` (fail-closed `EMBEDDING_MODEL_MISMATCH` marking manifest `reembed_required`), run `evaluatePdmBaselineSufficiency` (fail-closed `SOURCE_NOT_FOUND`), and commit Checkpoint #1 (`context_snapshot_assembled`) with `enrichmentAuthorization: { scopedAmendmentIds, compatibilityBindings }`.
3. **4A.3 — D2 Worker Pipeline, Durable Repair & Stage 5 Fencing (`services/plan-worker-pipeline.ts`, `services/ai-worker-service.ts`):**
   - Extract `executePedagogicalPlanJob` into `plan-worker-pipeline.ts`; wire workflow dispatch from `ai-worker-service.ts` without duplicating claim/heartbeat/outbox/reaper machinery.
   - Implement Checkpoint resume loader (`context_snapshot_assembled` / `schema_repair_claimed` / `model_output_validated`), durable two-phase `schema_repair_claimed` claim (`checkpoint_order = 2`, `ON CONFLICT DO NOTHING RETURNING id`), and Kill Switch / availability checks across boundaries: (a) **H1-A** pre-repair-claim check strictly **before** committing `schema_repair_claimed` so OFF defers cleanly from Checkpoint #1 without committing CP #2 (same for generate-mode Python `AI_DISABLED`); (b) **H1-T3** sequential final availability check after `schema_repair_claimed` commits (`AI_ENABLED=false` short-circuit → Python Health → fresh PostgreSQL `ai_runtime_settings.ai_enabled` read → immediate decision; never `Promise.all`; OFF → terminal `SCHEMA_VALIDATION_FAILED` + applicable `disableReasons`, zero repair HTTP request/requeue/new Outbox row; ON → best-effort repair dispatch without strict cancellation guarantee on post-decision ON → OFF); (c) repair-mode Python engine-side `AI_DISABLED` after claim → terminal `SCHEMA_VALIDATION_FAILED` with `disableReasons: ["env_engine_disabled"]` (bypassing generic deferral); (d) other repair-path failures → terminal per ADR-05 §4.2's error-code rule (no silent remapping, no worker-level requeue/repair replay); and (e) crash/lease loss retains Ticket 06 lease-reaper redelivery while `attempts < max_attempts`, with redelivered workers finding `schema_repair_claimed` without CP #3 terminating under ADR-05 §4.3 without another repair request (and `WORKER_LEASE_EXPIRED` preserved at `max_attempts`).
   - Implement D2 ADR-05 §8 transient allowlist + `[1, 60]` clamping (`0 -> 1s`, `null -> min(30, 2 ** job.attempts)`) over `job_outbox.next_attempt_at` for thrown errors and `mode = "generate"` `ResultFrameV11(status="failed")`, preserving Ticket 06's `background_jobs.attempts` semantics (**H2-A**: zero new column, zero decrement/reset on post-claim deferral), and enforce the irreversible post-`schema_repair_claimed` terminal failure rule.
   - Implement Stage 3 (`verifyPedagogicalPlanCitations`, fail-closed `CITATION_VERIFICATION_FAILED` with `rejected_citations_json` + `citation_rejected` + `run_failed`, zero repair / zero auto-retry / zero plan persistence) and Stage 4 (canonical mapping injecting authoritative `session_templates.planned_minutes`, `requires_evaluation_guide_review`, deterministic validation, Tier 1 `PLAN_INTEGRITY_FAILED` vs fixable Tier 2/3 `needs_review`).
   - Implement Stage 5 Two-TX fencing (C2 Conflict 1):
     - **TX 1 (zero nested savepoints):** `background_jobs (FOR UPDATE)` → `ai_runs (FOR UPDATE)` → `SELECT ipa_internal.lock_and_verify_plan_stage5_context($jobId, $runId, $retryEpoch, $leaseToken, $citedAmendmentIds)` → allocate `version_number` → insert `session_template_versions` (`draft`, idempotent on `(ai_run_id, ai_run_retry_epoch)`), `ai_run_sources`, 3 `ai_run_outputs` (`raw_plan_output`, `canonical_plan_baseline`, `citation_provenance_map`), update `ai_runs` (`succeeded`/`needs_review`) + `background_jobs` (`completed`), insert `ai_run_events` + `audit_events` (`plan_version_created`, `ai_run_lifecycle`).
     - **Category A (`IP502` / `LeaseLostError`):** TX 1 rolls back; return `{ outcome: "lease_lost" }` without opening TX 2.
     - **Category B (`IP501`/`IP503`–`IP507`):** TX 1 rolls back; open fenced **TX 2** locking only `background_jobs` → `ai_runs`, re-verifying `lease_token` and `lease_expires_at > clock_timestamp()`, and record terminal `failed` (`PLAN_INTEGRITY_FAILED` / `CURRICULUM_NOT_APPROVED` / `STALE_AUTHORIZATION_CONTEXT`).

#### Slice 4A Independent Acceptance Matrix

| Verification Category | Required Test Coverage | Command / Surface |
| --- | --- | --- |
| D1 Client & `Retry-After` unit tests | Header-first RFC 9110 (`0`, positive ints, IMF-fixdate, RFC 850 century pullback + weekday validation, asctime), rejected signed/fractional/garbage, JSON `detail.retry_after_seconds` fallback, `0` vs `null`, unclamped `AiEngineRequestError.retryAfterSeconds`, HTTP 429 retryable across `embedTexts` / `executeWorkflow` / `executePlanWorkflow`, pre-stream 429 vs post-start NDJSON v1.1 frames, incomplete stream | `npm run test:unit -w @ipa/api` |
| D2 Retry & Clamping tests | ADR-05 §8 allowlist on thrown errors & `mode='generate'` `ResultFrameV11`, `[1, 60]` clamp (`0->1`, `1->1`, `15->15`, `60->60`, `120->60`), `null->min(30, 2**attempts)` with pre-incremented `job.attempts`, fenced `job_outbox.next_attempt_at` requeue, CP #1 resume without re-embedding, irreversible post-`schema_repair_claimed` terminal failure on 429/timeout/schema/crash, non-retryable deterministic failures | `npm run test -w @ipa/api` (PG17) |
| D3 Stage 1 Retrieval & Enrichment tests | 4 independent buckets (`6/5/4/4`, max 19, unused capacity never transferred, zero synthetic chunks), 1 batched `embedTexts()` call for active buckets only, `includeEnrichment=false` omits enrichment query & records `excluded_by_request`, `queryFormateurEnrichmentCandidates([])` fails closed, affected-session filtering excludes unrelated amendments, `ENRICHMENT_NOT_INDEXED_YET` warning, `EMBEDDING_MODEL_MISMATCH`, `SOURCE_NOT_FOUND` vs structured-baseline fallback, CP #1 `enrichmentAuthorization` snapshot, Ticket 07 `queryFormateurRetrievalCandidates` non-regression | `npm run test -w @ipa/api` (PG17) |
| Stage 2/3/4/5 E2E Worker PG17 tests | All 9 Slice 3 `PLAN_MOCK_SCENARIOS` (`valid_cited`, `empty_citations`, `repairable_then_valid`, `repairable_then_invalid`, `role_mismatch`, `fabricated_chunk`, `enrichment_as_official`, `duration_mismatch`, `secret_leak`) executed deterministically offline via `MockProvider` with **zero external LLM network calls** (full C3 4-layer offline CI automation remains Slice 6 scope), Stage 5 `ipa_worker` role execution + `IP501`–`IP507` Category A/B two-TX fencing, Kill Switch deferral at CP #1 / before `schema_repair_claimed` (H1-A) / CP #3, duplicate replay idempotency | `npm run test -w @ipa/api` (PG17) |
| Build, Lint & Ticket 03–07 Regressions | Full workspace build, ESLint, all existing 250 PG17 API tests & 103 offline unit tests green | `npm run build`, `npm run lint`, `npm run test:unit -w @ipa/api`, `npm run test -w @ipa/api` |

##### Mandatory H1-A Acceptance Tests (Slice 4A Requirements — Not Yet Implemented/Verified)

| # | H1-A Mandatory Test Scenario | Required Assertion | Existing Evidence / Status |
| ---: | --- | --- | --- |
| H1-T1 | **Kill Switch OFF before repair claim** | When `mode = 'generate'` returns `SCHEMA_VALIDATION_REPAIRABLE` and Kill Switch is OFF, job defers from CP #1 (`running -> queued`), **no** `schema_repair_claimed` commit occurs, **no** repair HTTP request is sent, and a later eligible execution after re-enablement proceeds cleanly under the approved retry policy. | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T1b | **Python `AI_DISABLED` in `mode = 'generate'` before `schema_repair_claimed`** | Follows the ordinary pre-repair-claim deferral rule (distinct from H1-T3h): `running -> queued`, Checkpoint #1 preserved, no `schema_repair_claimed` committed, repair allowance unconsumed, `background_jobs.attempts` retained (never decremented/reset; next claim increments it), no `run_failed`. Outbox assertions follow the harness-aware note below. | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T2 | **Kill Switch ON before repair claim** | Repair claim (`schema_repair_claimed`, `checkpoint_order = 2`) is durably committed in `ai_run_checkpoints` strictly before `executePlanWorkflow(mode = 'repair')` executes and is observable in PostgreSQL. | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T3 | **Effective AI OFF observed at the final decision point after `schema_repair_claimed` commits** | Governed by H1-T3a–H1-T3j below (best-effort decision-point guarantee only; post-decision ON → OFF is a documented residual race and is not asserted as prevented). | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T3a | **Node-side OFF at final decision point** | Zero `executePlanWorkflow(mode = 'repair')` calls / zero repair HTTP requests; `schema_repair_claimed` committed and Checkpoint #3 (`model_output_validated`) absent; job and run `failed` with `SCHEMA_VALIDATION_FAILED`; `run_failed` payload `disableReasons` reflects the actual reason (`runtime_disabled` for the runtime Kill Switch); not returned to `queued`; no `execution_deferred_ai_disabled` event; snapshot-relative outbox assertions (see note below). | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T3b | **Sequential ordering** | Instrumented fakes show the Python Health check completes before the final PostgreSQL read; static `AI_ENABLED = false` short-circuits with no Health call. | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T3c | **Fresh read observes transition during Health** | A Kill Switch flip to OFF performed inside the Health fake is observed by the subsequent uncached database read (proves read-after-Health and no caching). No claim of prevention for transitions after the final decision point. | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T3d | **No intervening awaited operation** | The recorded call log between the final database read and the repair-dispatch decision (or terminal-TX start) contains no other DB, engine, event or log call (the `renewLease` heartbeat timer is excluded). | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T3e | **Post-decision ON → OFF** | Documented residual race only; no test may assert universal prevention of dispatch. Any characterization test asserts only the accepted outcome (request may be processed). | `DOCUMENTED BOUNDARY — NO PREVENTION TEST` |
| H1-T3f | **One repair per epoch** | Committed `schema_repair_claimed` prevents any second automatic repair in the same `retry_epoch` (`UNIQUE (run_id, retry_epoch, checkpoint_key)`). | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T3g | **Post-Checkpoint #3 deferral** | OFF after `model_output_validated` commits: `running -> queued`, Checkpoint #3 preserved, no Stage 3–5 persistence while OFF, resume after re-enable performs no second LLM call, `background_jobs.attempts` not decremented or reset (next claim increments per Ticket 06). Account for the pending-row constraint (see note below). | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T3h | **Python `AI_DISABLED` in `mode = 'repair'` after claim, before CP #3** | Terminal `failed`, final error code `SCHEMA_VALIDATION_FAILED`, `run_failed` payload `disableReasons: ["env_engine_disabled"]`, no requeue, no new outbox row, no automatic retry; does not reach the generic `AI_DISABLED` deferral handler. | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T3i | **Transient failure after claim, before CP #3** (timeout, 429, unreachable, incomplete stream) | Terminal `failed` with zero automatic repair replay and zero worker-level requeue; verifies approved `SCHEMA_VALIDATION_FAILED` mappings stay narrowly scoped while preserving ADR-05 §4.2's exact error-code classification for other repair-path failures (no blanket remapping of arbitrary provider/repair errors to `SCHEMA_VALIDATION_FAILED`). | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T3j | **`WORKER_LEASE_EXPIRED` redelivery after claim, before CP #3** | Verifies Ticket 06 lease-reaper redelivery occurs when `attempts < max_attempts`, redelivery is not treated as an ordinary Kill Switch deferral, a redelivered worker finding `schema_repair_claimed` without Checkpoint #3 terminates the same `retry_epoch` under ADR-05 §4.3 (`SCHEMA_VALIDATION_FAILED`) with zero second repair HTTP requests, and `WORKER_LEASE_EXPIRED` is preserved when the reaper exhausts `max_attempts`. | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T4 | **Worker crash / lease expiry after claim commit, before HTTP send** | Replay / re-claim within the same `retry_epoch` reads persisted checkpoints, sees `schema_repair_claimed` without `model_output_validated`, issues **zero** repair HTTP requests, and terminates the repair epoch as `failed` (`SCHEMA_VALIDATION_FAILED`). | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T5 | **Ambiguous HTTP outcome after claim commit** (timeout, connection reset, 429, incomplete stream) | Zero automatic repair replay occurs; zero worker-level `job_outbox` requeue; current repair epoch terminates immediately as `failed`, preserving ADR-05 §4.2's error-code classification (no blanket remapping of arbitrary provider/repair errors to `SCHEMA_VALIDATION_FAILED`, keeping `SCHEMA_VALIDATION_FAILED` scoped to the approved cases). | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T6 | **Repair result persisted successfully** | Checkpoint #3 (`model_output_validated`) and subsequent Stage 3/4/5 state transitions remain consistent; one-repair-per-epoch uniqueness (`UNIQUE (run_id, retry_epoch, checkpoint_key)`) is preserved. | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H1-T7 | **Manual recovery (`retry_epoch + 1`)** | Validate `retry_epoch + 1` against actual existing authorization, audit, and concurrency mechanisms (`POST /api/ai/runs/:runId/retry` → fresh epoch with clean CP scope & new 1-repair allowance without reusing epoch 1 `schema_repair_claimed`). | **Existing Ticket 06 (`source_grounding_check`) evidence:** `services/api/test/ai-run-infrastructure.test.ts:591-658, 850-895, 1112-1134` (`retryAiRun` Formateur auth, audit, `409 RUN_NOT_RETRYABLE` concurrency lock, `retry_epoch + 1`). **For `pedagogical_plan_generation` (epoch-2 worker execution in 4A + plan lock-prefix/preflight in 4B):** `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |

**Harness-aware Outbox assertion note (H1-T1b, H1-T3a, H1-T3g, H1-T3h):** `createAiRun` inserts the original `job_outbox` row as `pending`; direct `processAiRunJob` calls leave it `pending` (the publisher only later marks it `published` without enqueueing when the job is no longer `queued`). Therefore do **not** assert "no outbox row", "zero pending rows" or "original row is published". For terminal cases assert, relative to a snapshot taken immediately before the operation: outbox row count unchanged; no row with `dispatch_seq` above the snapshot; pending-row count unchanged; `background_jobs.dispatch_seq` unchanged; and a subsequent `publishPendingOutboxBatch` publishes zero new rows. For deferral cases expecting a new pending row, first verify the original pending row has been published (or otherwise no longer blocks insertion) — `job_outbox_one_pending_per_job_uidx` (`WHERE status = 'pending'`) combined with `ON CONFLICT DO NOTHING` silently skips the new row while a pending row exists; otherwise assert the existing pending row instead.

##### Mandatory H2-A Acceptance Tests (Slice 4A Requirements — Not Yet Implemented/Verified)

| # | H2-A Mandatory Test Scenario | Required Assertion | Existing Evidence / Status |
| ---: | --- | --- | --- |
| H2-T1 | **Deferral before job claim consumes zero attempts** | Pre-claim Kill Switch OFF leaves `background_jobs.attempts` and `ai_runs.attempt_number` unchanged (`0`) and keeps job `queued`. | **Existing Ticket 06 evidence:** `services/api/test/ai-run-infrastructure.test.ts:1073-1077`. **For `pedagogical_plan_generation`:** `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H2-T2 | **Deferral after worker job claim preserves existing attempt-count behavior** | Ordinary Kill Switch deferral after the worker job claim is allowed only before `schema_repair_claimed` commits or after Checkpoint #3 commits: `running -> queued` without failing the pedagogical plan; `background_jobs.attempts` (already incremented at claim) is never decremented or reset and the next worker claim increments it per Ticket 06. Not applicable after `schema_repair_claimed` and before Checkpoint #3 (terminal, H1-T3). | **Existing Ticket 06 mid-run deferral:** `services/api/test/ai-run-infrastructure.test.ts:988-1020`. **Explicit post-claim attempt-count assertion for `pedagogical_plan_generation`:** `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H2-T3 | **Retry delay uses verified pre-incremented `job.attempts`** | Absent/invalid `Retry-After` computes `Math.min(30, 2 ** job.attempts)` using pre-incremented `job.attempts` (`1 -> 2s`, `2 -> 4s`, `3 -> 8s`, `4 -> 16s`, `5+ -> 30s`). | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H2-T4 | **Outbox requeue never resets or decrements `attempts`** | Fenced requeue (`job_outbox.next_attempt_at`) leaves `background_jobs.attempts` monotonic (never reset or decremented within the same `retry_epoch`). | `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H2-T5 | **Duplicate event publication & checkpoint replay preserve deduplication** | Re-claims and outbox replays preserve `ai_run_events (run_id, retry_epoch, event_dedupe_key)` and `ai_run_checkpoints (run_id, retry_epoch, checkpoint_key)` deduplication without key collisions. | **Existing Ticket 06 outbox/checkpoint dedupe:** `services/api/test/ai-run-infrastructure.test.ts:525-587, 770-849` & `pillar4-gates-1-to-6.test.ts:244-310`. **For `pedagogical_plan_generation`:** `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H2-T6 | **Zero new failure counter or migration required** | Schema remains at Migration `0013`; no `failure_attempts` column and no Migration `0014` exist. | **Direct schema baseline:** `database/migrations/` ends at `0013_pedagogical_plan_and_role_isolation.sql`. **Post-4A verification:** `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |
| H2-T7 | **Ticket 06 worker & retry regression suites unchanged and green** | `services/api/test/ai-run-infrastructure.test.ts` and all Ticket 03–07 regression suites pass unchanged when Slice 4A implementation is separately authorized. | **Pre-4A baseline green on `48fe245`; post-4A execution:** `REQUIRED — NOT YET IMPLEMENTED/VERIFIED` |

##### Mandatory R1 Adversarial Acceptance Tests (Slice 4A Requirements — Not Yet Implemented/Verified)

- **R1-T1 through R1-T8** (all 10 adversarial scenarios from the R1 Pre-Implementation Audit: excluded `affected_sessions` amendment, cross-subject/unapproved/superseded amendments `IP506`, revoked/wrong-version/nonexistent/omitted `compatibilityBindings` `IP506`, `ai_run_checkpoints` `42501` / `ai_run_checkpoints_no_update`, unscoped enrichment chunk `CITATION_VERIFICATION_FAILED` / `IP504`, `0009` `affected_sessions` immutability + amendment `v2` supersession `IP506`, stale CP #1 replay after curriculum supersession `IP505`, and missing/tampered/orphan/deduplicated chunk provenance `IP504`): **`REQUIRED — NOT YET IMPLEMENTED/VERIFIED`** for full worker pipeline coverage (building on existing SQL-only Pillar 4 Gate 7 coverage in `services/api/test/pillar4-gate-7-stage5-rls-learner.test.ts`).

**Gate:** Stop after Slice 4A verification and wait for explicit human acceptance before starting Slice 4B.

---

### Slice 4B — Middleware Refactor (D4), C1 Hierarchy, Ticket 05 Marker & 16 `/api/session-templates` Routes

#### Implementation Order inside 4B

1. **4B.1 — D4 Auth-Before-JSON Middleware Refactor (`app.ts` & existing routers):**
   - Remove global `express.json({ limit: "100kb" })` from `app.ts`; move `requestContext(deps.logger)` ahead of all parsers and routers.
   - Mount `express.json({ limit: "100kb" })` on `POST /api/auth/login`, after `requireAuth` + `requireRole("formateur")` on `subject-routes.ts`, `ai-routes.ts`, and `session-template-routes.ts`, and route-locally on JSON routes of `curriculum-routes.ts` (preserving `express.raw({ type: () => true, limit: deps.env.MAX_UPLOAD_BYTES })` isolated on `POST /subjects/:subjectId/sources` and `POST /sources/:sourceId/replace`).
2. **4B.2 — C1 Curriculum Hierarchy API (`services/curriculum-hierarchy-service.ts`, `routes/curriculum-routes.ts`):**
   - Add `GET /api/curriculum/versions/:versionId/hierarchy` (Formateur-only, `assertVersionAccess` uniform `403`, persisted `modules → sequences → seances` UUIDs ordered by `sort_order`; `200` for `approved` and read-only `superseded`, `409 CURRICULUM_NOT_APPROVED` for `draft`/other).
   - Keep existing `GET /api/curriculum/versions/:versionId` completely untouched.
   - Share `buildTemplatePlanningBaseline` (official-only, zero enrichment, backend-issued `baseline:objective:*` keys) with `GET /api/session-templates/:sessionId`.
3. **4B.3 — Ticket 05 `sessionTemplateReReviewMarker` (`ports/downstream-rereview-marker.ts`, `services/curriculum-service.ts`):**
   - Extend `ReReviewFlagDraft` with discriminated/non-conflicting `sessionTemplateId`.
   - Implement and register `sessionTemplateReReviewMarker` in `createDefaultReReviewMarkers()` (queries `session_templates` pinned to `ctx.fromVersionId`, emits `targetType: 'session_template'`, `targetId: null`, `sessionTemplateId: template.id`, `targetKey: 'session_template:' + template.id`, `scopePolicy: 'future_sessions_only'`).
   - Update `approveCurriculumVersion` insert mapping, `listReReviewFlags` projection, and `resolveReReviewFlag` (`session_template` → `'template_re_review_acknowledged'` with mandatory trimmed `resolutionNote`; `amendment` and structural rules untouched).
4. **4B.4 — `subject-access.ts`, `ai-runs-service.ts`, `session-template-service.ts` & `routes/session-template-routes.ts` (16 Formateur Routes):**
   - Add `assertSequenceAccess`, `assertSessionTemplateAccess`, `assertSessionTemplateVersionAccess` (uniform `403 RESOURCE_NOT_ACCESSIBLE`).
   - Extend `ai-runs-service.ts` (`sessionTemplateId` filter/projection + ADR-07 §4.11 `retryAiRun` lock-prefix & preflight checks).
   - Implement `session-template-service.ts` and thin `routes/session-template-routes.ts` for all 16 ADR-10 Decision 1 §1.3 routes:

#### Complete 16-Route `/api/session-templates` Inventory (Derived from ADR-10 D1 §1.3 & D4 C1)

All 16 routes sit behind `requestContext → requireAuth → requireRole("formateur") → express.json({ limit: "100kb" }) → validate(...)`, enforce Formateur subject ownership (`subjects.created_by === session.sub`), and return uniform `403 RESOURCE_NOT_ACCESSIBLE` on missing/unowned/cross-subject/cross-template valid UUIDs (`400 VALIDATION_FAILED` on malformed UUIDs).

| # | Method & Path | Status | Request Contract | Service Operation & Persistence / Lock Order | Error & IDOR Guarantees |
| ---: | --- | --- | --- | --- | --- |
| 1 | `POST /api/session-templates` | `201` | `{ sequenceId, sourceSeanceId?, code, title, description?, plannedMinutes, deliveryType }` | `createSessionTemplate`: `subjects FOR SHARE → curriculum_versions FOR SHARE → INSERT session_templates` + `session_template_created` audit | `assertSequenceAccess`; `409 CURRICULUM_NOT_APPROVED`; `409 CONFLICT` on duplicate ASCII `code`; cross-sequence `sourceSeanceId` → `403`/`400` |
| 2 | `GET /api/session-templates` | `200` | Query `{ subjectId?, curriculumVersionId?, sequenceId? }` | `listSessionTemplates`: scoped strictly to `subjects.created_by = actorId` | Filter by missing/unowned UUID → uniform `403 RESOURCE_NOT_ACCESSIBLE` |
| 3 | `GET /api/session-templates/:sessionId` | `200` | Param `sessionId` | `getSessionTemplateDetail`: template + pinned version + current approved summary + active plan run summary + version summaries + C1 server-scoped official-only `planningBaseline` | `assertSessionTemplateAccess`; historical `superseded` readable; zero enrichment in `planningBaseline` |
| 4 | `PATCH /api/session-templates/:sessionId` | `200` | `.strict()` editable subset `{ code?, title?, description?, plannedMinutes?, deliveryType? }` | `updateSessionTemplate`: `subjects FOR SHARE → curriculum_versions FOR SHARE → session_templates FOR UPDATE` + `session_template_updated` (no-op emits no audit) | Rejects immutable pinning fields (`400`); `409 CURRICULUM_NOT_APPROVED`; `409 CONFLICT` on duplicate `code` |
| 5 | `POST /api/session-templates/:sessionId/versions` | `201` | Complete canonical `content: PedagogicalPlanContent v1.0` | `createManualPlanVersion`: `creation_mode='manual'`, `ai_run_id=NULL`, Kill Switch & index independent; synchronous ADR-06 validation (`Tier 1 → 400`, `Tier 2 → editable blocked draft`); allocates `version_number`; emits `plan_version_created` (`manual_blank`) | `assertSessionTemplateAccess`; `409 CURRICULUM_NOT_APPROVED` |
| 6 | `GET /api/session-templates/:sessionId/versions` | `200` | Param `sessionId` | `listPlanVersions`: returns summaries (`versionNumber`, `status`, `creationMode`, `parentVersionId`, `supersededById`, `isCurrentApproved`, `revisionId`, `hasFormateurEdits`, validation summary, `aiRunId`, timestamps) | `assertSessionTemplateAccess`; readable post-supersession |
| 7 | `GET /api/session-templates/:sessionId/versions/:versionId` | `200` | Params `sessionId`, `versionId` | `getPlanVersionDetail`: full canonical `content`, Layer B `validationReport`, sibling read-only Layer A `aiRunProvenance` (`null` for `manual`; fail-closed integrity error if missing/corrupted on `ai_assisted`), `acknowledgedWarnings` | `assertSessionTemplateVersionAccess` (cross-template mismatch → `403`) |
| 8 | `PATCH /api/session-templates/:sessionId/versions/:versionId` | `200` | `{ expectedRevisionId, content }` | `patchPlanDraft`: draft-only, locks `subjects → curriculum_versions → session_templates → session_template_versions`, checks `expectedRevisionId`, rotates `revisionId`, runs ADR-06 validation + `detectPostEditCitationDrift`, persists `plan_draft_edited` diff (fail-closed `> 256 KiB`) | `409 CONFLICT` on stale revision / non-draft; `409 CURRICULUM_NOT_APPROVED`; `400` on Tier 1 |
| 9 | `POST /api/session-templates/:sessionId/versions/:versionId/clone` | `201` | `{ expectedSourceRevisionId }` | `clonePlanVersion`: pure-copy manual clone (`creation_mode='manual'`, `parent_version_id=versionId`, `has_formateur_edits=false`), eligible from all 5 states while curriculum `approved`, Kill Switch & index independent, ADR-08 D2 objective re-evaluation, emits `plan_version_created` (`manual_clone`) | `409 CONFLICT` on stale source revision; `409 CURRICULUM_NOT_APPROVED` |
| 10 | `POST /api/session-templates/:sessionId/versions/:versionId/submit-review` | `200` | `{ expectedRevisionId }` | `submitPlanForReview`: `draft → in_review` enforcing all 10 ADR-07 §3.2 checks (`canApprove === true`, current `ruleVersion`, semantic fingerprint match, never silently refreshes), freezes content, emits `plan_submitted_for_review` | `409` on stale revision/report/state/superseded curriculum; `422` on blocking issues |
| 11 | `POST /api/session-templates/:sessionId/versions/:versionId/revalidate` | `200` | `{ expectedRevisionId }` | `revalidatePlanVersion`: report-only on `draft`/`in_review` while curriculum `approved`; sets TX-local `SET LOCAL ipa.plan_version_op = 'revalidate'`; preserves `content_json` verbatim; rotates `revisionId`; refreshes Layer B report; emits `plan_revalidated` | `409` on stale revision / terminal state / superseded curriculum |
| 12 | `POST /api/session-templates/:sessionId/versions/:versionId/approve` | `200` | `{ expectedRevisionId, acknowledgedWarningCodes?, approvalNote? }` | `approvePlanVersion`: `draft`/`in_review → approved`; ADR-06 Gates 1–4 + ADR-07 D1 6-case acknowledgement verifier; old-first (`prior.superseded_by_id = candidate.id`) / new-second (`candidate.status = 'approved'`); persists immutable `acknowledged_warnings_json` + `plan_approved` (or committed `{ ok: false }` `plan_approval_rejected` per ADR-09 §1.6) | `422` missing/unknown/duplicate warning codes or blocking issues; `409` spurious/stale/curriculum not approved |
| 13 | `POST /api/session-templates/:sessionId/versions/:versionId/reject` | `200` | `{ expectedRevisionId, rejectionReason }` (`1..2000` trimmed) | `rejectPlanVersion`: `draft`/`in_review → rejected` without content mutation (permitted post-supersession); emits `plan_rejected` | `409` on stale revision / already terminal |
| 14 | `POST /api/session-templates/:sessionId/versions/:versionId/archive` | `200` | `{ expectedRevisionId, archiveNote? }` (`<= 2000` trimmed) | `archivePlanVersion`: `draft`/`in_review → archived` without content mutation (permitted post-supersession); emits `plan_archived` | `409` on stale revision / already terminal |
| 15 | `POST /api/session-templates/:sessionId/generate-plan` | `202` | Header `Idempotency-Key?`; Body `{ planInputs, parentVersionId?, mockScenario? }` | `enqueuePlanGenerationRun`: Kill Switch, approved curriculum, index readiness (`409 SOURCE_INDEX_NOT_READY`), single-active-run exclusivity (`subjects FOR SHARE → curriculum_versions FOR SHARE → session_templates FOR UPDATE`), Node-only `parentVersionId` lineage check on same template, server-side non-prod `MockProvider` gate for `mockScenario`, atomic outbox enqueue (`ai_runs` + `background_jobs` + `job_outbox` + `ai_run_events` + `audit_events`) | `503 AI_DISABLED`; `409 CURRICULUM_NOT_APPROVED` / `SOURCE_INDEX_NOT_READY` / active-run `CONFLICT`; `400` on prod/non-mock `mockScenario`; cross-template `parentVersionId` → `403` |
| 16 | `GET /api/session-templates/:sessionId/versions/:versionId/history` | `200` | Params `sessionId`, `versionId` | `getPlanVersionHistory`: read-only `audit_events` timeline strictly where `target_type = 'session_template_version' AND target_id = versionId` | `assertSessionTemplateVersionAccess`; AI-run `ai_run_lifecycle` stays on `/api/ai/runs/:runId` |

#### Slice 4B Independent Acceptance Matrix

| Verification Category | Required Test Coverage | Command / Surface |
| --- | --- | --- |
| D4 Middleware & Parser Isolation | All 9 D4 §6 security requirements (unauth/non-Formateur malformed JSON rejected before parse, `request_id` on all envelopes, login JSON preserved, curriculum raw upload/replace preserved including forged `Content-Type: application/json`) | `npm run test -w @ipa/api` (PG17) |
| C1 Hierarchy & `planningBaseline` | Persisted UUIDs for `approved` & read-only `superseded`, `409` on `draft`, `403` cross-Formateur, `GET /api/curriculum/versions/:versionId` untouched, official-only `planningBaseline` with backend-issued `baseline:objective:*` keys and zero enrichment | `npm run test -w @ipa/api` (PG17) |
| Ticket 05 Re-Review Integration | Curriculum `v1 → v2` supersession flags v1-pinned `session_templates` via `sessionTemplateReReviewMarker`, templates retain original `curriculum_version_id`, `session_template` flag resolves only via `template_re_review_acknowledged` (never `structural_acknowledged`), amendment & structural flags unaffected | `npm run test -w @ipa/api` (PG17) |
| All 16 `/api/session-templates` Routes + `retryAiRun` | Full CRUD, manual authoring with Kill Switch OFF, optimistic concurrency (`409`), Tier 1/2/3 validation, post-edit citation drift, clone from all 5 states, `submit-review` 10-point check, GUC-fenced `revalidate`, `approve` 6-case acknowledgement + superseding + committed `plan_approval_rejected`, `reject`/`archive` post-supersession, `generate-plan` `202` + `Idempotency-Key` + single-active-run + `retryAiRun` preflight/lock order, version history | `npm run test -w @ipa/api` (PG17) |
| IDOR & Cross-Tenant Isolation | Formateur B & `apprenant` denied uniformly (`403 RESOURCE_NOT_ACCESSIBLE`) across all 16 routes + C1 hierarchy + `/api/ai/runs` + cross-template `versionId` / `parentVersionId` / `sourceSeanceId` mismatch | `npm run test -w @ipa/api` (PG17) |
| Full E2E Flow & Pino Redaction | Enqueue `POST /api/session-templates/:sessionId/generate-plan` → outbox → worker (`plan-worker-pipeline.ts`) → Stage 5 persist → `GET` detail/history → Formateur edit → `approve` → regenerate without losing approved version; Pino redaction suite asserting `safeErrSerializer` + logger never leak cookies, `SESSION_SECRET`, provider keys, or `secret_leak` payload strings | `npm run test -w @ipa/api` (PG17) |
| Build, Lint & Ticket 03–07 Regressions | Full workspace build, ESLint, all offline unit tests + all existing Ticket 03–07 + Slice 4A PG17 suites green | `npm run build`, `npm run lint`, `npm run test:unit -w @ipa/api`, `npm run test -w @ipa/api` |

---

## 4. Database, Migration & Ticket 03–07 Compatibility Report

- **Zero New Migrations Required:** Migration `0013_pedagogical_plan_and_role_isolation.sql` (Slice 1 + Slice 1B Hardening Pillars 1–4) already ships `session_templates`, `session_template_versions`, `ai_runs.session_template_id`, `curriculum_re_review_flags.session_template_id`, `ipa_internal.lock_and_verify_plan_stage5_context`, `ipa_internal.assert_curriculum_version_approved_for_share`, provenance immutability/completeness triggers, and the full 33-table 3-role (`ipa_owner` / `ipa_api` / `ipa_worker`) privilege matrix. Neither Slice 4A nor Slice 4B requires any schema or migration edits.
- **Ticket 03–07 Compatibility:**
  - `GET /api/curriculum/versions/:versionId`, `POST /api/ai/runs` (`source_grounding_check` v1.0), `POST /workflows/execute` (NDJSON v1.0), `queryFormateurRetrievalCandidates`, `learner-retrieval-repository.ts`, and `re_review_flags_amendment_same_subject_fk` all remain backward-compatible and semantically unchanged.
  - Slice 3 Python implementation (`services/ai-engine/`) requires **zero changes**.

---

## 5. Unresolved Risks, Ambiguities & Approval Dependencies

1. **R1 — Stage 5 SQL Does Not Re-Evaluate `affected_sessions` JSONB (D3 §7 Verification Gap — Acceptable with Mandatory 4A Test Gates):**
   - *Verified fact:* `0013_pedagogical_plan_and_role_isolation.sql:534-686` independently re-verifies live subject/approval/non-supersession/compatibility status and chunk-to-`scopedAmendmentIds` containment in SQL, and `0009_amendments_version_progression.sql:322-361` makes `instructor_amendments.affected_sessions` permanently immutable once `in_review`/`approved` (so in-place drift between Stage 1 and Stage 5 is SQL-impossible; changing `affected_sessions` requires superseding via `vN+1`, which Stage 5 rejects with `IP506`). However, Stage 5 SQL does **not** re-parse `affected_sessions` JSONB against `session_templates`.
   - *Mitigation (no schema change):* Stage 1 affected-session scoping is strictly deterministic in Node (`plan-worker-pipeline.ts`) using authoritative DB rows (`instructor_amendments.affected_sessions`) and gated by mandatory Slice 4A PG17 adversarial tests (**R1-T1..R1-T8**). (Adding SQL-level `affected_sessions` re-evaluation would require a separate Migration `0014` approval, which is not authorized here.)
2. **R2 — Post-`schema_repair_claimed` Kill Switch & Attempt-Counter Resolution (H1-A, H2-A, H1-T3 Option A & ADR-05 Reconciliation Complete; Slice 4B `retryAiRun` Boundary Remains):**
   - *Planning resolution:* **H1-A** evaluates effective AI availability strictly **before** committing `schema_repair_claimed` (deferring cleanly from CP #1 without consuming the repair slot when OFF); **H1-T3 Option A** defines the sequential best-effort final check after claim commit (`AI_ENABLED=false` short-circuit → Python Health → fresh PostgreSQL read; OFF → terminal `SCHEMA_VALIDATION_FAILED` + `disableReasons`; repair-mode Python `AI_DISABLED` → `SCHEMA_VALIDATION_FAILED` + `["env_engine_disabled"]`; other repair-path failures → ADR-05 §4.2 error-code rule; Ticket 06 lease-reaper redelivery retained while `attempts < max_attempts` with §4.3 replay termination and `WORKER_LEASE_EXPIRED` at `max_attempts`); and **H2-A** preserves Ticket 06's `background_jobs.attempts` semantics with zero new column and zero Migration `0014`.
   - *ADR-05 reconciliation status (RESOLVED in working tree):* `docs/adr/ticket-08-pedagogical-plan-adrs.md` was formally reconciled on 2026-12-09 across ADR-05 §4.2 (M2–M4, `L863–L877`), §7 (M5–M9, `L925–L933`), and §8 (state-qualified + F1/F2, `L943–L944`), keeping §4.3 (`L878–L881`), §9 (`L951–L961`), ADR-03, and ADR-10 untouched, and passed the final read-only cross-section audit (`CONSISTENT WITH NON-BLOCKING OBSERVATIONS`). Separate explicit human authorization to begin Slice 4A implementation remains required (`NOT GRANTED`).
   - *Manual recovery (`retry_epoch + 1`) 4A/4B boundary:* `POST /api/ai/runs/:runId/retry` (`services/api/src/services/ai-runs-service.ts:264-405`) is already implemented and verified for Ticket 06 (`source_grounding_check`) with Formateur auth, audit logging, `FOR UPDATE` concurrency protection, and epoch-scoped checkpoint isolation; however, `pedagogical_plan_generation`-specific lock-prefix & preflight enforcement (`subjects FOR SHARE → curriculum_versions FOR SHARE → session_templates FOR UPDATE`, approved curriculum, index readiness, single-active-run exclusivity per ADR-07 §4.11) remains an explicit Slice 4B acceptance dependency (and **H1-T7** validates worker epoch-2 recovery in 4A and full HTTP retry preflight in 4B).
3. **R3 — Router Directory Path Alignment (Minor Naming Note):**
   - D4/D5 shorthand referred to `services/api/src/curriculum-routes.ts` and `services/api/src/session-template-routes.ts`; the verified repository convention (and ADR-10 D1 §1.2 line 3363) places all routers under `services/api/src/routes/` (`services/api/src/routes/curriculum-routes.ts` and `services/api/src/routes/session-template-routes.ts`).
4. **R4 — Separate Human Authorization Gates:**
   - **Gate 1:** Explicit human authorization required to begin **Slice 4A** implementation.
   - **Gate 2:** Explicit human acceptance of verified **Slice 4A** required before beginning **Slice 4B** implementation.
   - Any future discovery requiring a database schema or Python Slice 3 contract change must pause for separate explicit approval.
5. **R5 — Accepted Design Boundary (H1-T3):**
   - Strict prevention or cancellation of an already-authorized repair request after a concurrent Kill Switch OFF transition is not guaranteed by the current decoupled PostgreSQL/HTTP architecture. Stronger synchronization or Python-side enforcement would require a separate architectural decision and is not part of Slice 4A.
   - Deferral windows after worker job claim retain the already-incremented `background_jobs.attempts` (Ticket 06 behavior, H2-A); repeated deferrals reduce the remaining transient-retry budget. Unchanged and accepted.
