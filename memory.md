# Memory — Ticket 01: Pilot scope & privacy sign-off (via /architect)

Last updated: 2026-11-11

## What was built

- **Architect session for ticket 01** → decisions aligned with the developer → approved implementation plan.
- **Three pilot records created in `.scratch/pedagogical-ai-copilot/pilot/`:**
  - `pilot-scope-signoff.md` — scope table (module Maintenance informatique + one cohort confirmed; duration/séances ⏳ pending documents), D-item dispositions, two sign-off blocks (Formateur + authority), pending-items register P-1/P-2/P-3.
  - `privacy-retention-policy.md` v1.0 — **approved** with values: submissions / tutor conversations / evidence → cohort end + 12 months; curriculum + packs → until module deletion; audit log 5 years; backup expiry 3 months; access/rectification response 15 days. These are the ticket-18 configuration source, never hard-coded.
  - `learner-notice.md` — approved French notice for Apprenants; displayed at ticket-16 activation; tutor line applies at ticket-17.
- **Tracker updates** (`context/09-progress-tracker.md`): ticket 01 → 🔄 with done/pending Steps checklist; 5 new Decision Register entries; INPDP open item in Notes.
- **Ticket file** (`issues/01-confirm-scope-and-privacy.md`): status → `in-progress — 4/6 criteria met`; met boxes ticked with dates.

## Decisions made

- **Ticket 01 is staged, not faked:** only authority-independent work was done now; document-dependent confirmations stay honestly pending.
- **The project lead acts as the centre's responsible authority in practice** — recorded explicitly in the policy and sign-off doc (not a §18.2 default, and not a legal conclusion).
- **D-item split (approved):** D-01 confirmed · D-02 confirmed · D-05 confirmed in part (module yes; duration + first 3 séances pending docs) · D-06 approach confirmed, criterion values pending the real Guide d'Évaluation.
- **Sequencing relaxation:** tickets 02 and 03 may start while ticket 01's P-1–P-3 stay open; ticket 01 closes at ticket-04 document upload. "No implementation on unconfirmed retention/thresholds" is unaffected (retention confirmed; thresholds gated to ticket 15).
- **Pilot records location:** `.scratch/pedagogical-ai-copilot/pilot/` until ticket 03 establishes the monorepo, then move to `docs/`.

## Problems solved

- Ticket 01's "Blocked by: None" was materially false (needs official documents + a responsible authority). Resolved by staging with a named completion path instead of a premature sign-off.
- The old spec2 retention proposal (cohort + 12 months) could not silently become behaviour — now adopted as an explicit institutional decision via the approved policy, and recorded as configuration for ticket 18.

## Current state

- **Ticket 01: 4/6 criteria met.** Partial: scope sign-off (duration + séances). Pending: Guide d'Évaluation criteria. All gated on the official documents (arrive at ticket-04 upload).
- **Open compliance item:** INPDP declaration/authorization check + legal retention of training results — to confirm with the centre's administration before go-live (policy §10, tracker Notes).
- **Name placeholders `[À compléter]`** in 4 sign-off spots await the developer's name/role.
- Documentation sprint item **08-ui-registry.md audit/rewrite** still pending. Nothing blocked.

## Next session starts with

1. Run `/remember restore`, check tracker Current Position.
2. Pick next work: **ticket 02** (hardware gate) or **ticket 03** (foundation) — both unblocked — or the **08-ui-registry audit** (documentation sprint).
3. If the developer gives their name/role → fill the 4 `[À compléter]` placeholders in the pilot records (one edit pass).

## Open questions

- Does the pilot's processing require an INPDP declaration/authorization? (developer confirms with centre administration)
- Do training results carry a legal retention obligation beyond the approved 12-months-after-cohort value?
- When do the official documents (PDM, Guide Pédagogique, Guide d'Évaluation) become available? (drives P-1/P-2/P-3 closure)
