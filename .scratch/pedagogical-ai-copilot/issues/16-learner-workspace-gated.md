# 16 — Learner workspace (gated)

**What to build:** The gated learner surface (Journey D). Apprenants receive application-managed accounts and see only server-verified published, unlocked materials and their own profile and results. They submit formative activity responses and TP checklist work; objective items may be auto-checked only from keys held in the instructor-authorized store; open, code and drawn responses receive formative feedback against rubrics — never an official grade from AI. Every request re-checks cohort membership, publication state and séance unlock on the backend; client-supplied IDs and unlock lists are never trusted. Adversarial tests prove the boundary holds through UI, API, guessed IDs, search, exports, error messages and file URLs.

**Blocked by:** 12 — Approve, publish, unlock, and correct the séance pack; 14 — Competency evidence and official grades.

**Status:** ready-for-agent

- [ ] Learner routes derive identity from the authenticated session; a learner cannot access another learner's data by supplying an ID.
- [ ] Only published releases explicitly unlocked for the learner or their cohort are visible; locked séances return an authorization error on every channel.
- [ ] Submissions link to the delivery, learner, competency and published content version used, and flow into the Formateur review flow.
- [ ] Objective items auto-check only when the key stays in the instructor-authorized store; keys never appear in learner responses, retrieval, exports or logs.
- [ ] Open-ended, code and drawn responses receive formative feedback only; no AI-assigned official grades.
- [ ] Separate learner and instructor response models are enforced; tests prove instructor-only fields are absent from learner responses, search and exports.
- [ ] Security scenarios pass: unpublished artefact by guessed ID, locked séance via direct API, another learner's results, unauthorized export, and a stale unlock revoked mid-session.
- [ ] Learners are told what the Formateur can inspect (per the notice confirmed in ticket 01).
