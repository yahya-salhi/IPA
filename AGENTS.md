---
description: Intelligent Pedagogical Assistant (IPA) — agent instructions. spec4.md is the single source of truth.
globs: *
alwaysApply: true
---

# Intelligent Pedagogical Assistant (IPA)

A local-first, French-first AI-assisted teaching platform for vocational training centres: the Formateur reviews and approves AI-drafted curriculum, plans and séance packs; learners only ever see approved, explicitly unlocked material.

## Source of Truth & Ticket Workflow

- **`spec4.md`** (`.scratch/pedagogical-ai-copilot/spec4.md`) is the single product & engineering source of truth. When any document disagrees with spec4, **spec4 wins**.
- Work is organized as **19 tickets** in `.scratch/pedagogical-ai-copilot/issues/`. Work exactly **one ticket at a time**, respect its `Blocked by` edge, and verify its acceptance criteria before moving on. Phase order and gates live in `context/05-build-plan.md`.

## Read Before Anything Else

Read in this exact order before any implementation:

1. `.scratch/pedagogical-ai-copilot/spec4.md`
2. `context/01-project-overview.md`
3. `context/02-architecture.md`
4. `context/05-build-plan.md` — phases, gates, current position
5. `context/03-code-standards.md`
6. `context/04-library-docs.md`
7. `context/06-ui-tokens.md`
8. `context/07-ui-rules.md`
9. `context/08-ui-registry.md`
10. `context/09-progress-tracker.md` — always current: done / in progress / next
11. The current ticket file in `.scratch/pedagogical-ai-copilot/issues/`

## Tech Stack Snapshot (do not assume otherwise)

| Layer | Technology |
| --- | --- |
| Frontend | React + Vite (`apps/web`), TanStack Query v5 (object syntax), React Hook Form + Zod, Tailwind CSS **v4** |
| Application API | Node.js + Express (`services/api`), Zod edge validation, `jose` sessions, `bcryptjs` |
| AI engine | Python + FastAPI + LangGraph (`services/ai-engine`), Pydantic v2 contracts |
| Database | PostgreSQL + pgvector, Drizzle ORM + `postgres.js` (TS side) |
| Jobs | Redis + BullMQ workers |
| Inference | Ollama (local) — **the model is chosen in ticket 02 and never named in code or docs** |
| Deployment | Docker Compose on the centre's Windows Server/LAN |

- **No Next.js. No InsForge. No BaaS or cloud services.** Ignore any stale reference to `node_modules/next/dist/docs` or InsForge SDK docs — they belong to a previous project.
- Document parsing (PDF/DOCX/XLSX) lives in the Python engine (`pdfplumber` / `python-docx` / `openpyxl`) — never on the Node side.
- Long-running AI work is queued (`202` + run ID + polling), never executed inside a request.

## Rules That Never Change

- `spec4.md` wins over every other document, including the context files.
- Never hardcode hex values or raw Tailwind colors — token classes only (`context/06-ui-tokens.md`).
- Never hardcode model names, status thresholds (the 80/50 bands are temporary defaults only), or retention periods — they are configured, not coded.
- Instructor-only content (TP solutions, answer keys, rubrics) never enters learner-facing payloads, tutor retrieval, search, exports or logs.
- Secrets live in `.env` (`.env.example` carries placeholders only) — never in Git, prompts, logs or frontend bundles.
- **Update `context/09-progress-tracker.md` after every completed feature** — any AI agent reading it must immediately know what is done, what is in progress, and what is next. Also update `context/08-ui-registry.md` after every new UI component.
- Before any third-party library — check for an installed skill first, then read `context/04-library-docs.md`.
- If the same problem persists after one corrective prompt — stop immediately and run `/recover`.

## Available Skills

- `/architect` — before any complex feature. Think before building.
- `/imprint` — after any new UI component. Capture patterns.
- `/review` — before demo or when something feels off.
- `/recover` — when something breaks after one failed correction.
- `/remember save` — when a feature spans multiple sessions.
- `/remember restore` — when returning after a multi-session feature.
