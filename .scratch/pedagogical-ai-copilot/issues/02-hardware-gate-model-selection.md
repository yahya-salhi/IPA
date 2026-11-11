# 02 — Hardware gate and local model selection

**What to build:** The centre's actual inference capacity is measured and a local model is chosen from evidence, not parameter count. The server's CPU, RAM available to inference, GPU/VRAM, storage, expected concurrent requests and acceptable response times are recorded. Candidate open-weight models are benchmarked at the target quantization and serving runtime on representative Maintenance informatique tasks, evaluating French language quality, structured-output capability, context window, latency and concurrency. The output is a hardware report plus a documented model + runtime + licence decision that every later AI ticket builds on.

**Blocked by:** 01 — Confirm pilot scope and privacy/retention rules.

**Status:** ready-for-agent

- [ ] Hardware report records CPU/cores, RAM available after OS/services, GPU model and VRAM (if any), storage capacity/speed, expected concurrent requests, and acceptable latency for extraction, generation and tutor interaction.
- [ ] Candidate models are benchmarked with the target quantization and serving runtime on representative pilot tasks, measuring French quality, structured output, latency and concurrency.
- [ ] The selected model's licence permits the centre's use; fine-tuning is explicitly out of scope.
- [ ] The selection is documented with measured evidence; no model is specified from parameter count alone.
- [ ] No learner prompts, personal data or course material are sent to external services during benchmarking.
