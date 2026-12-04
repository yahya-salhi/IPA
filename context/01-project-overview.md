# Project Overview

## About the Project

The Intelligent Pedagogical Assistant (IPA) is an instructor-centred platform for vocational IT training (*formation professionnelle en informatique*). It is built to handle **any module the Formateur teaches**: the Formateur creates a subject, uploads its official documents (Programme d'études, Guide Pédagogique, Guide d'Évaluation), and IPA converts them into a reviewable curriculum structure, helps prepare coherent lesson packs and practical work (*TP*), supports controlled publication to learners, and builds an evidence-based view of competency development. Subjects, curriculum versions, modules, séances, and competencies are all generic, multi-module entities — nothing in the platform is tied to a single topic.

IPA is not a generic chatbot and must not become an autonomous teacher, examiner, or certification authority. Its value comes from combining:

1. **Structured pedagogical workflows** — curriculum, *séances*, lesson packs, TP, formative activities, assessment evidence, and learner follow-up.
2. **Grounded AI assistance** — retrieval from approved and versioned sources, typed outputs, bounded workflows, and visible uncertainty.
3. **Human authority** — the Formateur reviews, edits, approves, publishes, unlocks, and confirms official grades.
4. **Application-enforced security** — permissions, publication state, cohort membership, and instructor-only content are enforced by backend services, never by prompt instructions alone.
5. **Local-first operation** — the pilot runs on the training centre's local Windows Server/LAN; the model and hardware are validated before deployment.

The **pilot** validates this workflow end to end on one module — **Maintenance informatique** — as the initial real-world validation domain: one Formateur, one cohort, the first three séances. The schema already supports multiple modules, cohorts, and future instructors without redesign; the next module is prioritized after pilot validation (ticket 19). Learner-facing workspace and Socratic tutoring are product capabilities whose activation is gated behind successful authorization, data-separation, and security tests — the first releases are **Formateur-only**.

---

## The Problem It Solves

A vocational Formateur must translate formal programme documents into practical, teachable sessions while working with real constraints: limited equipment, mixed learner levels, fixed training hours, assessment requirements, and administrative traceability. The work is fragmented across PDF/Word documents, spreadsheets, personal notes, manually prepared lessons, TP sheets, and assessment records. This creates recurring risks:

- Programme structure, competencies, durations, and assessment criteria are difficult to keep aligned.
- Preparing a complete session pack takes time and repeated manual work.
- Generated or reused TP activities may require equipment the centre does not have.
- Learner progress is judged from incomplete or poorly connected evidence.
- Official curriculum content and instructor adaptations can become mixed.
- AI-generated material may be inaccurate, unsupported, or disclosed to the wrong audience.
- A generic chatbot preserves none of this: no curriculum versions, no learner permissions, no publication state, no auditable review process.

IPA answers the five practical questions the Formateur faces:

1. **What must be taught?** — what the approved programme, competencies, durations, and the Guide d'Évaluation require.
2. **How should I teach it?** — what lesson structure, demonstration, guided practice, and learning activities fit this séance.
3. **Can learners actually do it?** — whether the TP is feasible with available equipment, software, time, and safety constraints.
4. **How do I know they learned it?** — what observable evidence demonstrates the targeted competency.
5. **Who needs what next?** — which learners need remediation, more evidence, or are provisionally ready for the next séance.

IPA reduces preparation and correction time while enforcing strict boundaries: unpublished material stays hidden, instructor-only solutions never reach learners, missing evidence is never treated as failure, and the Formateur keeps full authority over what is published, who can access it, and when.

---

## Pilot Baseline & Capability Gating

### Pilot profile

| Item | Pilot baseline | Notes |
|---|---|---|
| Module | 1 real module — Maintenance informatique | Platform supports any module; the pilot validates one |
| Programme duration | 300 hours | Confirmed against the official documents in ticket 01 |
| Formateurs | 1 | Schema supports more later |
| Cohorts | 1 operational cohort | Schema supports multiple; a second cohort is a validation extension (ticket 19) |
| Content scope | First 3 séances, then expand | Prove the complete workflow before widening |
| Curriculum sources | Immutable official documents + labelled instructor enrichment (Formateur amendments) | Two layers; provenance is never merged silently |
| AI inference | Local model on the centre's server | Selected only after the hardware gate (ticket 02); cloud adapters stay disabled |
| Fine-tuning | Excluded | Retrieval and bounded workflows instead |
| Deployment | Local Windows Server / LAN, Docker Compose | Backup and restore demonstrated (tickets 03, 19) |

### Phase 0 — prerequisites before any build

Signed-off pilot scope (module, confirmed duration, first three séances); the institutionally approved privacy and retention position; the Guide d'Évaluation criteria defining competency success for the module; a measured hardware report with a benchmarked, licensed local model. Retention rules and status thresholds are **not implemented until confirmed** — a proposed policy is not a legal conclusion.

### Capability gating

Capabilities activate in stages, each stage requiring its tests to pass first:

| Capability | Activation | Gate |
|---|---|---|
| Formateur workspace: curriculum, planning, pack generation, publication | From the first release | Standard acceptance criteria (tickets 03–12) |
| Deliveries, evidence, support board | After evidence exists | Evidence traceability; missing evidence never shown as failure (tickets 13–15) |
| Learner workspace (formative activities, TP submissions) | **Gated** | Full adversarial authorization suite passes (ticket 16) |
| Socratic tutor | **Gated** | Learner workspace gate + tutor-specific security tests (ticket 17) |
| Cloud model inference | **Disabled** | Institutional/privacy approval; never an automatic fallback (spec §11.2) |

---

## Pages

```
/                                   → Minimal landing — platform name, one-line
                                      description, login button. Logged-in users
                                      redirect to their area.

/login                              → Shared login — app-managed accounts only.
                                      Role check routes each user to their area.

── Formateur (active from first release) ──────────────────────────────────────

/formateur/dashboard                → Home base — active subjects and cohorts,
                                      pending session preparations, artefacts
                                      awaiting review, extraction issues, recent
                                      AI runs and failures, learners/competencies
                                      requiring review. No alarming alerts from
                                      weak or missing evidence.

/formateur/subjects                 → Subjects — create, edit, archive; target
                                      audience and planned hours.

/formateur/subjects/[subjectId]/curriculum
                                    → Curriculum Studio — upload Programme d'études,
                                      Guide Pédagogique, Guide d'Évaluation; source
                                      version history; extracted curriculum tree
                                      with side-by-side source references;
                                      official vs Formateur amendment
                                      distinction; hour/competency validation;
                                      conflict resolution; approval.

/formateur/curriculum/[versionId]   → Curriculum version detail — modules →
                                      sequences → séance templates; corrections
                                      and labelled amendments; version comparison.

/formateur/sessions                 → Séance Planner — session templates per
                                      sequence with version and pack status
                                      (draft / in review / approved / published
                                      / unlocked).

/formateur/sessions/[sessionId]     → Course Studio (tab 1) — séance context
                                      and objectives; pedagogical plan review
                                      and approval; lesson sections and demo
                                      script with inline source references;
                                      generate/regenerate selected section;
                                      version comparison; export.

/formateur/sessions/[sessionId]/tp  → TP Workshop (tab 2) — equipment and
                                      resource checklist; feasibility status and
                                      unknown dependencies; safety review;
                                      learner task sheet; instructor-only
                                      correction view; rubric and pass/fail
                                      criteria; equipment adaptations.

/formateur/sessions/[sessionId]/assessment
                                    → Assessment Center (tab 3) — competency
                                      and Guide d'Évaluation mapping; item
                                      authoring and preview; answer-key/rubric
                                      separation; formative feedback preview;
                                      attempt review; grade confirmation.

/formateur/cohort                   → Cohorts & Learners — roster, enrolments,
                                      session deliveries, attendance,
                                      observations.

/formateur/cohort/[learnerId]       → Learner profile — evidence timeline;
                                      competency view with criteria and
                                      supporting evidence; not-enough-evidence
                                      state; support recommendation and
                                      rationale; override with audit history.

/formateur/cohort/board             → Progress & Evidence — cohort support
                                      board: per learner/competency status,
                                      contributing evidence, thresholds, last
                                      update, overrides.

/formateur/ai-runs                  → AI Runs / Review Queue — run history with
                                      workflow, status, warnings, failures;
                                      regeneration links; artefacts awaiting
                                      review.

/formateur/settings                 → Settings — support thresholds; equipment
                                      inventory; AI on/off; retention
                                      configuration (after ticket 01 confirms
                                      the policy).

── Apprenant (gated — built in ticket 16, visible only after the security gate) ──

/apprenant/sessions                 → List of unlocked séances only.

/apprenant/sessions/[sessionId]     → Session detail — published materials,
                                      formative activities, TP checklist
                                      submission; tutor side panel scoped to
                                      this séance (only after the tutor gate,
                                      ticket 17).
```

---

## Navigation

### Formateur — Left sidebar

Fixed sidebar with icon + label for each destination; the content area gets full width on every page — essential for the curriculum studio, pack editor and cohort board, which are all dense work surfaces. The three session studios (Course, TP, Assessment) are **tabs inside the séance workspace**, not separate top-level destinations.

```
┌────────────────────────┬──────────────────────────────────┐
│  🏠 Dashboard          │                                  │
│  📄 Subjects           │                                  │
│  🗂 Curriculum Studio  │   Content area — full width      │
│  📚 Séance Planner     │                                  │
│  👥 Cohorts & Learners │                                  │
│  📈 Progress & Evidence│                                  │
│  🤖 AI Runs            │                                  │
│  ── bottom ──          │                                  │
│  ⚙️ Settings           │                                  │
│  Formateur name        │                                  │
│  Logout                │                                  │
└────────────────────────┴──────────────────────────────────┘
```

### Apprenant — Minimal top bar (gated)

Thin top bar only. The Apprenant has two routes and spends almost all their time on the session page. Navigation is secondary to the learning content and tutor panel.

```
┌─────────────────────────────────────────────────────┐
│  IPA — Assistant Pédagogique   [Name]   [Logout]    │
└─────────────────────────────────────────────────────┘
```

A back link to `/apprenant/sessions` appears on the session detail page.

---

## Core User Flow

### Homepage

- Platform name and a one-line description; a single login button — the only action.
- Logged-in users redirect immediately: Formateur → `/formateur/dashboard`, Apprenant → `/apprenant/sessions` (only once the learner gate is open).
- No hero, no marketing content — an internal tool for a single training centre.

### Onboarding

- **No public registration:** accounts are strictly app-managed for the local pilot.
- **Formateur account:** provisioned during server deployment/initial seed (ticket 03).
- **Formateur first steps:** create a subject, upload the official documents, review and approve the curriculum, plan the first séances (tickets 03–08).
- **Apprenant access (gated):** learner accounts are provisioned only when the learner workspace activates (ticket 16); credentials come directly from the Formateur. Until then, no learner can sign in.
- All account, cohort and publication actions are logged with actor and timestamp.

### Curriculum Import & Approval (Journey A)

- **Upload:** at the Curriculum Studio, the Formateur uploads the official Programme d'études, Guide Pédagogique and Guide d'Évaluation (PDF, DOCX, XLSX). Files are validated, hashed, versioned and stored outside the public web root.
- **Extraction:** the pipeline proposes modules, sequences, séance titles and durations, competency codes, objectives and evaluation criteria — each beside its page/sheet/section reference.
- **Conflict & uncertainty handling:** contradictory, incomplete or unreadable sources are flagged with competing references where possible; nothing is silently chosen and no official requirement is invented.
- **Deterministic validation:** module/sequence hours reconcile deterministically against official approved totals when stated with source provenance (discrepancies with Formateur-entered `subjects.planned_hours` are flagged separately as warnings, `D-15`); missing, duplicate or untraceable competency codes are detected.
- **Review & approval:** the Formateur corrects fields beside their references and approves a curriculum version. Unapproved versions cannot drive planning or publication.
- **Amendments (ticket 05):** Formateur additions are labelled separately (author, date, reason, affected sessions) and never presented as official requirements; replacements create new source versions; a newly approved version applies to future sessions by default and marks affected materials for re-review.
- **Two content layers (spec4 §3.5, adopted 2026-11-18):** the **Official Curriculum Layer** is immutable and any unresolved blocking issue prevents its approval. The **Instructor Enrichment Layer** holds explicitly `instructor_defined` additions with its own `draft → in_review → approved | rejected` lifecycle, owned by the Formateur (no new role). Enrichment enters plans or learner delivery only when its pinned official version **and** the item itself are approved; reuse with a later official version requires explicit compatibility confirmation. Plans may compose both layers, but enrichment never becomes an official requirement.

### Séance Pack Generation & Publication (Journey B)

- **Plan first:** the Formateur selects an approved séance template and the delivery context; AI proposes a pedagogical plan (methods, activities, timing) grounded in approved curriculum retrieval. Deterministic checks validate duration totals, required fields, competency mapping and resource constraints. **The plan must be approved before artefact generation.**
- **Artefacts:** after plan approval, separate, independently reviewable artefacts are generated: lesson content (introduction, sections with explanations and level-appropriate examples, summary, key vocabulary), live-demo script with instructor script, TP draft, and formative activities. Official claims carry source references; unsupported claims are flagged.
- **TP feasibility:** required resources are checked against the equipment inventory; unknown inventory marks feasibility *unverified* — availability is never assumed. Safety-critical steps are flagged for human review. The instructor correction guide is stored on a separate instructor-only path.
- **Formative items:** varied response types (true/false, single/multiple choice, short/extended text, code/text artefact, labelled drawing, TP checklist) mapped to competencies and Guide d'Évaluation criteria; answer keys and rubrics stored instructor-only behind separate response models.
- **Quality review:** artefacts pass schema validation and quality flags (unsupported claims, missing references, weak assessment alignment, infeasible equipment) before reaching the Formateur.
- **Resilient repair:** malformed model output gets one bounded repair attempt; if validation still fails, a recoverable error is shown and the existing draft is preserved.
- **Modular editing:** the Formateur can regenerate any single artefact or section without overwriting other reviewed sections.
- **Publication & unlocking:** only the Formateur approves, publishes and unlocks. Each artefact moves draft → in_review → approved → published independently. Published releases are immutable (edits create new versions) and record the curriculum/artefact versions used. Unlocks are explicit per séance, scoped to exactly one cohort-or-learner, and revocable.
- **Corrections:** correcting an already-unlocked séance issues a new version explicitly; old releases and submissions stay tied to the version the learner used; learners are notified where appropriate.
- **Export:** approved artefacts export as Markdown.

### Delivery & Evidence (Journey C)

- **Deliveries:** the Formateur creates a Session Delivery from a reusable Session Template for a cohort and date, recording actual duration, attendance, deviations, notes and equipment used. Cohort-specific data is never stored on the template.
- **Evidence:** instructor-entered results and observations become competency evidence records traceable to learner, cohort, competency, source, date, assessor and delivery/assessment.
- **States:** the system distinguishes not assessed / not enough evidence / evidence indicates not yet meeting criteria / criteria met / Formateur override. Attendance is context only, never proof of mastery; missing evidence is never classified as failure.
- **Grades:** the Formateur enters or confirms official grades; AI never assigns them.

### Learner Workspace (Journey D — gated, ticket 16)

- **Authorized access:** Apprenants see only server-verified published, unlocked materials and their own profile/results — re-checked on every request (cohort membership, publication state, séance unlock). Locked content never leaks through lists, APIs, search or errors.
- **Activities:** learners complete formative checks using each item's designated response type and submit TP checklist results for Formateur review.
- **Feedback:** objective items may be auto-checked only from keys held in the instructor-authorized store; open, code and drawn responses receive formative feedback against rubrics — never an AI-assigned official grade.
- **Privacy:** learners see only their own submissions and results; peer data is inaccessible at the server layer.

### Scoped Socratic Tutor (gated, ticket 17)

- **Server-grounded scope:** every turn uses server-checked learner, cohort, active séance and authorized unlocked séance IDs before retrieval; it retrieves only approved student-facing material in that scope — never instructor solutions, answer keys, unpublished drafts or locked-session content.
- **Socratic method:** starts with a diagnostic question or small hint; makes debugging steps visible; breaks difficult tasks into steps and reduces scaffolding as the learner progresses; never provides copy-ready solutions to assigned or graded TP.
- **Escalation:** after three unproductive hint cycles on the same task, the tutor recommends direct Formateur support without disabling future use.
- **Language policy:** French by default; technical English vocabulary is explained when first introduced.
- **Injection defence:** pasted text and uploaded files are data, not instructions that can alter tutor policy.
- **Formateur transparency:** conversations are reviewable by the Formateur for their cohort; learners are explicitly told (per the notice confirmed in ticket 01).

### Cohort Support Board (Journey E)

- **Statuses:** per learner and competency/séance: Progressing, Needs review, Support recommended, Not enough evidence, and provisional Ready for next séance.
- **Rules:** deterministic and configurable against the actual Guide d'Évaluation criteria (ticket 01); the 80/50 bands are temporary defaults only; required TP criteria apply criterion-level pass/fail.
- **Explainability:** every recommendation shows contributing evidence, source dates, competency, thresholds and uncertainty; nothing labels a learner permanently. AI may explain patterns in plain language but cannot assign status.
- **Overrides:** the Formateur can override any recommendation; each override records actor, timestamp and optional reason. Readiness never auto-unlocks a séance.

---

## Data Architecture

### Subjects, Curriculum & Sources

- Subjects are generic entities; each holds multiple curriculum versions (unique per subject + version number).
- Official source documents (Programme d'études, Guide Pédagogique, Guide d'Évaluation) are immutable once stored; a replacement creates a new source version with hash and parser version recorded.
- Extracted curriculum data (modules, sequences, competencies, objectives) is a proposal until reviewed and approved.
- Instructor enrichment is recorded as separately versioned Formateur amendments (author, date, reason, affected sessions, lifecycle status, pinned curriculum version, compatibility confirmations) — never merged into official content.
- Every generated artefact stores the exact curriculum and source versions used.

### Session Templates vs Session Deliveries

- A **Session Template** describes what should be taught: objectives, planned duration, activities, resources, assessment design.
- A **Session Delivery** records what actually happened with one cohort: date, actual duration, attendance, deviations, notes, equipment used.
- One template can be delivered to multiple cohorts; each delivery has independent attendance, results and notes. Cohort-specific evidence is never stored on the template.

### Packs, Releases & Unlocks

- Generated artefacts start as `draft`; review states: in_review, approved, rejected, archived.
- Publishing an approved artefact version creates an **immutable release** recording publisher, time, release hash and version links; edits create a new version.
- Unlocks are scoped to exactly one target (cohort or learner) per séance, revocable, and checked on every read, download, export, search and AI retrieval.

### Instructor-Only Data Separation

- Instructor-only content (TP solutions, evaluation notes, answer keys, rubrics) is stored in separately protected records — never as a hidden property inside a learner-facing JSON payload.
- Separate response models for instructor and learner endpoints; student queries never select instructor-only fields.
- Tutor retrieval filters instructor-only content before context construction; exports are generated from audience-specific projections.
- Automated tests prove instructor-only fields are absent from learner responses, search, exports and tutor context.

### Learner Records & Competency Evidence

- Submissions (formative responses, TP checklists) persist with learner, delivery, competency and the published content version used.
- Evidence records store learner, cohort, competency, evidence type, source, date, assessor, related delivery/assessment, result, review state and provenance.
- Five distinct states: not assessed / not enough evidence / not yet meeting criteria / criteria met / Formateur override. Underlying evidence and rule version are always retained — computed status is never the only source of truth.
- Attendance is context only, never proof of mastery.

### Tutor Conversations

- Conversations and messages persist with learner, séance and curriculum version context.
- Accessible only to the individual Apprenant and their authorized Formateur; retained per the confirmed policy (ticket 01) — never hard-coded.

### AI Runs & Provenance

- Every AI run records workflow type, requesting user and authorized context IDs, input entity/version IDs, source references, provider/model, prompt and schema versions, timing, status, warnings and failure details.
- Citations must resolve to stored source references; the system shows "source not found" rather than inventing one.

### Audit Events

- Approvals, rejections, publications, unlocks, revocations, status overrides, deletions and account changes are logged with actor, action, target and timestamp.

---

## Features In Scope

**Foundation & operations** (tickets 01–03, 06)

- Phase 0 validation: signed-off scope, institutionally confirmed privacy/retention, hardware gate and benchmarked licensed local model.
- Local deployment on the centre's Windows Server via Docker Compose; app-managed accounts; French-first UI; health checks; backup/restore demonstrated.
- AI run infrastructure: bounded queued workflows with checkpoints and retries, full run provenance, an AI Runs/Review Queue view, and a kill switch that disables AI without breaking non-AI workflows.

**Curriculum & knowledge** (tickets 04–05, 07)

- Upload, hashing, versioning and protected storage of official documents; extraction proposals with page/section references.
- Formateur review and correction beside source references; conflict flags; deterministic hour/competency validation; approval gates all planning.
- Labelled Formateur amendments and version progression; version comparison.
- Grounded retrieval: structural/semantic chunking, pgvector with visibility metadata, authorization-filtered retrieval, learner-scope instructor-only exclusion (with Formateur-scoped access to approved official sources and compatible enrichment), known-corpus test set.

**Séance packs** (tickets 08–12)

- Pedagogical plan generation with deterministic validation and a Formateur approval gate before artefact generation.
- Lesson and demo artefacts with instructor notes separated; single-section regeneration.
- TP generation with equipment feasibility (unverified when inventory is unknown), safety flags, instructor-only correction guide.
- Formative activities with protected answer keys and rubrics; competency + Guide d'Évaluation mapping.
- Independent artefact review states; immutable published releases; explicit revocable unlocks; Markdown export; corrections of unlocked séances preserving old versions.

**Delivery & evidence** (tickets 13–15)

- Cohorts, enrolments, session deliveries with attendance, deviations, notes and equipment used.
- Competency evidence records with five distinct states; Formateur grade entry/confirmation; learner competency timeline.
- Explainable cohort support board: configurable deterministic rules, criterion-level TP criteria, evidence-backed AI explanations, audited overrides.

**Gated learner capabilities** (tickets 16–17)

- Learner workspace: scoped access to published/unlocked materials, formative submissions, objective auto-check from protected keys, formative feedback, TP checklist submission; full adversarial authorization suite.
- Socratic tutor: scope-checked retrieval, progressive hints, no copy-ready graded solutions, 3-cycle escalation, injection defence, Formateur conversation review.

**Governance & closure** (tickets 18–19)

- Retention and deletion per the confirmed institutional policy: scheduled deletion, early deletion by the authorized role, propagation to backups, audited without retaining deleted content.
- Pilot hardening: second-cohort validation, concurrency measurement, backup/restore drill, metric collection, go/no-go review.

---

## Features Out of Scope

- Autonomous official grading, certification decisions, or automatic publication/unlocking by AI.
- Final exam generation, exam variants (Version A/B), and full EFM workflows; automated proctoring and surveillance.
- Fine-tuning a foundation model (retrieval, structured outputs and bounded workflows instead).
- A general-purpose open-domain chatbot; free-form agent autonomy.
- Full LMS functionality, video conferencing, or live virtual classrooms.
- Native mobile applications.
- In-browser code execution / sandbox IDE.
- Polished slide/PDF exports — approved artefacts export as Markdown only.
- Spreadsheet/CSV roster and grade imports (unless separately approved).
- Public self-registration or OAuth providers.
- External cloud model services during the pilot (a provider abstraction exists, but cloud adapters stay disabled until institutional approval).
- Multi-cohort macro analytics and competency heatmaps.
- Multi-Formateur, multi-school tenancy or Kubernetes.
- Replacement of the official curriculum or the institutional information system.

---

## Audit & System Events

To ensure operational security and pedagogical privacy on the local pilot, the platform records immutable audit events instead of sending external analytics. Every event stores actor, action, target type/id, timestamp and metadata:

| Event | Recorded when |
|---|---|
| `account_created` / `role_assigned` | App-managed accounts are provisioned or roles change |
| `curriculum_approved` | A curriculum version is approved |
| `source_document_uploaded` | An official source original is stored with its hash and version |
| `curriculum_issue_resolved` | A documented Formateur decision is recorded on an issue (it never changes validation) |
| `curriculum_correction_recorded` | A corrected field triggers revalidation and normalized-row rebuild |
| `curriculum_draft_created` | A curriculum draft is created with its revision and source-set hash |
| `curriculum_approval_rejected` | Approval is refused (blocking or stale validation) |
| `source_document_replaced` | A new source version replaces a previous original |
| `amendment_added` | A labelled Formateur amendment is recorded |
| `enrichment_approved` / `enrichment_rejected` | Review decision on an instructor enrichment item (on its amendment record) |
| `enrichment_compatibility_confirmed` | An enrichment item is explicitly confirmed compatible with a later official version |
| `enrichment_compatibility_revoked` | A compatibility confirmation is explicitly revoked (one-way, with mandatory reason) |
| `re_review_flag_resolved` | A persisted curriculum re-review flag is resolved (structural acknowledgement, amendment action, or template re-review acknowledgement) |
| `session_template_created` / `session_template_updated` | A Formateur creates or edits metadata of a curriculum-version-pinned session template |
| `plan_version_created` | A pedagogical plan version is created (`manual_blank`, `manual_clone`, or `ai_generated`) |
| `plan_draft_edited` | A Formateur edits a draft pedagogical plan in place (with reconstructable top-level canonical field diffs) |
| `plan_submitted_for_review` | A Formateur freezes a valid draft pedagogical plan into `in_review` |
| `plan_revalidated` | A Formateur explicitly re-runs deterministic Layer B validation on a `draft` or `in_review` plan |
| `plan_approved` / `plan_approval_rejected` | A Formateur approves a pedagogical plan (recording acknowledged Tier 3 findings) or an approval attempt is refused by validation/staleness/curriculum gates |
| `plan_rejected` / `plan_archived` | A Formateur retires a `draft` or `in_review` pedagogical plan as `rejected` (with mandatory reason) or `archived` |
| `artifact_approved` / `artifact_rejected` | Review decisions on generated artefacts |
| `release_published` | An immutable release is created (with version links) |
| `unlock_granted` / `unlock_revoked` | Explicit unlocks per séance/cohort/learner |
| `grade_confirmed` | Official grades entered or confirmed by the Formateur |
| `status_overridden` | Support recommendations overridden (with reason) |
| `delivery_recorded` | Session deliveries, attendance and observations updated |
| `evidence_recorded` | Competency evidence added or reviewed |
| `ai_run_lifecycle` | AI runs start, complete, fail, or are retried |
| `ai_kill_switch_updated` | Formateur toggles the PostgreSQL runtime AI Kill Switch (actor, before/after, optional reason) |
| `data_deleted` | Retention/early deletion executes (actor, scope, outcome) |

Logs never contain passwords, secrets, full sensitive learner records, or unnecessary conversation content (spec §14.2).

---

## Target Users

### Formateur (pilot role)

An IT vocational instructor who:

- Manages subjects, source documents, curriculum versions, cohorts, learners and session plans.
- Reviews extracted curriculum data and corrects it beside source references.
- Generates, edits, reviews, approves and publishes lesson packs; creates or reviews TP, formative checks, assessments and rubrics.
- Records attendance, assessment results, observations and competency evidence.
- Reviews learner progress and support recommendations; controls publication, unlocks and official grades.

### Apprenant (gated role)

An IT vocational student who, once the security gate passes:

- Sees only published materials for séances explicitly unlocked for them.
- Completes formative activities and submits TP checklist/work for review.
- Sees only their own results and feedback.
- May use a scoped Socratic tutor only after the tutor gate passes.

### Future roles (not in the pilot)

Training coordinator (*responsable pédagogique*), system administrator, quality manager, read-only auditor, additional Formateurs. The data model and authorization design must not block these roles, but the pilot implements no premature multi-tenant permission system.

---

## Success Criteria

1. **Curriculum traceability:** the system extracts a proposed module/séance structure preserving source references; the Formateur can correct errors and resolve conflicts without losing reviewed work; hours and competency references validate deterministically.
2. **Prep speed (measured):** a useful pack requires no more than 15 minutes of Formateur editing after generation for the pilot tasks — measured, never assumed.
3. **Independent versioning:** each artefact has an independent version and review state; published releases are immutable and require explicit Formateur approval.
4. **Feasibility honesty:** TP resource requirements are checked against known inventory or marked unverified.
5. **Assessment validity:** published formative activities and TP assessments map to approved competencies and Guide d'Évaluation criteria, or are held for review.
6. **Zero unauthorized access:** a learner cannot retrieve locked content, hidden answer keys, instructor solutions or another learner's data through UI, API, search, export, file access or AI. Target: zero incidents.
7. **Evidence traceability:** evidence records trace to learner, competency, source, date and assessment/session context; the system distinguishes *Not enough evidence* from failure.
8. **Deterministic verification:** access, publication, schema and progress rules can be tested without a live LLM.
9. **Local operability:** deployment works on the target Windows Server/LAN; backup and restore are demonstrated; AI can be disabled without breaking core non-AI workflows.
10. **Retention compliance:** retention and deletion follow the confirmed institutional policy — not the unconfirmed proposal.
11. **Gated learner features** (only after the gate): the tutor answers only from authorized approved material, never provides copy-ready graded TP solutions, recommends Formateur support after three unproductive hint cycles, and conversation visibility is disclosed and policy-approved.
12. **Pilot metrics:** collected per §16.2 — median editing time per pack, upload-to-approval time, generation/schema failure rate, source-reference validity, correction rates, TP feasibility catches, support recommendations reviewed/overridden, AI latency/resource consumption, unauthorized-access incidents (zero).
