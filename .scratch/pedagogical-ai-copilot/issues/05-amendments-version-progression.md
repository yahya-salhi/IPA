# 05 — Labelled Formateur amendments and version progression

**What to build:** The official baseline stays immutable while the Formateur adapts it. Additions, sequencing adaptations, examples and contextual constraints are recorded as separately versioned Formateur amendments with author, date, reason and affected sessions — never presented as official requirements. Replacing an official document creates a new source version. A newly approved curriculum version applies to future sessions by default and marks affected templates and generated materials for re-review; versions can be compared side by side.

**Blocked by:** 04 — Import, review, and approve the official curriculum.

**Design/contract source:** spec4 §3.5 "Two-layer content model" (adopted 2026-11-18). "Instructor Enrichment" is the layer; "Formateur amendment" remains its change record in `instructor_amendments`.

**Status:** done (signed off 2026-11-25 — 135/135 API, 16/16 web, 9/9 Python tests + live 9-step Docker Compose Chromium acceptance)

- [x] Original official documents cannot be edited after storage; a replacement creates a new source version.
- [x] Amendments record author, date, reason and affected sessions, and are visually and structurally distinguished from official content.
- [x] The system never presents a Formateur amendment as an official requirement, nor an AI suggestion as a curriculum fact.
- [x] A new approved curriculum version applies to future sessions by default; affected session templates and artefacts are marked for re-review.
- [x] The Formateur can compare two curriculum versions.
- [x] Corrections affecting already-unlocked séances are out of scope here; they are handled by ticket 12 once published releases exist.
- [x] Instructor enrichment items follow the independent lifecycle `draft → in_review → approved | rejected`, owned by the Formateur (no new role); they enter plans or learner delivery only when their pinned official version **and** the item itself are approved.
- [x] Approval/rejection emit `enrichment_approved` / `enrichment_rejected` events on the amendment record, and never modify or advance the official curriculum version.
- [x] Enrichment stays pinned to its creation version; reuse with a later official version requires explicit `enrichment_compatibility_confirmed` (a compatibility field, not a fifth lifecycle state), and old releases/submissions stay tied to their original version.
- [x] Approved enrichment remains classified `instructor_defined` in every payload and is never presented as an official requirement.
