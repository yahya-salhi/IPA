# 14 — Competency evidence and official grades

**What to build:** Evidence with provenance (Journey C, steps 3–7). Instructor-entered results, confirmed grades and observations become competency evidence records traceable to learner, cohort, competency, evidence type, source, date, assessor and related delivery/assessment. The system explicitly distinguishes not assessed / not enough evidence / evidence indicates not yet meeting criteria / criteria met / Formateur override. The learner profile shows a competency timeline with criteria and supporting evidence — never a single opaque percentage. Learner submissions (once ticket 16 exists) flow into the same review flow.

**Blocked by:** 13 — Cohorts, learners, and session deliveries with attendance.

**Status:** ready-for-agent

- [ ] Evidence records store learner, cohort, competency, evidence type, source, date, assessor, related delivery/assessment, result where applicable, review state, notes and provenance/version identifiers.
- [ ] Not assessed, not enough evidence, not yet meeting, criteria met, and Formateur override are distinct states; missing evidence is never classified as failure.
- [ ] The Formateur can enter or confirm official grades; grade status, reviewer and review time are recorded.
- [ ] Assessment review and grade confirmation are Formateur-only; AI never assigns official grades.
- [ ] The learner view shows competencies with criteria, underlying evidence and dates — not a single global score without displayed evidence.
- [ ] Evidence timelines query efficiently by learner, competency and date; cross-cohort access is denied.
