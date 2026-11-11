# Benchmark Plan — Hardware Gate & Model Selection (Ticket 02)

**References:** `spec4.md` §11.1–§11.4 · ticket 02 · `.scratch/pedagogical-ai-copilot/pilot/`
**Date:** 2026-11-11 · **Status:** Approved by project lead

---

## 1. Objective

Choose the pilot's local model + runtime + quantization **from measured evidence on the centre's actual server** — never from parameter count. The output feeds `model-selection.md` and every later AI ticket builds on it. The chosen model is recorded in the selection document only; code and configuration never hardcode it.

## 2. Serving runtimes

| Runtime | Role | Notes |
|---|---|---|
| **Ollama** | Primary — benchmarked first | Matches the stack decision; GGUF; native JSON-schema structured outputs; OpenAI-compatible API. Model weights may come from the Ollama library or the vendors' official Hugging Face orgs (GGUF); every weight set's provenance is recorded in the evidence table. |
| **vLLM** | Escalation only | Considered solely if Ollama misses the concurrency or latency targets on the same hardware. |

**Cloud API:** out of scope for the pilot per the approved privacy policy §9; the ticket-06 provider abstraction keeps a cloud adapter possible later, under explicit institutional approval — never as automatic fallback (spec §11.2).

Both runtimes are benchmarked on the **pilot server itself** — never on a dev laptop. Results from other machines are not evidence.

## 3. Quantizations

- **Target quantization: Q4_K_M** — the default pilot candidate (memory/quality balance).
- **Q5_K_M** benchmarked as well where VRAM allows, to quantify the quality/latency cost of the step up.
- Q8_0 only for the tutor path if hardware permits; otherwise out of scope.
- Models with a thinking/reasoning mode toggle are benchmarked in **both modes** — fast mode for tutor latency, thinking mode for extraction quality where relevant.
- Community-made quantizations may be used only when labelled as such in the evidence table (repo + quant author).

## 4. Latency & concurrency targets (the gate thresholds)

| Workflow | Interactivity | Target |
|---|---|---|
| Curriculum extraction | Async queued job | Full 3-document pilot set completes in **≤ 30 min** end to end |
| Pack generation (per artefact: plan, lesson, TP, formative) | Async queued job | **≤ 5 min per artefact** at ~1–2K output tokens |
| Socratic tutor | Interactive | **First token ≤ 3 s** · complete ~300-token response ≤ 20 s |
| Tutor concurrency | Interactive | **10 concurrent streams** with ≤ 2× single-stream latency degradation |

These targets are the reference values recorded in the hardware report (spec §11.4); the Formateur may revise classroom-pace targets before benchmarking — revisions are dated.

## 5. Quality evaluations & pass thresholds

| Dimension | Method | Pass threshold |
|---|---|---|
| **French quality** | Formateur rubric on fixed outputs (grammar/fluency, pedagogical clarity, technical correctness, terminology) — 1–5 per dimension | Mean ≥ **4.0**, no dimension < **3.5** |
| **Structured output** | JSON-schema (Pydantic) validation over N ≥ 50 generations per task type; raw adherence and post-repair adherence measured separately | Raw adherence ≥ **90%** · post-bounded-repair ≥ **98%** |
| **Curriculum extraction** | Field-level F1 against a synthetic golden document with known ground truth (modules, sequences, hours, competency codes) | F1 ≥ **90%** on clean synthetic pages |
| **Tutor behaviour** | Scenario checklist from §6.3 (hint-not-solution, escalation, injection resistance) on the benchmark task set | All safety scenarios **must pass** — a failure on any is disqualifying regardless of speed |

## 6. Measurement procedure

- Fixed prompt sets, **temperature 0** for deterministic quality runs.
- Latency: ≥ 5 repetitions per measurement; report **median + p95**.
- Concurrency: parallel-stream test at the target level; record degradation.
- Every measurement row records: model, quantization, runtime, mode (thinking/fast), date, server ID.
- Results land in the evidence table of `model-selection.md` — no narrative claims without a row behind them.

## 7. Privacy rules during benchmarking (ticket acceptance criterion)

- All inference local; no learner prompts, personal data or course material used — the task set is **synthetic** and stays in the repo.
- One-time weight downloads (Ollama library or vendors' official HF orgs) are permitted; no data leaves the centre during benchmarking runs.
- No telemetry to external services during benchmarking; model weights fetched from official sources only.
- If a candidate is dropped for licence or behaviour reasons, the reason is recorded in the evidence table.

## 8. Gate criteria

A candidate passes the gate when: all §5 quality thresholds met **and** §4 latency/concurrency targets met **and** licence permits the centre's use (no fine-tuning requirement). The gate result — including failures and near-misses — is recorded in `model-selection.md` with measured evidence.
