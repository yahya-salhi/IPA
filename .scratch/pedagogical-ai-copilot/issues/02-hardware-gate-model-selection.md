# 02 — Hardware gate and local model selection

**What to build:** The centre's actual inference capacity is measured and a local model is chosen from evidence, not parameter count. The server's CPU, RAM available to inference, GPU/VRAM, storage, expected concurrent requests and acceptable response times are recorded. Candidate open-weight models are benchmarked at the target quantization and serving runtime on representative Maintenance informatique tasks, evaluating French language quality, structured-output capability, context window, latency and concurrency. The output is a hardware report plus a documented model + runtime + licence decision that every later AI ticket builds on.

**Blocked by:** 01 — Confirm pilot scope and privacy/retention rules.

**Status:** in-progress — prep complete (5/5 documents in `docs/pilot/hardware-gate/`); measurement, benchmarks and licence verification wait for server access

- [ ] Hardware report records CPU/cores, RAM available after OS/services, GPU model and VRAM (if any), storage capacity/speed, expected concurrent requests, and acceptable latency for extraction, generation and tutor interaction. *(Template ready — to fill on the pilot server itself)*
- [ ] Candidate models are benchmarked with the target quantization and serving runtime on representative pilot tasks, measuring French quality, structured output, latency and concurrency. *(Shortlist + task set + thresholds ready — runs need server access)*
- [ ] The selected model's licence permits the centre's use; fine-tuning is explicitly out of scope. *(Pre-screen done in the shortlist; official verification at benchmark time)*
- [ ] The selection is documented with measured evidence; no model is specified from parameter count alone. *(Decision skeleton ready — evidence table + gate checklist)*
- [ ] No learner prompts, personal data or course material are sent to external services during benchmarking. *(Rule fixed in benchmark plan §7 — holds during execution; task set is synthetic)*
