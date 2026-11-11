# 09 — Lesson and demonstration artefacts from the approved plan

**What to build:** Once the plan is approved, the workflow generates separate, independently reviewable artefacts: lesson content (objectives, motivating professional context, sections with explanations and level-appropriate examples, summary, key vocabulary) and a demonstration plan with instructor script. Instructor notes are stored separately from learner-facing material. Official claims carry source references; unsupported claims are flagged. The Formateur can regenerate one section without overwriting other reviewed sections.

**Blocked by:** 08 — Generate and approve a pedagogical plan for a séance.

**Status:** ready-for-agent

- [ ] Lesson and demonstration artefacts are generated as separate versioned artefacts, each with its own review state.
- [ ] Instructor notes are stored separately from learner-facing content — never as a hidden property inside a learner-facing payload.
- [ ] Official-alignment claims include source references; unsupported claims are flagged for instructor review.
- [ ] Each section can be regenerated independently; reviewed sections are not overwritten.
- [ ] Content is validated for required fields, controlled values and audience separation; quality flags (unsupported claims, missing references) surface before approval.
- [ ] Artefact provenance records the AI run, curriculum version and source manifest.
