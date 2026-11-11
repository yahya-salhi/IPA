# Hardware Report — Centre's Inference Server (Ticket 02)

**References:** `benchmark-plan.md` §4 · `spec4.md` §11.4 · ticket 02
**Date measured:** ____________ · **Measured by:** ____________ · **Server ID / location:** ____________
**Status:** Template — to fill **on the pilot server itself**; numbers from any other machine are not evidence.

---

## 1. CPU

| Field | Value |
|---|---|
| Model | |
| Physical cores / threads | |
| Base / boost clock | |
| Notes (virtualization? shared with other services?) | |

## 2. Memory

| Field | Value |
|---|---|
| Installed RAM | |
| RAM used by OS + other services at idle | |
| **RAM available to inference** (installed − idle usage − headroom) | |

## 3. GPU

| Field | Value |
|---|---|
| Model | |
| VRAM total | |
| VRAM free after OS/desktop | |
| CUDA/ROCm support status | |

*(If no GPU: record "none — CPU inference only"; the benchmark plan's Tier S applies.)*

## 4. Storage

| Field | Value |
|---|---|
| Drive holding model weights (type: SSD/HDD/NVMe) | |
| Free capacity | |
| Sequential read speed (measured, e.g. `winsat disk` or CrystalDiskMark) | |
| Drive holding PostgreSQL/Redis volumes | |

## 5. Expected load (from the Formateur's teaching reality)

| Field | Value |
|---|---|
| Cohort size (drives tutor concurrency) | |
| Typical number of learners using the tutor simultaneously | |
| Formateur generation runs overlapping with tutor activity (yes/no, typical) | |
| Acceptable classroom pace — tutor first-token wait (Formateur's answer) | |
| Acceptable wait — pack generation per artefact (Formateur's answer) | |

## 6. Software baseline

| Field | Value |
|---|---|
| OS version | |
| Docker availability (Docker Desktop / native) | |
| Ollama version installed (or to install) | |
| Internet access for one-time weight download (yes/no — if no, transfer path) | |
| Existing services sharing the machine | |

## 7. Derived capacity estimate (filled after §1–§6)

| Field | Value |
|---|---|
| Largest plausible model tier from `candidate-shortlist.md` (S/M/L) | |
| Quantization that fits (Q4_K_M / Q5_K_M / Q8_0) with reasoning | |
| Whether tutor concurrency target (10 streams) looks feasible on this machine | |

## 8. Conclusions feeding `model-selection.md`

- Which tiers are benchmarked (pruned shortlist): ____________
- Targets from benchmark-plan §4 confirmed against §5 classroom-pace answers: yes / adjusted (note): ____________

---

*Rule: every value above is measured on this machine — no assumptions, no spec-sheet numbers where a measurement is possible.*
