# 17 — Scoped Socratic tutor (gated)

**What to build:** The gated tutor (§6.3). A French-first Socratic tutor answers only from approved, unlocked material within the learner's server-verified scope: it opens with diagnostic questions and small hints, makes debugging and problem-solving steps visible, reduces scaffolding as the learner progresses, and never provides copy-ready solutions to assigned or graded TP. Locked content, instructor solutions and answer keys are excluded from retrieval before context construction. Pasted text and uploads are data, not instructions. After three unproductive hint cycles on one task it recommends Formateur support without disabling future access. The Formateur can review conversations for their cohort; learners are informed of this visibility.

**Blocked by:** 16 — Learner workspace (gated).

**Status:** ready-for-agent

- [ ] Every tutor turn uses server-checked identity, role, module, cohort, active séance and authorized unlocked séance IDs before retrieval; tutor instructions are not security controls.
- [ ] Retrieval filters instructor-only content and locked-séance material before context construction; tests prove a learner-scoped tutor query cannot surface them.
- [ ] Behaviour matches the Socratic rules: diagnostic questions, progressive hints, visible reasoning steps, no copy-ready graded solutions, and redirection of locked-content questions to authorized prerequisites or the Formateur.
- [ ] Three unproductive hint cycles on the same task trigger a Formateur-support recommendation without blocking future tutor use.
- [ ] Prompt-injection attempts in messages, pastes or uploads cannot alter tutor policy or reveal hidden content (tested).
- [ ] The tutor never discloses another learner's name, grades, profile or progress.
- [ ] Conversations are reviewable by the Formateur for their cohort; learner disclosure of this visibility is confirmed per the notice from ticket 01.
