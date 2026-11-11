# Candidate Shortlist — Models to Benchmark (Ticket 02)

**References:** `benchmark-plan.md` · `spec4.md` §11 · ticket 02
**Date:** 2026-11-11 · **Status:** Approved by project lead

---

## 1. Status of this document

A **shortlist, not a selection**. Nothing here is chosen until measured evidence lands in `model-selection.md` per the benchmark plan's gate criteria. Candidates are pruned after the hardware report: only models that fit the measured hardware in the target quantization are actually benchmarked.

## 2. Tier S — CPU-only or ≤ 8 GB VRAM (8–16 GB RAM)

| Candidate | Size | Context | Licence (pre-screen) | Why included |
|---|---|---|---|---|
| **Qwen3.5-4B** | ~4.7B | 262K | Apache 2.0 | Multilingual (119+ languages), native function calling, multimodal; strong per-size |
| **Gemma 4 E4B** | ~4.5B effective | 128K | Apache 2.0 *(verify — Gemma terms historically custom)* | Built for laptop-class hardware; text+image+audio; native function calling |
| **Phi-4-Mini** | ~3.8B | ~12K | MIT | Strong reasoning per size; MIT is clean — but context window is small, noted as a likely limitation for pack generation |

## 3. Tier M — 16–32 GB RAM and/or 8–12 GB VRAM

| Candidate | Size | Context | Licence (pre-screen) | Why included |
|---|---|---|---|---|
| **Qwen3.5-9B** | ~9.7B | 262K | Apache 2.0 | The all-round candidate: multilingual, structured output, long context |
| **Gemma 4 12B** | 12B | 256K | Apache 2.0 *(verify)* | Google reports 77.2% MMLU-Pro; native function calling; multimodal |
| **Ministral 3 8B** | 8B | 128K+ | Mistral terms *(verify)* | French vendor — strong French; native function calling + JSON output |
| **Phi-4** | 14B | ~12K | MIT | Reasoning strength at 14B; small context window is the trade-off |

## 4. Tier L — 24 GB+ VRAM or 64 GB RAM

| Candidate | Size | Context | Licence (pre-screen) | Why included |
|---|---|---|---|---|
| **Qwen3.6-35B-A3B** | 35B MoE, ~3B active | 262K | Apache 2.0 | Quality of a 35B at the speed/cost of 3B active — the efficiency pick if the hardware allows |
| **Qwen3.6-27B** | 27B | 262K | Apache 2.0 | Dense quality step-up |
| **Ministral 3 14B** | 14B | 128K+ | Mistral terms *(verify)* | Mistral positions it against its own 24B Small — strong French |
| **Gemma 4 31B** | 31B | 256K | Apache 2.0 *(verify)* | Largest Gemma tier, if VRAM allows |

## 5. Embedding-model candidates (feeds ticket 07 — `embed_documents`)

| Candidate | Licence (pre-screen) | Why included |
|---|---|---|
| **bge-m3** | MIT | Strong multilingual retrieval, 8K context, dense+sparse+multi-vector |
| **multilingual-e5-large** | MIT | Established French/multilingual retrieval baseline |
| **nomic-embed-text** | Apache 2.0 | Long context, fast, common in local stacks |

Measured on: French retrieval quality against ticket 07's known-corpus test set + indexing throughput. Runs on CPU — VRAM not required.

## 6. Licence pre-screen rules

- **Excluded:** any non-commercial or research-only licence (e.g. CC-BY-NC), any licence forbidding the centre's use, any requirement of fine-tuning rights we don't need.
- **To verify at benchmark time:** exact licence text + date recorded per candidate in the evidence table — pre-screen labels here are provisional.
- **Llama-family:** usable but with community licence terms; kept off the shortlist for now on size, not licence.

## 7. French-capability note

French quality is **measured** by the §5 rubric, not assumed from vendor nationality — but every tier includes at least one French-strong vendor (Mistral) and one broad-multilingual family (Qwen) so a tier is never single-vendor.
