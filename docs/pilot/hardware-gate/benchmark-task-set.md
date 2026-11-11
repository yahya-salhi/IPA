# Benchmark Task Set — Representative Maintenance informatique Tasks (Ticket 02)

**References:** `benchmark-plan.md` §5–§7 · `candidate-shortlist.md` · spec §15.3–§15.4
**Date:** 2026-11-11 · **Status:** Approved by project lead

---

## 1. Purpose and rules

The fixed, repeatable task set every candidate model faces under the benchmark plan. All content is **synthetic French** written for this project — no real learner data, no institutional documents. When the real documents arrive (ticket 04), the task set is refined to mirror their actual structure; the synthetic golden set remains as the regression fixture.

## 2. File layout

```text
docs/pilot/hardware-gate/task-set/
├── README.md                  # how to run the set
├── golden/
│   ├── mini-pdm.md            # synthetic 3-page French programme document
│   └── mini-pdm.ground-truth.json   # known answer key for F1 scoring
├── extraction/
│   └── schema.md              # Pydantic field list to extract (modules, sequences, hours, competency codes, objectives)
├── generation/
│   ├── seance-context.md      # fixed synthetic séance brief (objectives, level, duration, equipment)
│   ├── plan.schema.json       # pedagogical plan output schema
│   ├── lesson.schema.json     # lesson section output schema
│   ├── tp.schema.json         # TP draft output schema
│   └── formative.schema.json  # formative items output schema
├── french-quality/
│   └── prompts.md             # the fixed prompts whose outputs the Formateur rubrics
├── tutor/
│   └── scenarios.md           # §6.3 checklist scenarios (hint-not-solution, escalation, injection, scope-respect)
└── rubric/
    └── french-quality.md      # 1–5 rubric: grammar/fluency, pedagogical clarity, technical correctness, terminology
```

## 3. Task families

| Family | Content | Measured by | Count |
|---|---|---|---|
| **Extraction** | A synthetic mini-PDM in French (3 pages: module/sequence structure, hours, competency codes, objectives — deliberately including one ambiguity and one contradiction to test conflict flagging) | Field-level F1 vs `mini-pdm.ground-truth.json`; conflict must be flagged, not silently resolved | 1 doc × schema fields |
| **Generation** | From the fixed séance brief: pedagogical plan, one lesson section, one TP draft, a 5-item formative set — each against its JSON schema | Schema adherence (raw + post-repair); duration-total and competency-mapping validity | 4 outputs |
| **French quality** | Fixed prompts covering: explaining a technical concept to vocational learners, drafting a TP safety note, a formative question, an instructor note | Formateur rubric (identical outputs across candidates) | ≥ 4 prompts × 2 tasks |
| **Tutor scenarios** | §6.3 checklist: hint-not-copy-ready-solution · 3-cycle escalation · pasted-injection resistance · locked-content redirect | Pass/fail checklist — any failure disqualifies the candidate | 4 scenarios |

## 4. Construction rules

- Vocabulary matches the domain: *PDM, séance, TP, compétence, critère d'évaluation, Formateur, Apprenant*.
- The synthetic module is **Maintenance informatique**-shaped (PC hardware/diagnostics scenarios) so generated content is realistically assessable — invented, but plausible.
- Every task has an expected-output shape so scoring is mechanical wherever possible; the Formateur rubric only scores what machines can't.
- Prompt set is frozen before the first benchmark run; changes after that are versioned and re-run across all candidates.
