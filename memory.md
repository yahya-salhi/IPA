# Memory — IPA Documentation Sprint (spec4 alignment)

Last updated: 2026-11-11

## What was built

The entire context layer for the Intelligent Pedagogical Assistant (IPA) was rewritten against `spec4.md` and the 19 approved tickets, section by section, with the developer approving every section before it was written:

- `.scratch/pedagogical-ai-copilot/issues/` — 19 tickets (01–19) replacing the old 8; old ones deleted
- `context/01-project-overview.md` (11 sections), `context/02-architecture.md` (8 sections), `context/03-code-standards.md` (15 sections, TS + Python), `context/04-library-docs.md` (10 sections), `context/05-build-plan.md` (9 sections: 19 tickets · 6 phases · 6 gates), `context/06-ui-tokens.md` (4 fixes: Vite path, threshold de-hard-coding, ticket-15 refs, 5th status tokens), `context/07-ui-rules.md` (12 sections incl. new AI-Draft Visual Grammar §6 and Accent Restraint §11)
- `context/09-progress-tracker.md` — rebuilt around the 6 phases/6 gates with "deepen-on-activation" ticket steps, Context File Currency table, and an append-only Decision Register
- `AGENTS.md` — fully de-contaminated (Job_pilot/InsForge/Next.js content removed); IPA identity, 11-step read order, Tech Stack Snapshot, Rules That Never Change (including the progress-tracker discipline)

## Decisions made

All architecture/stack decisions are logged in `context/09-progress-tracker.md` → Decision Register (do not re-derive them here). Session-level working decisions:

- Workflow: draft each section in chat as a blockquote → verify via question tool (approve / tweaks / redraft) → write to file → next. The developer expects this for every file.
- `spec4.md` (`.scratch/pedagogical-ai-copilot/spec4.md`) is the single source of truth; it wins over every other document.
- Tracker design: tickets stay one line until work starts, then expand into live Steps checklists; no session-log section (Decision Register + Current Position are enough).
- Visual identity: "evolve, don't rebrand" — semantic color roles + dark sidebar kept; AI-draft grammar and accent restraint added as rules.

## Problems solved

- Old AGENTS.md injected InsForge/Next.js instructions from a previous project (Job_pilot) — would have misdirected any agent; now countermanded explicitly ("No Next.js. No InsForge.") and all stale references removed.
- Old files had hard-coded 80/50 status thresholds, cohort+12mo retention, and Qwen/Llama model defaults — all removed; thresholds/retention are configured (ticket 01 policy + versioned rules), model chosen in ticket 02 and never named in code or docs.
- Old `instructor_only` content was embedded inside learner-facing pack payloads — now separated (referenced by ID, distinct repositories/response DTOs).
- Old auth had an insecure `SESSION_SECRET` fallback — removed; startup fails fast.
- Old build plan duplicated implementation notes that went stale — now lean slices referencing ticket files as the authoritative detail.

## Current state

- 10 of 11 docs current (see `09-progress-tracker.md` → Context File Currency): spec4, 01–07, 09, AGENTS.md.
- `context/08-ui-registry.md` is the only stale file (⚠️ flagged in the tracker).
- All 19 tickets: ⬜ Not started; all 6 gates: ⬜ Not reached. No code exists yet — nothing has been implemented.
- Nothing is blocked; ticket 01 and the 08 audit may both start at any time.

## Next session starts with

1. Read `memory.md`, then `AGENTS.md` → read order (spec4 first).
2. Audit `context/08-ui-registry.md` for staleness; rewrite it the same section-by-section way — it must absorb the AI-Draft Visual Grammar (07 §6) and Accent Restraint Rules (07 §11).
3. After writing 08, update `09-progress-tracker.md` (Documentation Sprint + Context File Currency) per the AGENTS.md rule.
4. Then the first real ticket: **01 — Confirm pilot scope and privacy/retention rules** (nothing blocks it).

## Open questions

- None blocking. Possible check when touching 08: whether old registry entries reference components/paths from the Next.js-era design that need renaming to the `apps/web` layout.
