# Progress Tracker

Update this file after every completed feature. Any AI agent reading this should immediately know what is done, what is in progress, and what is next.

---

## Current Position

- **✅ Done:** documentation sprint — spec4 adopted; 19 tickets written; context files 01–07 rewritten; `AGENTS.md` rewritten; this tracker rebuilt
- **🔄 In progress:** — (nothing currently active)
- **⬜ Next (either may start):** ticket **01 — Confirm pilot scope and privacy/retention rules** · documentation sprint item **08-ui-registry.md audit/rewrite**
- **⛔ Blocked:** — (nothing)

*Last updated: 2026-11-11*

---

## Status Vocabulary & Tracking Rules

Tickets: ✅ Done · 🔄 In progress · ⬜ Not started · ⛔ Blocked
Gates: ⬜ Not reached · 🔄 In progress · ✅ Passed (date + evidence required)

- A ticket stays **one line** until work starts. When it moves to 🔄, expand it with a **Steps** checklist derived from its acceptance criteria in implementation order, and keep it updated live.
- The Current Position block must always match the detail below — update both together.

---

## Phase 1 — Scope, Hardware & Foundation (tickets 01–03)

**Goal:** operating assumptions confirmed; capacity measured and model chosen from evidence; an operable monorepo with auth. *(02 ∥ 03 run in parallel after 01.)*

- ⬜ **01 · Pilot scope & privacy sign-off**
- ⬜ **02 · Hardware gate & model selection** *(parallel with 03)*
- ⬜ **03 · Local foundation**

**🚦 Gate 1 — ⬜ Not reached**
Criteria: Formateur signs in through the real UI and creates a subject on Docker-deployed services; unauthorized access rejected; restore demonstrated.
Evidence: —

---

## Phase 2 — Curriculum Baseline & AI Infrastructure (tickets 04–07)

**Goal:** approved versioned curriculum baseline; async run infrastructure; authorized retrieval. *(06 runs parallel with 04–05.)*

- ⬜ **04 · Import & approve curriculum**
- ⬜ **05 · Amendments & version progression**
- ⬜ **06 · AI run infrastructure** *(parallel with 04–05)*
- ⬜ **07 · Grounded retrieval & index**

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
- ⬜ `08-ui-registry.md` — audit for staleness, then rewrite (must absorb §6 AI-draft grammar + §11 accent restraint from `07-ui-rules.md`)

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
| `context/08-ui-registry.md` | ⚠️ Stale — pending audit/rewrite |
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

---

## Notes

- *(free-form observations, pitfalls, environment quirks — newest last)*
