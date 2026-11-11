# 12 — Approve, publish, unlock, and correct the séance pack

**What to build:** The publication boundary. Each artefact moves through draft → in_review → approved/rejected → published independently, with only the Formateur authorized to approve, publish or unlock. Publishing an approved artefact version creates an immutable release recording publisher, time, release hash and the curriculum/artefact versions used. Unlocks are explicit, scoped to exactly one cohort-or-learner per séance, and revocable. Approved content exports as Markdown. When a correction is needed for an already-unlocked séance, the Formateur explicitly issues a new version: the old release and learner submissions remain tied to the version the learner used, and affected learners are notified where appropriate. Publication and unlock run in transactions with idempotency keys.

**Blocked by:** 05 — Labelled Formateur amendments and version progression; 09 — Lesson and demonstration artefacts from the approved plan; 10 — TP artefacts with feasibility and safety review; 11 — Formative activities with protected answer keys.

**Status:** ready-for-agent

- [ ] Only authorized Formateurs can approve, publish or unlock; review states include draft, in_review, approved, rejected and archived.
- [ ] A published release is immutable; edits create a new draft/version; the release references an approved artefact version and records published_by, published_at and a release hash.
- [ ] Unlocks are scoped to exactly one target (cohort or learner) per séance and can be revoked; revocation takes effect on subsequent requests.
- [ ] Backend authorization is checked on every read, download, export and search of published content; client-provided active-séance or unlock values are context, never an authorization grant.
- [ ] Unpublished drafts, locked content, answer keys and instructor solutions never leak through APIs, search, exports, logs, error messages or AI context.
- [ ] Approved artefacts export as Markdown from audience-specific projections.
- [ ] A correction to an unlocked séance issues a new version explicitly; prior releases and submissions remain associated with the version the learner used; learners are notified where appropriate.
- [ ] Publication and unlock operations are transactional and idempotent; retries never create duplicate releases.
