# 06 — AI run infrastructure on the local model

**What to build:** The plumbing every AI workflow shares. A provider interface (generate_text, generate_structured, embed_documents, health_check) is implemented for the model selected in ticket 02, with model-specific payload formats kept out of workflow logic. Long-running runs are queued with checkpoints, bounded retries, timeouts and idempotency; the API returns 202 with a run ID and status polling. Every run persists full provenance: workflow type, requesting user and authorized context, input entity/version IDs, source references, provider/model, prompt and schema versions, timing, status, warnings and failure details. A Formateur-facing AI Runs view shows history and failures. A kill switch disables AI while non-AI workflows keep working.

**Blocked by:** 02 — Hardware gate and local model selection; 03 — Local foundation: sign-in, subject creation, operable deployment.

**Status:** ready-for-agent

- [ ] The provider adapter implements the four operations against the selected local model; workflow logic contains no provider-specific payload formats.
- [ ] A run is created via API (202 + run ID), executed asynchronously with checkpoints, bounded retries and timeouts; a retry never creates duplicate artefacts.
- [ ] Run records persist workflow, requested_by, authorized context IDs, provider, model, prompt_version, schema_version, start/end timestamps, status, warnings and error details.
- [ ] Source references attached to a run resolve to stored source documents/versions; no fabricated citations.
- [ ] The AI Runs/Review Queue view lists runs, status, warnings and failures for the Formateur.
- [ ] Toggling AI off leaves authentication, curriculum, planning and delivery workflows operational.
- [ ] Contract tests run against a deterministic mocked provider; no live model is required for these tests.
