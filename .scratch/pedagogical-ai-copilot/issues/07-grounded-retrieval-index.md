# 07 — Grounded retrieval index over approved sources

**What to build:** Approved source documents become retrievable knowledge. Text and tables are chunked by document structure and semantic boundaries with page/section locations preserved, embedded via the provider abstraction, and stored in pgvector with subject, curriculum version, document/version and visibility metadata. Retrieval applies authorization and visibility filters before generation, combines keyword search where useful, and validates returned source IDs against the retrieved set. Instructor-only chunks are provably excluded from learner-scope retrieval.

**Blocked by:** 04 — Import, review, and approve the official curriculum; 06 — AI run infrastructure on the local model.

**Status:** ready-for-agent

- [ ] Chunking preserves page/sheet/section references; indexing is marked complete only after successful validation.
- [ ] Chunks and embeddings carry subject, curriculum version, document/version and visibility metadata; re-embedding occurs when the embedding model or dimensions change.
- [ ] Permissions are filtered before retrieval, never after generation; unrelated subjects or cohorts are never mixed; official sources are preferred for official programme claims.
- [ ] A known-corpus retrieval test set passes; returned source IDs are validated against the retrieved set.
- [ ] Instructor-only chunks (answer keys, corrections, instructor-only visibility) cannot be retrieved in a learner-scoped query — verified by tests.
- [ ] Retrieved text is treated as untrusted data, not instructions; prompt-injection resistance is tested with an injected uploaded document.
- [ ] When no relevant source exists, the system reports "source not found" instead of inventing citations.
- [ ] Approved, compatible, learner-visible enrichment is indexed with mandatory metadata: `origin` (`official` / `instructor_defined`), pinned `curriculum_version_id`, compatibility status/applicable versions, approval status, learner visibility/access scope, and source/amendment references. Provenance survives ingestion, chunking, indexing, retrieval, context assembly and citation generation.
- [ ] A known-corpus test proves claims presented as official curriculum requirements are grounded only in official-origin chunks — zero instructor-origin chunks returned for such claims — and that instructor-defined content is never cited as an official requirement.
- [ ] Retrieval enforces curriculum-version compatibility and enrichment approval status; being indexed never grants official status, and instructor-only content stays excluded from learner-scope queries.
