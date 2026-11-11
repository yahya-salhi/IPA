# Model Selection — Decision Record (Ticket 02)

**References:** `benchmark-plan.md` · `candidate-shortlist.md` · `hardware-report.md` · spec §11
**Date decided:** ____________ · **Decided by:** ____________
**Status:** Skeleton — empty until measurements exist. A selection without rows in the evidence table is invalid.

---

## 1. Evidence table (fill during benchmarking)

| # | Model | Quant | Runtime | Mode | French quality (rubric) | Structured raw/repair | Extraction F1 | Tutor scenarios | Latency med/p95 (per workflow) | Concurrency result | Licence (text + date) | Provenance | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | | | | | | | | | | | | | |

## 2. Gate checklist (per candidate)

| Criterion | Candidate ____ | Candidate ____ |
|---|---|---|
| French rubric: mean ≥ 4.0, no dimension < 3.5 | ☐ | ☐ |
| Structured output: raw ≥ 90% · post-repair ≥ 98% | ☐ | ☐ |
| Extraction F1 ≥ 90% | ☐ | ☐ |
| Tutor §6.3 scenarios: all pass | ☐ | ☐ |
| Extraction set ≤ 30 min · pack artefact ≤ 5 min | ☐ | ☐ |
| Tutor first token ≤ 3 s · response ≤ 20 s | ☐ | ☐ |
| 10 concurrent streams ≤ 2× degradation | ☐ | ☐ |
| Licence permits centre's use; no fine-tuning | ☐ | ☐ |

## 3. Decision

- **Selected model:** ____________
- **Quantization:** ____________ · **Runtime:** ____________ · **Mode policy (thinking/fast per workflow):** ____________
- **Embedding model:** ____________
- **Why — with reference to evidence rows:** ____________
- **Near-misses / rejected candidates and reasons:** ____________
- **Where the model name lives:** this document and the versioned configuration store only — **never hardcoded in code**; the provider adapter reads it from configuration (ticket 06).

## 4. What this unlocks

- Ticket 06 (AI run infrastructure) implements the provider adapter against this selection.
- The mocked-provider tests (build-plan principle 2) stay independent of this choice — no live model needed for deterministic verification.
- Re-selection procedure: if the hardware changes or a candidate later beats the record, re-run the affected benchmarks and append a dated revision — never overwrite rows.
