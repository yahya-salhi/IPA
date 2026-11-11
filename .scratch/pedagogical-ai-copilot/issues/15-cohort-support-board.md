# 15 — Explainable cohort support board

**What to build:** The Formateur's cohort board (Journey E). Deterministic, configurable rules compute per learner and competency status: Progressing, Needs review, Support recommended, Not enough evidence, and provisional Ready for next séance. Rules are configured against the actual Guide d'Évaluation criteria confirmed in ticket 01; the 80/50 bands are usable only as temporary defaults, and required TP criteria apply criterion-level pass/fail. Each recommendation shows its evidence, source dates, competency, configured thresholds and uncertainty; nothing labels a learner permanently. AI explains patterns and uncertainty in plain language but cannot assign the status. Overrides record actor, timestamp and optional reason.

**Blocked by:** 06 — AI run infrastructure on the local model; 14 — Competency evidence and official grades.

**Status:** ready-for-agent

- [ ] Status is computed deterministically from recorded evidence and configured rules; the rule version is stored alongside the computed status.
- [ ] Thresholds are configurable; the 80/50 bands operate only as temporary defaults pending Guide d'Évaluation criterion-level configuration.
- [ ] Failure of a required TP criterion is representable at criterion level.
- [ ] Each recommendation displays contributing evidence, source dates, competency, thresholds and uncertainty; insufficient evidence shows as Not enough evidence, not failure.
- [ ] The AI explanation is grounded in recorded evidence, clearly separated from the deterministic status, and cannot change learner status.
- [ ] Readiness is provisional and never unlocks a séance automatically.
- [ ] Overrides record actor, timestamp and optional reason, with audit history visible.
- [ ] Tutor message volume alone is never treated as evidence of lack of understanding.
