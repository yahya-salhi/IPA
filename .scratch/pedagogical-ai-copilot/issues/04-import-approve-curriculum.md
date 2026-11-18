# 04 — Import, review, and approve the official curriculum

**What to build:** Journey A end to end. The Formateur uploads the official PDM, Guide Pédagogique and Guide d'Évaluation (PDF/DOCX/XLSX); the system validates type and size, stores the original outside the public web root, computes a hash and versions source documents. Extraction proposes modules, sequences, séance titles and durations, competency codes, objectives and evaluation criteria, each beside its page/sheet/section reference. The Formateur corrects values, resolves conflicts with documented decisions, and deterministic validation reconciles hours and competency references. Only an approved curriculum version may drive later planning or publication. This slice runs without live model calls.

**Blocked by:** 03 — Local foundation: sign-in, subject creation, operable deployment.

**Status:** in-progress

**Design references:** the approved mockups `context/designs/Studio de Curriculum pour la maintenance informatique.png` (4-step wizard, plan tree, résumé/état/actions rail), `Tableau de bord pédagogique IA.png` (Gestion du Programme) and `Tableau de bord IA pédagogique en français-2.png` (import wizard with the three documents sources). Build them with the token transcriptions and patterns in `context/08-ui-registry.md` → "Design References" — mockup colors are transcribed (traffic-light chips become neutral/cobalt-light badges; status colors stay reserved for ticket 15), and the rejected variants listed there stay rejected.

- [ ] Upload accepts PDF, DOCX and XLSX with type/size limits; originals are hashed (SHA-256), versioned, and stored outside the public web root; user filenames never become storage paths.
- [ ] Empty, scanned, malformed or unsupported pages are detected and flagged, not silently dropped.
- [ ] Extracted structure (modules, sequences, séances, hours, competencies, objectives, evaluation criteria) is shown with source references; extraction errors identify the file and affected field.
- [ ] The Formateur can correct extracted fields beside their references without losing already reviewed data; replacing a source preserves history.
- [ ] Missing, contradictory or silent sources are flagged with competing references where possible; no value is silently chosen and no official requirement is invented.
- [ ] Deterministic validation reconciles module/sequence durations with approved totals and detects missing, duplicate or untraceable competency codes (instructor-defined codes are labelled as such).
- [ ] The Formateur approves a curriculum version; an unapproved version cannot drive planning or publication.
- [ ] Extraction issues and unresolved conflicts remain visible until resolved.
- [ ] Extraction runs **synchronously** within configured file-size / page-count / timeout bounds; oversized or timed-out documents fail with a clear French message instead of hanging. No job queue in this ticket (ticket 06 will supply one if needed).
- [ ] Image-only / scanned pages are flagged with file + page reference; **no OCR** in this ticket — a text-based original is required. Approval is blocked until the issue is resolved.
- [ ] Approval is **hard-blocked** while any blocking issue is open (unreadable page, missing/contradictory source, untraceable competency code, unreconciled duration); non-blocking warnings stay visible and no override path exists.
