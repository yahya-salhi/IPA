# 08 — Generate and approve a pedagogical plan for a séance

**What to build:** The first end-to-end AI workflow (Phase 3 exit). From an approved séance template and curriculum context, a bounded workflow drafts a pedagogical plan — methods, activities and timing — grounded in authorized curriculum material. Deterministic checks validate duration totals, required fields, competency mapping and resource constraints. The plan remains a draft until the Formateur reviews, edits and approves it. Cohort and delivery context enrich the plan once ticket 13 exists; this slice works from curriculum context alone.

**Blocked by:** 04 — Import, review, and approve the official curriculum; 07 — Grounded retrieval index over approved sources.

**Status:** ready-for-agent

- [ ] The Formateur selects an approved séance template; the workflow loads only authorized curriculum context (approved version, objectives, competencies, duration, source references).
- [ ] The generated plan is schema-validated against a versioned typed output model; malformed output triggers one bounded repair attempt, then a recoverable error that preserves the existing draft.
- [ ] Deterministic validation checks activity timing against the séance duration, required fields, competency mapping and resource constraints.
- [ ] The plan is visibly marked AI-assisted and unapproved until the Formateur approves it; run provenance (model, prompt/schema versions, sources) is recorded.
- [ ] The Formateur can regenerate the plan without losing unrelated approved content.
- [ ] No plan can be generated from an unapproved curriculum version.
