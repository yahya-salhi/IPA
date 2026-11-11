# 19 — Pilot hardening and go/no-go review

**What to build:** Prove the pilot holds up and decide what's next. A second cohort is validated without data mixing; local-model concurrency and performance are measured under realistic load; a backup/restore drill is run; the pilot metrics are collected and reviewed — median Formateur editing time per séance pack against the 15-minute goal, upload-to-approval time, generation and schema-failure rates, source-reference validity, correction rates, TP feasibility catches, support recommendations reviewed/overridden, AI latency and resource consumption, and unauthorized-access incidents (target zero). The outcome is an evidence-based expand/revise/stop decision.

**Blocked by:** 15 — Explainable cohort support board; 17 — Scoped Socratic tutor (gated); 18 — Retention and deletion per the confirmed policy.

**Status:** ready-for-agent

- [ ] A second cohort completes the full workflow with no evidence or authorization mixing between cohorts.
- [ ] Local-model concurrency and latency are measured under realistic simultaneous use.
- [ ] A backup/restore drill is performed and documented.
- [ ] Pilot metrics are collected per §16.2, including median editing time per pack (measured, not assumed) and unauthorized-access incidents at zero.
- [ ] Generated-output pedagogical quality is reviewed against the instructor-approved evaluation set (curriculum alignment, Guide d'Évaluation alignment, technical correctness, level appropriateness, feasibility, safety, source traceability).
- [ ] A documented go/no-go decision records expand, revise, or stop with reasons.
