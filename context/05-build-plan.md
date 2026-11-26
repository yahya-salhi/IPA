# Build Plan

Implementation order for the Intelligent Pedagogical Assistant (IPA), built around the 19 approved tickets in `.scratch/pedagogical-ai-copilot/issues/`. Each ticket file is the authoritative detail for its slice; this plan defines order, phases and verification gates.

---

## Core Principle

1. **Vertical slices & visible testing:** every phase delivers a complete, testable vertical slice. UI is verified with mock data first, followed immediately by domain logic and database wiring. Every feature is visible, interactive and testable before moving on.
2. **Offline deterministic verification first:** domain rules, authorization guards and schema validation pass automated tests with the mocked provider and deterministic fixtures before any live model is involved (ticket 02 selects that model; nothing waits on it before then).
3. **Formateur authority by design:** AI output is always a draft. Extraction proposals require explicit approval before retrieval opens; generated artefacts require approval before publication; published releases require explicit unlock before learners see them.
4. **Strict security & separation from day one:** instructor-only solutions, rubrics and locked content never appear in learner-facing components, endpoints or tutor context — enforced by tests from the first slice.
5. **Async by default:** long-running AI work is queued and returns `202` + run ID; the UI polls and stays navigable. No model call ever blocks a request/response cycle.

---

## Critical Path & Parallel Tracks

```
01 Scope & privacy sign-off
├──→ 02 Hardware gate & model selection ──┐
└──→ 03 Foundation (auth, deploy, shell) ─┼──→ 06 AI run infrastructure ──┐
        │                                 │                               │
        └──→ 04 Curriculum import & approval                              │
                ├──→ 05 Amendments ────────────────────────────────┐      │
                ├──→ 07 Grounded retrieval ←── 05, 06              │      │
                │              └──→ 08 Plan approval ──┬── 09 Lesson & demo ──┐
                │                                     ├── 10 TP & safety ────┼──→ 12 Publish & unlock
                │                                     └── 11 Formative ──────┘
                └──→ 13 Cohorts & deliveries ──→ 14 Evidence & grades ──┬──→ 15 Support board
                                                                       └──────────────→ 16 Learner workspace (gated)
                                                                                        └──→ 17 Tutor (gated)
18 Retention ← (01 confirmed policy · 12 · 16 · 17)          19 Hardening ← (15 · 17 · 18)
```

**Key sequencing decisions:**

- **02 and 03 run in parallel** after 01 — the hardware gate never blocks the foundation slice, and the foundation never waits for model selection (all AI-dependent tests use the mocked provider).
- **13 starts immediately after 04** — cohort, delivery and evidence work never waits for AI infrastructure. Plan generation does not wait for cohort records, and vice versa.
- **15 (support board) needs only 06 + 14** — no tutor dependency. The board lands *before* the learner workspace so the Formateur workflow is proven first.
- **16 is the learner gate:** nothing learner-facing goes live until 12 (publish/unlock) and 14 (evidence/grades) are complete.
- **18 waits for the learner-facing surfaces** (12, 16, 17) plus the policy confirmed in 01; **19 closes the pilot** on 15, 17 and 18.
- **Verification gates sit between phases** (marked in each phase below) — a phase is not "done" until its gate passes.

---

## Phase 1 — Scope, Hardware & Foundation (tickets 01–03)

### 01 · Pilot scope & privacy sign-off

- **Goal:** operating assumptions confirmed before any implementation.
- **Slices:** scope document (module, confirmed duration, first 3 séances, one operational cohort) · decision-register items D-01/D-02/D-05/D-06 confirmed or explicitly defaulted · privacy/retention position approved by the responsible authority · learner notice drafted (Formateur visibility of submissions) · Guide d'Évaluation criteria identified for later threshold configuration.
- **Verification:** sign-offs recorded; no implementation proceeds on unconfirmed retention or threshold rules.
- **Detail:** `issues/01-confirm-scope-and-privacy.md`

### 02 · Hardware gate & model selection *(parallel with 03)*

- **Goal:** the centre's real inference capacity measured; a model chosen from evidence, not parameter count.
- **Slices:** hardware report (CPU/RAM/GPU/VRAM/storage/concurrency/latency targets) · candidates benchmarked at target quantization and runtime (French quality, structured output, latency, concurrency) · licence check (no fine-tuning) · decision documented with measured evidence.
- **Verification:** no learner prompts, personal data or course material leave the centre during benchmarking.
- **Detail:** `issues/02-hardware-gate-model-selection.md`

### 03 · Local foundation *(parallel with 02)*

- **Goal:** an operable monorepo with authentication and a French-first shell.
- **Slices:** monorepo layout + Docker Compose with health checks and startup order · Express API with authentication middleware and the standard error envelope · subject create/edit · React shell with workflow areas stubbed · `.env.example` placeholders · backup/restore demonstrated (not just backup).
- **Verification:** unauthorized users rejected on protected APIs; identity derives from server-side session claims, never client flags.
- **Detail:** `issues/03-local-foundation-auth-subjects.md`

**🚦 Gate 1:** a Formateur signs in through the real UI and creates a subject on Docker-deployed services; unauthorized access is rejected; a restore has been demonstrated.

---

## Phase 2 — Curriculum Baseline & AI Infrastructure (tickets 04–07)

**Sequencing decision (adopted 2026-11-18):** work **one ticket at a time in strict order 04 → 05 → 06 → 07**. The build plan's "06 parallel with 04–05" is a scheduling hint for multiple agents, not a single-agent instruction. Ticket 06 is mock-first behind the provider interface: no model name in code or config defaults (ticket 02 supplies it after the hardware gate). Ticket 04 parses synchronously within configured size/page/timeout bounds, flags scanned pages without OCR, and hard-blocks approval on any blocking issue. Enrichment follows spec4 §3.5 (two layers, independent lifecycle, compatibility pinning).

### 04 · Import & approve curriculum

- **Goal:** the official documents become a reviewed, approved, versioned curriculum baseline.
- **Slices:** upload of the 3 document categories with hash + protected storage · Python-side parsing with page/section provenance · extraction proposes modules, sequences, séances, competencies, objectives, criteria · side-by-side review with conflict/ambiguity banners and inline edit · approval creates curriculum version 1 + `curriculum_approved` audit event.
- **Verification:** unapproved plans block downstream generation; conflicting sources surface explicit warnings, never a silent choice.
- **Detail:** `issues/04-import-approve-curriculum.md`

### 05 · Amendments & version progression

- **Goal:** the baseline evolves without corrupting history.
- **Slices:** labelled Formateur amendments (never merged into official content) · replacement document upload → new version · version history timeline · impact warning + "future séances only" scoping by default · submissions stay tied to the version they used.
- **Verification:** new version numbers never alter prior records; affected packs flagged for re-review.
- **Detail:** `issues/05-amendments-version-progression.md`

### 06 · AI run infrastructure *(parallel with 04–05)*

- **Goal:** the plumbing every AI workflow shares, on the ticket-02 model.
- **Slices:** provider adapter (generate_text, generate_structured, embed_documents, health_check) · queue + worker with checkpoints, bounded retries, timeouts, idempotency · `202` + run ID + status polling · full provenance (`ai_runs` / `ai_run_sources` / `ai_run_events`) · Formateur AI Runs view · kill switch.
- **Verification:** contract tests pass against the mocked provider; a retry never duplicates artefacts; AI off leaves non-AI workflows operational.
- **Detail:** `issues/06-ai-run-infrastructure.md`

### 07 · Grounded retrieval & index

- **Goal:** approved sources become retrievable, with indexing kept distinct from authorization and permissions filtered before retrieval and generation.
- **Slices:** structural + semantic chunking preserving distinct `document_category` (Programme d'études [internal code `pdm`] / `guide_pedagogique` / `guide_evaluation`; `NULL` for `instructor_defined` enrichment), `origin` (`official` / `instructor_defined`), canonical `visibility` (`formateur` / `apprenant`), and approval/version/compatibility metadata · embeddings → pgvector · pre-retrieval authorization and visibility filtering with separate Formateur/Learner repositories and PostgreSQL privilege enforcement (Formateur-scoped access to authorized official documents, approved compatible enrichment, and authorized instructor-only materials; Apprenant exclusion of instructor-only documents/enrichment, answer keys/corrections, unapproved/incompatible enrichment, and out-of-scope content) · citations validate against the retrieved set.
- **Verification:** retrieval touches only approved curriculum versions in scope; Formateur retrieval is not restricted to learner-visible content; official claims ground exclusively in official-origin chunks; Apprenant-scoped retrieval excludes all instructor-only, unapproved, incompatible, and out-of-scope content; no fabricated citations.
- **Detail:** `issues/07-grounded-retrieval-index.md` *(blocked by 04, 05, 06)*

**🚦 Gate 2:** spec4's Phase 2 exit — one real module imported, reviewed and approved with traceability — **plus** a mock-provider test proving a run retrieves only in-scope, approved chunks; both Phase 2 lines (04–05 and 06–07) complete before Phase 3 opens. No live model is required.

---

## Phase 3 — Plan & Artefact Generation (tickets 08–12)

### 08 · Pedagogical plan & approval

- **Goal:** the first end-to-end AI workflow — a draft plan grounded in approved curriculum context.
- **Slices:** Formateur selects an approved séance template → workflow loads only authorized Formateur-scoped context preserving `document_category` and `origin` (Programme d'études [internal code `pdm`] for official requirements/competencies/objectives, Guide Pédagogique [`guide_pedagogique`] for pedagogical methods/structure/activities, Guide d'Évaluation [`guide_evaluation`] for assessment methods/criteria where relevant, plus distinct approved compatible enrichment) · LangGraph run → schema-validated plan output · deterministic checks (duration totals, required fields, competency mapping, resource constraints) · AI-assisted/unapproved marking + run provenance (Formateur remains final reviewer and approver) · regenerate without losing unrelated approved content.
- **Verification:** no plan generates from an unapproved curriculum version; malformed output triggers exactly 1 bounded repair, then a recoverable error preserving the existing draft.
- **Note:** works from curriculum context alone — cohort/delivery context enriches it once ticket 13 exists (plan generation does not wait for cohort records).
- **Detail:** `issues/08-pedagogical-plan-approval.md`

### 09 · Lesson & demo artefacts

- **Goal:** the approved plan becomes separate, independently reviewable lesson + demonstration artefacts.
- **Slices:** versioned artefacts with independent review states · instructor notes stored separately from learner-facing content · source references on official-alignment claims, unsupported claims flagged · per-section regeneration that never overwrites reviewed sections.
- **Verification:** audience separation validated; provenance records run + curriculum version + source manifest.
- **Detail:** `issues/09-lesson-demo-artefacts.md`

### 10 · TP artefacts with feasibility & safety review

- **Goal:** TP drafts whose resource requirements are checked against reality, not assumed.
- **Slices:** Formateur-maintained equipment inventory · requirements checked against inventory — unknown/missing marks feasibility *unverified*, mandatory vs alternative resources distinguished · safety-critical steps flagged for Formateur review · instructor-only correction guide on a separate path · duration + competency/Guide d'Évaluation mapping validated deterministically.
- **Verification:** unavailable equipment is never assumed to exist; adaptations proposed for limited setups.
- **Detail:** `issues/10-tp-feasibility-safety.md`

### 11 · Formative activities with protected answer keys

- **Goal:** all supported item types drafted, mapped to competencies and criteria — keys never exposed.
- **Slices:** true/false, single/multiple choice, short/extended text, code/text artefact, labelled drawing, TP checklist items · competency + Guide d'Évaluation mapping · answer keys and rubrics instructor-only behind separate response models · objective auto-checking possible only with keys absent from learner payloads.
- **Verification:** AI feedback is formative only — never an official grade; open-ended/code/drawn responses get no AI-assigned grade.
- **Detail:** `issues/11-formative-activities-protected-keys.md`

### 12 · Publish, unlock & correct the pack

- **Goal:** the publication boundary — independent artefact states, immutable releases, explicit revocable unlocks.
- **Slices:** draft → in_review → approved/rejected → published per artefact · immutable release with publisher, time, release hash · unlock scoped to exactly one cohort-or-learner, revocable · Markdown export from audience-specific projections · corrections issue new versions explicitly; old releases + submissions stay tied to the learner's version · transactional + idempotent publication/unlock.
- **Verification:** no leak of drafts, locked content, keys or instructor solutions through any channel; client-supplied unlock values are context, never authorization.
- **Detail:** `issues/12-publish-unlock-correct-pack.md`

**🚦 Gate 3:** an approved plan produces approved lesson, demo, TP and formative artefacts; one publishes as an immutable release and unlocks for a cohort — and 05 has been exercised by correcting an unlocked séance.

---

## Phase 4 — Delivery, Evidence & Support Board (tickets 13–15)

### 13 · Cohorts, deliveries & attendance

- **Goal:** the delivery backbone (Journey C steps 1–2) — multi-cohort by design.
- **Slices:** cohorts, learners, enrolments (active-enrolment uniqueness) · cohort-subject tied to an approved curriculum version · Session Delivery created from a reusable Session Template for cohort + date · actual duration, attendance, deviations, notes, equipment recorded · cohort data never stored on templates.
- **Verification:** one template delivers to multiple cohorts with fully independent records; attendance is context, never proof of mastery.
- **Note:** starts as soon as 04 lands — runs parallel with the Phase 3 artefact line.
- **Detail:** `issues/13-cohorts-deliveries-attendance.md`

### 14 · Competency evidence & official grades

- **Goal:** evidence with provenance (Journey C steps 3–7), with explicit distinction between "not assessed" and failure.
- **Slices:** evidence records (learner, cohort, competency, type, source, date, assessor, delivery/assessment, result, review state) · distinct states: not assessed / not enough evidence / not yet meeting / criteria met / Formateur override · Formateur-only grade entry with reviewer + review time · learner profile shows competency timeline with criteria and evidence — never a single opaque percentage.
- **Verification:** AI never assigns official grades; cross-cohort access denied.
- **Detail:** `issues/14-competency-evidence-grades.md`

### 15 · Explainable cohort support board

- **Goal:** the Formateur sees per-learner, per-competency status with its evidence — deterministically computed.
- **Slices:** versioned configurable rules against the ticket-01 Guide d'Évaluation criteria (80/50 only as temporary defaults, criterion-level TP pass/fail) · statuses: Progressing / Needs review / Support recommended / Not enough evidence / provisional Ready · evidence drawer (contributing evidence, dates, thresholds, uncertainty) · AI explains patterns in plain language but cannot change status · overrides with actor, timestamp, reason.
- **Verification:** rule version stored with every computed status; tutor message volume alone is never evidence; readiness never auto-unlocks a séance.
- **Detail:** `issues/15-cohort-support-board.md`

**🚦 Gate 4:** the board computes statuses from recorded evidence with configurable rules, and an override with reason is visible in audit history — no learner-facing surface exists yet.

---

## Phase 5 — Learner Gate: Workspace & Tutor (tickets 16–17)

### 16 · Learner workspace (gated)

- **Goal:** the gated learner surface (Journey D) — the pilot's most security-critical slice.
- **Slices:** application-managed learner accounts · only server-verified published + unlocked material visible · formative activity submissions and TP checklist work · objective items auto-check only from keys held in the instructor-authorized store · open/code/drawn responses get formative feedback against rubrics, never an AI grade · every request re-checks cohort membership, publication state and unlock.
- **Verification:** named adversarial scenarios pass — unpublished artefact by guessed ID, locked séance via direct API, another learner's results, unauthorized export, stale unlock revoked mid-session · tests prove instructor-only fields absent from learner responses, search and exports.
- **Detail:** `issues/16-learner-workspace-gated.md`

### 17 · Scoped Socratic tutor (gated)

- **Goal:** a French-first Socratic tutor scoped to approved, unlocked material (§6.3).
- **Slices:** every turn server-checks identity, role, cohort, active séance and authorized unlocks before retrieval · instructor-only and locked-séance content filtered out before context construction · diagnostic questions → progressive hints → visible reasoning; no copy-ready solutions to graded TP · 3 unproductive hint cycles → Formateur-support recommendation without blocking future access · conversations reviewable by the Formateur per the ticket-01 notice.
- **Verification:** prompt-injection attempts in messages, pastes and uploads cannot alter policy or reveal hidden content; the tutor never discloses another learner's name, grades or progress.
- **Detail:** `issues/17-socratic-tutor-gated.md`

**🚦 Gate 5:** a learner works a full loop — open an unlocked séance, submit activities, receive feedback, use the tutor — with zero unauthorized access; the security scenario suite is green.

---

## Phase 6 — Lifecycle & Hardening (tickets 18–19)

### 18 · Retention & deletion per the confirmed policy

- **Goal:** the ticket-01 policy becomes operating behaviour — whatever it turns out to be.
- **Slices:** retention periods matching the institutionally approved policy (no assumed legal rule hard-coded — the old "cohort end + 12 months" proposal is gone) · authorized early deletion of a module's data · learner submissions + tutor conversations deleted on the confirmed schedule, propagating to backups per policy · deletion logs actor, timestamp, affected data, outcome.
- **Verification:** deletion is scoped to the actor's authorized module/cohort and cannot touch another's; data-subject access and correction rights operate per the confirmed policy.
- **Detail:** `issues/18-retention-deletion-policy.md`

### 19 · Pilot hardening & go/no-go review

- **Goal:** prove the pilot holds up; decide what's next on evidence.
- **Slices:** second cohort validated with no data mixing · local-model concurrency and latency measured under realistic load · backup/restore drill documented · pilot metrics collected (§16.2): median Formateur editing time per pack vs the 15-minute goal, upload-to-approval time, generation/schema-failure rates, source-reference validity, correction rates, TP feasibility catches, support recommendations reviewed/overridden, AI latency and resource consumption, unauthorized-access incidents (target zero) · pedagogical quality reviewed against the instructor-approved evaluation set · documented go/no-go: expand / revise / stop.
- **Detail:** `issues/19-pilot-hardening-metrics.md`

**🚦 Gate 6:** the go/no-go decision is documented with reasons — the pilot's exit point.

---

## Milestone Summary

| Phase | Tickets | Focus | Gate |
| --- | --- | --- | --- |
| 1 | 01–03 | Scope & privacy sign-off; hardware gate; operable foundation | Formateur signs in and creates a subject on deployed services |
| 2 | 04–07 | Curriculum baseline; amendments/enrichment; AI run infrastructure (mock-first); retrieval index | Approved baseline + in-scope retrieval only (mock-provider test) |
| 3 | 08–12 | Plan approval; lesson/demo; TP; formative activities; publish/unlock | Approved artefacts → immutable release → unlock |
| 4 | 13–15 | Cohorts & deliveries; evidence & grades; support board | Deterministic statuses with configurable rules |
| 5 | 16–17 | Learner workspace; Socratic tutor | Full learner loop with zero unauthorized access |
| 6 | 18–19 | Retention & deletion; hardening & go/no-go | Documented expand / revise / stop decision |

- **19 tickets, 6 phases, 6 gates.** The old 30-feature count is retired — ticket files carry the acceptance criteria now.
- Phases 3 and 4 overlap in calendar time (13–14 run parallel with 08–12); the phase numbering reflects the critical path, not strict chronology.
