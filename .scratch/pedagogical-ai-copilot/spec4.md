# Intelligent Pedagogical Assistant (IPA)
## Product Requirements & Technical Specification — Version 3.0

**Document:** `spec4.md`  
**Version:** 3.0  
**Date:** 10 November 2026  
**Status:** Consolidated baseline — decisions marked for confirmation  
**Product domain:** Vocational IT training (*formation professionnelle en informatique*)  
**Pilot subject:** Maintenance informatique  
**Primary working language:** French; technical terms may retain English labels  
**Document purpose:** Single product-and-engineering source of truth for the pilot

---

# 0. Executive summary

The Intelligent Pedagogical Assistant (IPA) is an instructor-centred platform for preparing, delivering, assessing, and improving vocational IT training. It converts official training documents into a reviewable curriculum structure, helps a *Formateur* prepare coherent lesson packs and practical work (*TP*), supports controlled publication to learners, and builds an evidence-based view of competency development.

IPA is not a generic chatbot and must not become an autonomous teacher, examiner, or certification authority. Its value comes from combining:

1. **Structured pedagogical workflows** — curriculum, *séances*, lesson packs, TP, formative activities, assessment evidence, and learner follow-up.
2. **Grounded AI assistance** — retrieval from approved and versioned sources, typed outputs, bounded workflows, and visible uncertainty.
3. **Human authority** — the Formateur reviews, edits, approves, publishes, unlocks, and confirms official grades.
4. **Application-enforced security** — permissions, publication state, cohort membership, and instructor-only content are enforced by backend services, never by prompt instructions alone.
5. **Local-first operation** — the pilot runs on the training centre's local Windows Server/LAN; model and hardware choices are validated before deployment.

The pilot is deliberately narrow: one training module, one Formateur, and one cohort are the recommended first operational slice. The domain model must nevertheless support multiple cohorts and future instructors without redesign. Learner-facing workspace and Socratic tutoring are product capabilities, but their activation is gated by successful authorization, data-separation, and security tests. This staged approach reconciles the broader learner experience in `spec2.md` with the lower-risk instructor-first baseline in `spec.md`.

---

# 1. Product definition

## 1.1 Problem statement

A vocational Formateur must translate formal programme documents into practical, teachable sessions while working with constraints such as limited equipment, mixed learner levels, fixed training hours, assessment requirements, and administrative traceability.

The work is often fragmented across PDF/Word documents, spreadsheets, personal notes, manually prepared lessons, TP sheets, and assessment records. This creates recurring risks:

- Programme structure, competencies, durations, and assessment criteria are difficult to keep aligned.
- Preparing a complete session pack takes time and repeated manual work.
- Generated or reused TP activities may require equipment that the centre does not have.
- Learner progress can be judged from incomplete or poorly connected evidence.
- Official curriculum content and instructor adaptations can become mixed.
- AI-generated material may be inaccurate, unsupported, or disclosed to the wrong audience.
- A generic chatbot does not preserve curriculum versions, learner permissions, publication state, or an auditable review process.

## 1.2 Product vision

Give the Formateur one reliable workspace to transform an official programme into reviewed teaching materials, deliver those materials to the correct learners at the correct time, and make better pedagogical decisions using traceable evidence.

## 1.3 Product promise

IPA should help the Formateur answer five practical questions:

1. **What must be taught?** — What do the approved programme, competencies, durations, and evaluation guide require?
2. **How should I teach it?** — What lesson structure, demonstration, guided practice, and learning activities fit this séance?
3. **Can learners actually do it?** — Is the TP feasible with available equipment, software, time, and safety constraints?
4. **How do I know they learned it?** — What observable evidence demonstrates the targeted competency?
5. **Who needs what next?** — Which learners need remediation, more evidence, or are provisionally ready for the next séance?

## 1.4 Product principles

- **Instructor-first, workflow-first:** AI is invoked inside a subject, curriculum, séance, TP, assessment, or learner context; it is not the main navigation model.
- **Official source integrity:** official programme documents are immutable, versioned baselines. Instructor additions are separately labelled.
- **Human approval:** generated material is a draft until reviewed. Publishing, unlocking, official grading, and competency decisions remain human-controlled.
- **Evidence before conclusions:** missing evidence is not failure; attendance is not mastery; one score is not a complete competency judgement.
- **No fabricated authority:** official claims require traceable source references. Uncertainty and contradictions must be visible.
- **Security by design:** the application—not the model—decides who can access a learner, a séance, an answer key, or an instructor solution.
- **Incremental delivery:** build one end-to-end workflow and prove its value before expanding the agent count or feature surface.

## 1.5 Target users and roles

### Pilot role

**Formateur**
- Manages subjects, source documents, curriculum versions, cohorts, learners, and session plans.
- Reviews extracted curriculum data and corrects it.
- Generates, edits, reviews, approves, and publishes lesson packs.
- Creates or reviews TP activities, formative checks, assessments, and rubrics.
- Records attendance, assessment results, observations, and competency evidence.
- Reviews learner progress and support recommendations.
- Controls publication, unlocks, and official grades.

### Learner-facing role (gated activation)

**Apprenant**
- Sees only published materials for séances explicitly unlocked for that learner or cohort.
- Completes formative activities and submits TP checklist/work for review.
- Sees only their own results and feedback.
- May use a scoped Socratic tutor only after the security gate described in Section 8 passes.

### Future roles (not required in the pilot)

- Training coordinator / *responsable pédagogique*
- System administrator
- Quality manager
- Read-only auditor
- Additional Formateurs

The data model and authorization design should not block these roles, but the MVP must not implement a complex multi-tenant SaaS permission system prematurely.

## 1.6 Pilot profile and release boundaries

| Item | Recommended pilot baseline | Notes |
|---|---|---|
| Training domain | Maintenance informatique | Initial real-world validation domain |
| Programme duration | 300 hours | Confirm against the official programme documents |
| Initial Formateurs | 1 | Data model supports more later |
| Initial modules | 1 | Programme d'études, Guide Pédagogique, Guide d'Évaluation |
| Initial cohorts | 1 operational cohort | Schema supports multiple cohorts; second cohort is a validation extension |
| Curriculum source | Official documents + labelled instructor additions | Never merge provenance silently |
| Initial content scope | First 3 séances, then expand | Prove the complete workflow first |
| AI inference | Local model in pilot | Cloud provider adapters may exist behind a disabled policy switch |
| AI users | Formateur first; learner tutor gated | See decision register |
| Deployment | Local Windows Server / LAN | Docker Compose where compatible |
| Fine-tuning | Excluded | Start with retrieval and bounded workflows |

## 1.7 Goals

- Reduce Formateur preparation and correction time.
- Preserve alignment with official programme requirements and the Guide d'Évaluation.
- Generate structured, editable lesson packs, TP, and formative activities.
- Check TP feasibility against known equipment and constraints.
- Maintain source traceability and immutable publication versions.
- Record learner results and competency evidence over time.
- Distinguish low performance from missing evidence.
- Provide actionable, explainable support recommendations.
- Run locally without requiring external model services in the pilot.

## 1.8 Non-goals for the pilot

- Autonomous official grading or certification decisions.
- Automatic publication or unlocking by AI.
- Replacement of the official curriculum or institutional information system.
- Final exam generation, exam variants, or online proctoring.
- Full LMS functionality, video conferencing, or live virtual classrooms.
- Native mobile applications.
- Browser-based IDE or arbitrary code execution.
- Spreadsheet import of learner grades (unless separately approved).
- Multi-school tenancy or Kubernetes.
- Fine-tuning a foundation model.
- A general-purpose open-domain chatbot.

---

# 2. User journeys and product workflows

## 2.1 Journey A — Create a subject and import the programme

1. Formateur creates a subject (e.g. Maintenance informatique), sets its target audience and expected duration.
2. Formateur uploads the official Programme d'études, Guide Pédagogique, and Guide d'Évaluation (PDF, DOCX, XLSX).
3. The system validates file type/size, stores the original, computes a hash, extracts text/tables, and preserves page/sheet/section references.
4. The extraction pipeline proposes modules, sequences, séance titles, durations, competency codes, objectives, and evaluation criteria.
5. The Formateur reviews extracted values beside their source references, corrects errors, and resolves conflicts.
6. The system checks hour totals and missing/duplicate competency references.
7. The Formateur approves a curriculum version.
8. Only approved curriculum versions can be used for normal session planning and learner publication.

**Failure behavior:** extraction errors must identify the file and affected field. The Formateur can correct or replace a source without losing already reviewed data.

## 2.2 Journey B — Prepare a séance pack

1. Formateur selects an approved séance template and the relevant cohort/delivery context.
2. The application loads objectives, competencies, duration, learner level, prior learning, equipment, and source references.
3. AI proposes a pedagogical plan with activities and timing.
4. Deterministic checks validate duration totals, required fields, competency mapping, and resource constraints.
5. Formateur reviews and approves the plan.
6. AI generates separate artefacts: lesson content, demonstration script, TP, formative check, and instructor-only correction material.
7. A quality-review workflow flags unsupported claims, missing source references, safety concerns, weak assessment alignment, and infeasible equipment requirements.
8. Formateur edits and approves each artefact independently.
9. Approved student-facing artefacts can be published as an immutable release.
10. The Formateur explicitly unlocks the release for a cohort or individual learner.

The Formateur must be able to regenerate one section without overwriting unrelated reviewed sections.

## 2.3 Journey C — Deliver a séance and record evidence

1. Formateur creates a *Session Delivery* from a reusable *Session Template* for a particular cohort and date.
2. Formateur records actual duration, attendance, deviations, notes, and equipment used.
3. Learner formative responses and TP submissions are linked to the delivery, learner, competency, and published content version.
4. Formateur reviews open-ended, code, and practical work.
5. Formateur enters or confirms official grades where applicable.
6. The system updates evidence summaries using deterministic rules.
7. AI may explain patterns and suggest support actions, but cannot assign official grades or independently change learner status.

## 2.4 Journey D — Learner access (gated)

1. Learner authenticates using an application-managed account.
2. Backend checks cohort membership, publication state, and séance unlock on every request.
3. Learner sees only their own profile and currently authorized published materials.
4. Learner submits formative activity responses or TP work.
5. Objective items may be automatically checked if the answer key is held in a separate instructor-authorized store/path.
6. Written, code, and drawing responses may receive formative feedback, but not an official grade from AI.
7. Formateur reviews submissions and records/validates official results.

## 2.5 Journey E — Learner support and follow-up

The Formateur views a cohort board with:
- Per learner and competency/session support signal.
- Readiness recommendation for the next planned séance.
- Evidence contributing to the signal.
- Missing evidence indicators.
- Last update time.
- Manual override and reason.

A recommendation must show the underlying evidence, source dates, relevant competency, configured thresholds, and uncertainty. It must not label a learner permanently.

---

# 3. Curriculum model and source governance

## 3.1 Source-of-truth hierarchy

1. **Official sources:** the three official curriculum documents — **Programme d'études**, **Guide Pédagogique**, and **Guide d'Évaluation** — and formally approved institutional documents.
2. **Formateur amendments:** separately labelled local additions, sequencing adaptations, examples, and contextual constraints.
3. **Technical references:** approved manuals, vendor documentation, and other reviewed technical resources.
4. **AI-generated content:** drafts only; never an authoritative source.

Within the Official Curriculum Layer, the three official curriculum documents have distinct roles (`document_category`) and are not interchangeable (in the existing database and API contracts from Ticket 04, the internal enum code `'pdm'` maps to **Programme d'études**; do not use `PDM` as a French name or synonym in documentation or UI labels):
- **Programme d'études** (internal code `pdm`): authoritative source for official programme requirements, competencies, learning objectives, module/sequence structure, and prescribed durations.
- **Guide Pédagogique** (`guide_pedagogique`): reference for pedagogical methods, session structure, activities, teaching approaches, and delivery constraints; guides instruction without overriding Programme d'études requirements.
- **Guide d'Évaluation** (`guide_evaluation`): reference for assessment methods, criteria, and evaluation design (including rubric/criterion alignment when preparing assessment activities, TP checklists, formative checks, and progress rules).

Uploaded official source documents default to Formateur (`instructor-only`) visibility — in particular the Guide Pédagogique and Guide d'Évaluation, which contain instructor delivery and evaluation guidance — and are not exposed directly to learners unless explicitly published as learner-facing séance material.

The system must not present a Formateur amendment as an official requirement or an AI suggestion as a curriculum fact.

## 3.2 Versioning rules

- Original official documents are immutable once stored.
- A replacement official document creates a new source version.
- Formateur amendments are separately versioned and include author, date, reason, and affected sessions.
- Extracted data is a proposal until reviewed and approved.
- A new curriculum version applies to future sessions by default.
- Corrections to already-unlocked sessions require explicit Formateur action, learner notification where appropriate, and preservation of the old release and submissions against the version used.
- Every generated artefact stores the exact curriculum/source versions used.

## 3.3 Conflict and uncertainty handling

When documents are missing, unreadable, contradictory, or silent:
- Flag the affected field or claim.
- Show competing source references where possible.
- Do not silently choose a value.
- Do not invent official requirements.
- Allow the Formateur to resolve the conflict with a documented decision.
- Mark unsupported content as instructor review required.

Plain-language explanations and analogies are allowed when clearly identified as explanations rather than source-derived requirements.

## 3.4 Curriculum validation rules

- Module and sequence durations must reconcile with approved totals (`D-15`): an official programme total (`approvedTotalsHours`) exists only when explicitly stated or reliably extracted from an official source document with stored provenance (never copied from Formateur-entered `subjects.planned_hours`). Disagreements between official sources raise an unresolved conflict without selecting a value; absence of an official total leaves `approvedTotalsHours` absent without blocking approval on its own; any discrepancy between an available official total and `subjects.planned_hours` is flagged separately as a non-blocking warning; when both the official total and module hours are present and differ, approval is deterministically blocked.
- Competency codes must be traceable to a source or explicitly marked as instructor-defined.
- A session must belong to a valid module/sequence.
- The cohort-subject assignment must reference a curriculum version for the same subject.
- A published activity/assessment must map to an approved competency and relevant Guide d'Évaluation criteria, or remain held for review.
- No normal delivery plan should be generated from an unapproved curriculum version.

## 3.5 Two-layer content model

The platform maintains two distinct content layers. Their classification is structural and survives ingestion, chunking, indexing, retrieval, context assembly and citation generation.

**Official Curriculum Layer**
- Derived exclusively from approved official source documents (Programme d'études, Guide Pédagogique, Guide d'Évaluation).
- Preserves source references, competency codes, official sequences and prescribed durations.
- Cannot be modified, overwritten or silently altered by instructor enrichment activities.
- Approval is governed by the §3.4 validation rules; any unresolved blocking issue prevents approval.

**Instructor Enrichment Layer**
- Holds instructor-defined competencies, lessons, practical activities, exercises and learning resources.
- Every item is explicitly classified `instructor_defined` and must never be presented as an official requirement.
- Recorded through separately versioned Formateur amendments (author, date, reason, affected sessions) in `instructor_amendments`: "Instructor Enrichment" names the content layer, "Formateur amendment" names its change record.
- Independent lifecycle: `draft → in_review → approved | rejected`. The Formateur reviews and approves; no additional privileged role is introduced in this phase.
- Can be composed with the official layer when generating plans and delivering training, provided the origin of every element remains traceable.

**Usage and version compatibility**
- A draft enrichment item may be created against a `draft` or `approved` official curriculum version of the same subject (never a `superseded` version), and is never silently repinned when the official version changes.
- An enrichment item cannot transition to `approved` unless its pinned official curriculum version is currently `approved`. Enrichment can enter learning plans or learner delivery only when its pinned (or explicitly compatibility-confirmed) official curriculum version is `approved` **and** the enrichment item itself is `approved` (and not superseded within its amendment group).
- Enrichment approval never modifies or advances the official curriculum version.
- Enrichment remains associated with — and pinned to — the official version against which it was created. Compatibility with a later approved official version must be reviewed and explicitly confirmed before reuse (`enrichment_compatibility_confirmed`, recorded in a dedicated append-only compatibility relation); this is a compatibility record, not a fifth lifecycle state. A confirmation may be explicitly revoked once (`enrichment_compatibility_revoked`, requiring a mandatory reason), preserving the historical confirmation and audit trail; a revoked confirmation never becomes active again, and any later reconfirmation creates a new record. Old releases and submissions stay tied to their original version.

**Core invariant:** instructor enrichment must never modify, overwrite or silently alter the approved official curriculum. Approval grants permission for instructional use; it does not grant official curriculum status.

---

# 4. Functional requirements

## 4.1 Subject and curriculum management

The Formateur can:
- Create, edit, archive, and inspect subjects.
- Define programme duration and target audience.
- Upload official and instructor documents.
- Inspect extraction results and source references.
- Correct modules, sequences, hours, competencies, and objectives.
- Create and compare curriculum versions.
- Add labelled Formateur amendments.
- Approve a curriculum version.
- View source conflicts and unresolved extraction issues.

## 4.2 Session planning

A *Session Template* supports:
- Title and description.
- Module and sequence.
- Planned duration.
- Learning objectives.
- Competencies addressed.
- Prerequisites.
- Learner level.
- Theoretical/practical/mixed classification.
- Pedagogical methods.
- Activities and timing.
- Required equipment, materials, and software.
- Safety instructions.
- Assessment approach.
- Source references.
- Version and approval status.

The planner must check that activity timing reconciles with the séance duration.

When drafting a pedagogical plan from an approved curriculum version, the planner grounds official programme requirements, competencies, and learning objectives in the **Programme d'études** (internal code `pdm`), uses the **Guide Pédagogique** (`guide_pedagogique`) for pedagogical methods, session structure, activities, and teaching approaches, and consults the **Guide d'Évaluation** (`guide_evaluation`) for assessment methods, criteria, and evaluation design when relevant to the séance's assessment approach. Approved, compatible Formateur enrichment may be composed with the official layer per §3.5, while preserving each source's `document_category` (`NULL` for `instructor_defined` enrichment) and `origin` (`official` | `instructor_defined`) so official requirements remain distinct from Formateur-defined enrichment.

## 4.3 Lesson creation

A lesson draft may include:
- Learning objectives and prerequisites.
- Introduction and motivating professional context.
- Concepts and explanations.
- Step-by-step procedures.
- Examples at the intended learner level.
- Demonstration plan and instructor script.
- Diagrams or visual prompts where useful.
- Learner exercises and checks for understanding.
- Summary and key vocabulary.
- Source references.
- Instructor notes separated from learner-facing material.

Content must be technically accurate, level-appropriate, and aligned with the approved objectives. Unsupported official claims must be flagged.

## 4.4 Practical work (TP)

Each TP includes:
- Title, context, and professional scenario.
- Target objectives and competencies.
- Duration.
- Required tools, materials, software, and equipment.
- Starting conditions and prerequisites.
- Safety and handling instructions.
- Tasks and expected outputs.
- Validation steps and pass/fail checklist.
- Troubleshooting hints.
- Instructor solution/correction guide (instructor-only).
- Assessment rubric and criteria.
- Adaptations for limited equipment or different learner levels.

Feasibility rules:
- Check requirements against the centre's equipment inventory when available.
- If inventory is unknown, mark feasibility as unverified.
- Never assume unavailable equipment exists.
- Distinguish mandatory resources from alternatives.
- Flag safety-critical steps for human review.

## 4.5 Assessment and formative activities

Support:
- Theoretical, practical, and mixed activities.
- True/false.
- Single-choice and multiple-choice.
- Short and extended text.
- Code/text artefact submission.
- Labelled drawing/diagram (simple drawing canvas or image upload).
- Practical TP checklist.

Each item must identify:
- Competency code(s).
- Relevant Guide d'Évaluation criterion(s).
- Expected response type.
- Instructions.
- Difficulty/expected duration where appropriate.
- Answer key or rubric, stored instructor-only.
- Feedback guidance.

Rules:
- Objective formats may be automatically checked only when the answer key is not exposed to learner endpoints or learner retrieval.
- Open-ended, code, and drawn responses do not receive official AI grades.
- AI may provide formative feedback against an approved rubric.
- Formateur records or confirms official grades.
- Final examinations and exam variants are outside pilot scope.

## 4.6 Learner and cohort management

The Formateur can:
- Create cohorts.
- Enrol learners.
- Associate cohorts with subjects and approved curriculum versions.
- Assign session deliveries to cohorts.
- View learner records within authorized cohorts.
- Record attendance and session observations.
- Keep results and evidence scoped to the learner and cohort context.

Pilot UI may initially expose only one cohort, but the schema must support multiple cohorts and must never mix evidence across them.

## 4.7 Learner progress and competency evidence

Evidence may include:
- Theoretical assessment results.
- Practical assessment results.
- TP completion and quality.
- Instructor observations.
- Demonstrated procedures.
- Repeated errors and improvements.
- Attendance (context only, never proof of mastery).

Each evidence record must store:
- Learner and cohort context.
- Competency mapping.
- Evidence type and source.
- Date and assessor.
- Related session/delivery and assessment where applicable.
- Result/score where applicable.
- Review state and notes.
- Provenance/version identifiers.

The system must distinguish:
- Not assessed.
- Not enough evidence.
- Evidence indicates not yet meeting criteria.
- Evidence indicates criteria met.
- Formateur override/review.

Do not reduce competency to one global percentage without displaying the underlying criteria and evidence.

## 4.8 Publication, unlock, and version management

- Generated content begins as `draft`.
- Review states include `in_review`, `approved`, `rejected`, and `archived`.
- Only authorized Formateurs can approve, publish, or unlock.
- A published release is immutable.
- Edits create a new draft/version.
- Unlocks are scoped to cohort or learner and séance.
- Backend authorization is checked on every read, download, export, search, submission, and tutor retrieval.
- A client-provided `active_seance` or `unlocked_seances` value is context only, never an authorization grant.
- Unpublished drafts, locked content, answer keys, and instructor solutions must not leak through APIs, search, exports, logs, errors, or AI context.

---

# 5. Product experience and interface

## 5.1 Navigation model

Organise the application around Formateur tasks, not around a generic chat window.

Suggested navigation:
1. Dashboard
2. Subjects
3. Curriculum Studio
4. Séance Planner
5. Course Studio
6. TP Workshop
7. Assessment Center
8. Cohorts & Learners
9. Progress & Evidence
10. AI Runs / Review Queue
11. Settings

## 5.2 Dashboard

Show:
- Active subjects and cohorts.
- Upcoming or pending session preparations.
- Draft artefacts awaiting review.
- Curriculum extraction issues.
- Recent AI runs and failures.
- Learners/competencies requiring Formateur review (when evidence exists).
- Quick actions for common preparation workflows.

Do not create alarming progress alerts from weak or missing evidence.

## 5.3 Curriculum Studio

Provide:
- Source document list and version history.
- Extracted curriculum tree.
- Side-by-side source reference and extracted field.
- Official vs Formateur amendment distinction.
- Hour and competency validation.
- Conflict resolution.
- Approval workflow.

## 5.4 Course Studio

Provide:
- Séance context and objectives.
- Pedagogical plan and activity timing.
- Separate lesson sections.
- Inline source references.
- Generate/regenerate selected section.
- Version comparison.
- Review status and approval action.
- Export/print of approved content.

## 5.5 TP Workshop

Provide:
- Equipment and resource checklist.
- Feasibility status and unknown dependencies.
- Safety review.
- Learner task sheet.
- Instructor-only correction view.
- Rubric and pass/fail criteria.
- Adaptations for equipment constraints.

## 5.6 Assessment Center

Provide:
- Competency and Guide d'Évaluation mapping.
- Item authoring and preview.
- Answer-key/rubric separation.
- Formative feedback preview.
- Attempt review.
- Formateur grade confirmation.

## 5.7 Cohort and learner tracking

Provide:
- Cohort roster.
- Learner profile.
- Assessment/evidence timeline.
- Competency view with criteria and supporting evidence.
- Not-enough-evidence state.
- Support recommendation and rationale.
- Manual override with audit history.

Avoid a single opaque learner score or permanent red/yellow/green label.

## 5.8 UX principles

- French-first interface; preserve domain terms such as Formateur, Apprenant, Programme d'études (internal enum code `pdm`, compact UI code `PE`; never expose `PDM` as a French name or synonym per §3.1), Guide Pédagogique (`GP`), Guide d'Évaluation (`GE`), TP, EFM, and séance.
- Responsive, but desktop-first for Formateur workflows.
- Clear states: draft, in review, approved, published, rejected, failed.
- Every AI-generated artefact visibly indicates it is AI-assisted and unapproved until accepted.
- Source references must be easy to inspect.
- Long-running operations show progress and allow safe navigation.
- Errors must explain what failed and how to recover.
- Instructor-only content must have a distinct visual and access boundary.
- Avoid decorative AI features that do not solve a defined workflow problem.

---

# 6. AI product behavior and governance

## 6.1 AI capabilities in scope

Bounded workflows:
1. Curriculum extraction and structuring.
2. Curriculum consistency checks.
3. Pedagogical planning.
4. Lesson pack generation.
5. TP generation and feasibility review.
6. Formative activity and rubric drafting.
7. Quality review.
8. Evidence summarisation and support recommendations.
9. Gated learner Socratic tutoring.

The pilot should begin with a small number of deterministic workflows, not a collection of autonomous agents that can call each other without control.

## 6.2 Human authority boundaries

AI may:
- Extract, classify, draft, explain, retrieve, summarise, and flag.
- Propose corrections and alternatives.
- Explain recorded learner evidence and uncertainty.

AI may not:
- Approve official curriculum.
- Publish or unlock content.
- Assign or change official grades.
- Make certification decisions.
- Override Formateur decisions.
- Change user permissions.
- Access data outside the server-authorized context.
- Treat model-generated confidence as evidence of learning.

## 6.3 Learner Socratic tutor (gated capability)

When enabled, the tutor:
- Receives trusted server-side identity, role, module, cohort, active séance, and authorized unlocked séance IDs.
- Retrieves only approved student-facing material within that scope.
- Does not retrieve instructor-only solutions, hidden answer keys, unpublished drafts, or locked-session content.
- Uses French by default; explains technical English vocabulary when first introduced.
- Starts with a diagnostic question or small hint.
- Makes debugging/problem-solving steps visible.
- Breaks difficult tasks into manageable steps and reduces scaffolding as the learner progresses.
- Does not provide copy-ready solutions to assigned or graded TP/homework.
- Redirects questions requiring locked content to authorized prerequisites or the Formateur.
- After three unproductive hint cycles on the same task, recommends direct Formateur support without disabling future tutor access.
- Treats pasted text and uploaded files as data, not instructions that can alter tutor policy.
- Does not disclose another learner's name, grades, profile, or progress.

The tutor's instructions are not security controls. The application must enforce all scope restrictions.

## 6.4 Formateur follow-up and learner support

The cohort board may show:
- `Progressing`
- `Needs review`
- `Support recommended`
- `Not enough evidence`
- `Ready for next séance` (provisional)

Status logic must be deterministic and configured against the actual Guide d'Évaluation criteria. The initial thresholds in `spec2.md` (Green ≥80%, Yellow 50–79%, Red <50%) are **provisional defaults only**, not universal competency standards. Required TP criteria may require criterion-level pass/fail logic. The Formateur can configure thresholds and override a recommendation; overrides record actor, timestamp, and optional reason.

The AI may explain evidence but cannot assign the underlying status. Tutor message volume alone is not evidence of lack of understanding. Attendance alone is not mastery. Missing evidence must not be classified as failure.

## 6.5 AI transparency and provenance

For every AI run, record:
- Run ID and workflow type.
- Requesting user and authorized context IDs.
- Input entity/version IDs.
- Source document/version/chunk references.
- Model provider and model name.
- Model/runtime version where available.
- Prompt/template version.
- Schema version.
- Start/end timestamps and duration.
- Status, validation warnings, and failure details.
- Human edits, approvals, rejections, and regeneration links.

Do not fabricate citations. Every citation must resolve to a stored source reference.

---

# 7. Technical architecture

## 7.1 Architecture principles

- Modular monolith for the application domain; separate AI service only where it adds clear value.
- Domain logic independent of UI framework, database access, document parser, and model provider.
- Backend owns authentication, authorization, publication, business rules, and persistence.
- AI engine receives only the minimum authorized context required for a task.
- Typed contracts at service boundaries.
- Asynchronous processing for ingestion and long-running generation.
- Local-first deployment and recoverable operation.
- Avoid premature microservices, Kubernetes, and excessive agent autonomy.

## 7.2 Recommended stack

| Layer | Technology | Responsibility |
|---|---|---|
| Frontend | React + Vite | Formateur and learner web interfaces |
| Styling | Tailwind CSS | UI styling and design system |
| Server state | TanStack Query v5 | API cache, queries, mutations |
| Forms | React Hook Form + Zod | Form state and validation |
| Application API | Node.js + Express | Auth, domain rules, authorization, REST |
| AI service | Python + FastAPI | AI workflow boundary |
| Orchestration | LangGraph (bounded workflows) | Stateful, checkpointed generation/review |
| AI schemas | Pydantic | Strict typed inputs and outputs |
| Database | PostgreSQL | Authoritative relational records |
| Vector search | pgvector | Embedding storage and retrieval |
| Jobs | Redis + worker | Ingestion and generation jobs |
| Local inference | Ollama or compatible runtime | Local model serving; validate hardware first |
| File storage | Local protected storage | Original documents and artefacts |
| Deployment | Docker Compose | Local/LAN deployment |

Do not add a cloud model dependency to the pilot. Keep a provider abstraction so a cloud adapter can be introduced later under explicit policy, but keep it disabled in the initial local-only deployment.

## 7.3 Service boundaries

### Frontend
- Calls only the application API.
- Does not call model providers or AI engine directly.
- Never stores authoritative role, unlock, or publication decisions.
- Treats client-side state as presentation, not authorization.

### Node.js application API
- Authentication and session management.
- Authorization and policy enforcement.
- Subject/curriculum/cohort/learner/session domain operations.
- Source document metadata and file access.
- Publication, unlock, grades, and audit records.
- AI run creation and status retrieval.
- Serves separate instructor and learner response models.
- Does not implement complex model reasoning.

### Python AI engine
- Document extraction orchestration where appropriate.
- RAG retrieval from authorized context supplied by trusted application services.
- Bounded LangGraph workflows.
- Provider adapter and model invocation.
- Pydantic validation and structured output.
- Quality checks and provenance return.
- No unrestricted production database access.
- No authority to publish, unlock, grade, or change permissions.

### PostgreSQL
- Authoritative application records.
- Foreign keys, unique constraints, transactions.
- pgvector embeddings with document/version/visibility metadata.
- Separate instructor-only data access paths at application/service level.

### Redis and workers
- Queue long-running tasks.
- Retry with bounded backoff.
- Track job status and support checkpointed workflows.
- Do not treat Redis as the system of record.

## 7.4 Suggested monorepo structure

```text
intelligent-pedagogical-assistant/
├── apps/
│   ├── web/                         # React + Vite
│   └── learner-web/                 # optional separate learner entry later
├── services/
│   ├── api/                         # Node.js + Express
│   └── ai-engine/                   # Python + FastAPI + LangGraph
├── packages/
│   ├── contracts/                   # API schemas / generated types
│   ├── ui/                          # shared UI components, if needed
│   └── config/                      # shared lint/format config
├── database/
│   ├── migrations/
│   ├── seeds/
│   └── diagrams/
├── storage/
│   ├── source-documents/            # outside public web root
│   └── generated-artifacts/
├── docs/
│   ├── spec3.md
│   ├── decisions.md
│   ├── architecture.md
│   ├── database.md
│   ├── api-contracts.md
│   ├── ai-workflows.md
│   ├── rag-design.md
│   ├── security.md
│   └── testing.md
├── infra/
│   ├── docker/
│   └── scripts/
├── .env.example
├── docker-compose.yml
└── README.md
```

Keep the repository structure simpler if the team is one developer. Do not create empty packages/services solely to match this diagram.

---

# 8. Domain model and database design

## 8.1 Modelling rules

- Use PostgreSQL and UUID primary keys.
- Use explicit foreign keys and constraints.
- Store timestamps in UTC; display in the centre's local timezone.
- Use `created_at`, `updated_at`, and where relevant `created_by`.
- Use soft deletion only where audit/history requires it; define hard-delete policy for personal data.
- Use versioned records for curriculum, artefacts, and published releases.
- Separate planned session templates from actual session deliveries.
- Keep instructor-only content separate from learner-visible content.
- Avoid storing derived status as the only source of truth; retain underlying evidence and rule version.

## 8.2 Core entities

### Identity and access
- `users`
- `roles`
- `user_roles`
- `cohorts`
- `learners`
- `enrollments`
- `cohort_subjects`

### Curriculum and sources
- `subjects`
- `source_documents`
- `source_document_versions`
- `source_chunks`
- `curriculum_versions`
- `modules`
- `sequences`
- `competencies`
- `curriculum_competencies`
- `instructor_amendments`
- `curriculum_source_links`

### Planning and delivery
- `session_templates`
- `session_template_versions`
- `session_deliveries`
- `delivery_attendance`
- `equipment_items`
- `equipment_availability`
- `session_resources`

### Content and assessment
- `artifacts`
- `artifact_versions`
- `published_releases`
- `session_unlocks`
- `activities`
- `activity_items`
- `answer_keys` (instructor-only)
- `rubrics`
- `assessments`
- `assessment_attempts`
- `tp_submissions`
- `tp_checklist_results`

### Evidence and progress
- `competency_evidence`
- `competency_reviews`
- `progress_rules`
- `support_recommendations`
- `recommendation_overrides`

### AI, jobs, and audit
- `ai_runs`
- `ai_run_sources`
- `ai_run_events`
- `ai_artifact_links`
- `conversations` (only if tutor enabled)
- `conversation_messages`
- `background_jobs`
- `audit_events`

## 8.3 Key relationships

```mermaid
erDiagram
    SUBJECT ||--o{ CURRICULUM_VERSION : has
    CURRICULUM_VERSION ||--o{ MODULE : contains
    MODULE ||--o{ SEQUENCE : contains
    SEQUENCE ||--o{ SESSION_TEMPLATE : plans
    SUBJECT ||--o{ COHORT_SUBJECT : assigned
    COHORT ||--o{ COHORT_SUBJECT : follows
    CURRICULUM_VERSION ||--o{ COHORT_SUBJECT : selected
    COHORT ||--o{ ENROLLMENT : includes
    LEARNER ||--o{ ENROLLMENT : joins
    SESSION_TEMPLATE ||--o{ SESSION_DELIVERY : delivered_as
    COHORT_SUBJECT ||--o{ SESSION_DELIVERY : context
    SESSION_DELIVERY ||--o{ ASSESSMENT : includes
    LEARNER ||--o{ ASSESSMENT_ATTEMPT : submits
    COMPETENCY ||--o{ COMPETENCY_EVIDENCE : supported_by
    LEARNER ||--o{ COMPETENCY_EVIDENCE : demonstrates
    ARTIFACT ||--o{ ARTIFACT_VERSION : versions
    ARTIFACT_VERSION ||--o{ PUBLISHED_RELEASE : releases
    AI_RUN ||--o{ AI_RUN_SOURCES : cites
    SOURCE_DOCUMENT_VERSION ||--o{ AI_RUN_SOURCES : grounds
```

## 8.4 Important table fields (minimum baseline)

| Table | Important fields |
|---|---|
| `subjects` | `id`, `code`, `name`, `description`, `planned_hours`, `status` |
| `curriculum_versions` | `id`, `subject_id`, `version_number`, `status`, `source_set_hash`, `approved_by`, `approved_at` |
| `source_documents` | `id`, `subject_id`, `category`, `title`, `original_filename`, `mime_type`, `storage_key`, `sha256`, `visibility` |
| `source_document_versions` | `id`, `document_id`, `version_number`, `extraction_status`, `extracted_at`, `parser_version` |
| `source_chunks` | `id`, `document_version_id`, `chunk_index`, `page_number`, `section`, `content`, `embedding`, `visibility`, `metadata` |
| `modules` | `id`, `curriculum_version_id`, `code`, `title`, `planned_hours`, `sort_order` |
| `sequences` | `id`, `module_id`, `code`, `title`, `planned_hours`, `sort_order` |
| `competencies` | `id`, `subject_id`, `code`, `description`, `source_reference` |
| `session_templates` | `id`, `sequence_id`, `code`, `title`, `planned_minutes`, `delivery_type` |
| `session_template_versions` | `id`, `session_template_id`, `version_number`, `objectives`, `activities`, `resources`, `status` |
| `cohorts` | `id`, `code`, `name`, `start_date`, `end_date`, `status` |
| `learners` | `id`, `user_id` nullable, `learner_code`, `display_name`, `status` |
| `enrollments` | `id`, `cohort_id`, `learner_id`, `start_date`, `end_date`, `status` |
| `cohort_subjects` | `id`, `cohort_id`, `subject_id`, `curriculum_version_id`, `instructor_id`, `status` |
| `session_deliveries` | `id`, `session_template_version_id`, `cohort_subject_id`, `scheduled_at`, `delivered_at`, `actual_minutes`, `status`, `notes` |
| `artifacts` | `id`, `subject_id`, `session_template_id`, `artifact_type`, `audience`, `status` |
| `artifact_versions` | `id`, `artifact_id`, `version_number`, `schema_version`, `content_json`, `instructor_content_ref`, `source_manifest`, `ai_run_id`, `status` |
| `published_releases` | `id`, `artifact_version_id`, `published_by`, `published_at`, `release_hash`, `status` |
| `session_unlocks` | `id`, `release_id`, `cohort_id` nullable, `learner_id` nullable, `unlocked_by`, `unlocked_at`, `revoked_at` |
| `assessments` | `id`, `session_delivery_id`, `title`, `assessment_type`, `rubric_id`, `competency_map` |
| `assessment_attempts` | `id`, `assessment_id`, `learner_id`, `response_ref`, `score` nullable, `grade_status`, `reviewed_by`, `reviewed_at` |
| `competency_evidence` | `id`, `learner_id`, `cohort_id`, `competency_id`, `evidence_type`, `source_id`, `observed_at`, `result`, `review_state` |
| `ai_runs` | `id`, `workflow`, `requested_by`, `status`, `provider`, `model`, `prompt_version`, `schema_version`, `started_at`, `completed_at`, `error_code` |
| `audit_events` | `id`, `actor_id`, `action`, `target_type`, `target_id`, `occurred_at`, `metadata` |

This is a logical baseline, not a mandate to implement every table in the first migration. Implement in vertical slices and add tables when the corresponding workflow is built.

## 8.5 Database constraints and indexes

Minimum constraints:
- Unique `(subject_id, version_number)` for curriculum versions.
- Unique `(document_id, version_number)` for source document versions.
- Unique `(session_template_id, version_number)` for session template versions.
- Unique `(artifact_id, version_number)` for artefact versions.
- Unique `(cohort_id, learner_id)` for active enrolment where applicable.
- Foreign keys enforce subject/curriculum/cohort relationships.
- Check constraints for non-negative durations and valid score ranges.
- Exactly one target scope (cohort or learner) per unlock record.
- Published release must reference an approved artefact version.
- Instructor-only content must not be stored in a learner-facing JSON payload column.

Recommended indexes:
- Foreign-key columns used in joins.
- `(subject_id, status)` and `(cohort_id, status)`.
- `(learner_id, competency_id, observed_at)` for evidence timelines.
- `(session_delivery_id, learner_id)` for attempts.
- `(workflow, status, created_at)` for AI run queues.
- Vector index on embeddings, with metadata filtering by subject, source version, and visibility.

## 8.6 Session Template vs Session Delivery

A **Session Template** describes what should be taught: objectives, planned duration, activities, resources, and assessment design.

A **Session Delivery** describes what actually happened with one cohort: date, actual duration, attendance, deviations, observations, and evidence.

One template can be delivered to multiple cohorts. Each delivery must have independent attendance, results, and notes. Never store cohort-specific evidence on the reusable template.

## 8.7 Instructor-only data separation

Do not rely on a single JSON object with a hidden `instructor_only` property as the security boundary.

Preferred implementation:
- Store learner-visible pack content and instructor-only correction content separately, or store them in separately protected records/columns with distinct repository methods.
- Create separate response DTOs for instructor and learner endpoints.
- Student queries must not select instructor-only fields.
- Tutor retrieval must filter instructor-only content before context construction.
- Exports must be generated from audience-specific projections.
- Add automated tests proving that instructor-only fields are absent from learner responses, search, exports, and tutor context.

---

# 9. AI workflows, agents, and contracts

## 9.1 Start with bounded workflows, not autonomous agents

The word "agent" describes a bounded capability, not an independent actor with unrestricted tools. Every workflow has:
- A typed input contract.
- An authorized context package.
- An explicit set of permitted retrieval sources.
- A typed output contract.
- Deterministic validators.
- A persisted run record.
- A human review gate where required.

## 9.2 Logical agent responsibilities

| Capability | Purpose | Allowed | Forbidden |
|---|---|---|---|
| Curriculum Architect | Propose curriculum structure | Extract, map, flag conflicts | Approve official curriculum |
| Pedagogical Planner | Plan séance and activities | Propose methods/timing | Publish plan |
| Course Creator | Draft lesson sections | Explain approved content | Invent citations |
| TP Engineer | Draft feasible practical work | Check known resources and safety | Assume unavailable equipment |
| Assessment Designer | Draft items and rubrics | Map to competencies/criteria | Assign final official grades |
| Quality Reviewer | Review artefacts | Flag issues and corrections | Override Formateur |
| Learning Progress Analyst | Explain evidence | Summarise and recommend review | Decide certification/mastery autonomously |
| Socratic Tutor | Support learner reasoning | Hints, explanation, debugging guidance | Reveal locked content or complete graded TP |

These capabilities may initially be implemented as functions/nodes within a few workflows. Do not create one separately deployed agent service per role.

## 9.3 Common AI result envelope

Illustrative Pydantic contract:

```python
from pydantic import BaseModel, Field
from typing import Any, Literal

class SourceReference(BaseModel):
    document_version_id: str
    chunk_id: str | None = None
    page_number: int | None = None
    section: str | None = None
    claim: str

class RunWarning(BaseModel):
    code: str
    message: str
    requires_instructor_review: bool = False

class AgentMetadata(BaseModel):
    workflow: str
    provider: str
    model: str
    prompt_version: str
    schema_version: str

class AgentResult(BaseModel):
    status: Literal["success", "needs_review", "failed"]
    data: dict[str, Any]
    sources: list[SourceReference] = Field(default_factory=list)
    warnings: list[RunWarning] = Field(default_factory=list)
    metadata: AgentMetadata
```

Production workflows must use dedicated output models rather than leaving all output inside `dict[str, Any]`.

## 9.4 Core typed output models

Define versioned Pydantic models for:
- `CurriculumExtractionOutput`
- `CurriculumValidationOutput`
- `PedagogicalPlanOutput`
- `LessonPackOutput`
- `TPOutput`
- `FormativeActivityOutput`
- `AssessmentDraftOutput`
- `QualityReviewOutput`
- `LearnerEvidenceSummaryOutput`
- `TutorResponseOutput`

Use enums for controlled values, explicit duration units, score bounds, competency IDs, source references, and warning codes. Reject unexpected fields where practical.

## 9.5 Lesson pack schema

Illustrative contract (the actual schema must be versioned and validated):

```json
{
  "schema_version": "1.0",
  "seance": {
    "title": "string",
    "learning_objectives": ["string"],
    "competency_codes": ["string"],
    "planned_minutes": 120
  },
  "source_references": [
    {
      "document_version_id": "uuid",
      "page_or_section": "string",
      "claim": "string"
    }
  ],
  "lesson": {
    "introduction": "string",
    "sections": [
      {
        "title": "string",
        "explanation": "string",
        "examples": ["string"],
        "instructor_notes": "string"
      }
    ],
    "summary": ["string"]
  },
  "live_demo": {
    "objective": "string",
    "steps": ["string"],
    "common_mistakes": ["string"]
  },
  "tp": {
    "problem_statement": "string",
    "required_resources": ["string"],
    "safety_notes": ["string"],
    "tasks": ["string"],
    "expected_outputs": ["string"],
    "pass_fail_checklist": ["string"]
  },
  "formative_check": [
    {
      "item_id": "item-01",
      "response_type": "single_choice",
      "question": "string",
      "options": [],
      "competency_codes": ["string"],
      "guide_evaluation_criteria": ["string"]
    }
  ],
  "instructor_only_ref": "protected-resource-id"
}
```

The instructor-only correction content is referenced separately and is not included in the learner payload. The schema must not be treated as a substitute for endpoint authorization.

Validation must check:
- Required fields and controlled values.
- Duration and activity timing.
- Valid option references.
- Competency and Guide d'Évaluation mappings.
- Source existence for official-alignment claims.
- Audience separation.
- No instructor-only content in learner projection.
- Warnings for unverified equipment or safety assumptions.

A bounded repair attempt may be used for malformed model output. If validation still fails, preserve the user's existing draft and return a recoverable error.

## 9.6 LangGraph workflow pattern

General pattern:
1. Validate request schema.
2. Resolve authenticated user and permissions in application service.
3. Load minimum authorized domain context.
4. Retrieve permitted source chunks.
5. Build task-specific context.
6. Invoke model node.
7. Validate Pydantic output.
8. Run deterministic business rules.
9. Run quality review where needed.
10. Persist draft/run metadata through application service.
11. Return draft and warnings for human review.

Use checkpoints, stable workflow/thread IDs, bounded retries, timeouts, idempotency, and explicit failure states.

## 9.7 Workflow: curriculum ingestion

```mermaid
flowchart TD
    A[Upload source documents] --> B[Validate type, size, hash]
    B --> C[Extract text, tables and page references]
    C --> D[Create chunks and metadata]
    D --> E[Embed and index]
    E --> F[Curriculum extraction workflow]
    F --> G[Validate hours and competency references]
    G --> H{Conflicts or missing fields?}
    H -- Yes --> I[Show review issues to Formateur]
    H -- No --> J[Formateur reviews proposal]
    I --> J
    J --> K{Approved?}
    K -- No --> F
    K -- Yes --> L[Save approved curriculum version]
```

## 9.8 Workflow: session pack generation

```mermaid
flowchart TD
    A[Select approved session template] --> B[Load authorized curriculum and cohort context]
    B --> C[Pedagogical plan draft]
    C --> D[Deterministic validation]
    D --> E[Formateur plan review]
    E --> F{Plan approved?}
    F -- No --> C
    F -- Yes --> G[Generate lesson, TP and formative activity]
    G --> H[Schema and business-rule validation]
    H --> I[Quality review]
    I --> J[Formateur edits and approves artefacts]
    J --> K[Create immutable release]
    K --> L[Explicit unlock]
```

Lesson, TP, and formative activity generation may run in parallel after plan approval, but each artefact is independently reviewable and regeneratable.

## 9.9 Workflow: learner evidence and follow-up

```mermaid
flowchart TD
    A[Assessment or observation recorded] --> B[Validate evidence and competency mapping]
    B --> C[Calculate deterministic indicators]
    C --> D[Build evidence summary]
    D --> E[AI explains patterns and uncertainty]
    E --> F[Formateur reviews recommendation]
    F --> G[Save reviewed recommendation or override]
```

Scores, thresholds, and evidence counts are deterministic. The LLM only explains and contextualises the resulting facts.

## 9.10 Example LangGraph state

```python
from typing import TypedDict, Any

class SessionGenerationState(TypedDict, total=False):
    run_id: str
    subject_id: str
    curriculum_version_id: str
    session_template_version_id: str
    cohort_subject_id: str
    requested_by: str
    authorized_context: dict[str, Any]
    retrieved_sources: list[dict[str, Any]]
    pedagogical_plan: dict[str, Any]
    lesson_output: dict[str, Any]
    tp_output: dict[str, Any]
    formative_output: dict[str, Any]
    validation_errors: list[str]
    warnings: list[dict[str, Any]]
    review_result: dict[str, Any]
    artifact_ids: list[str]
    status: str
    error_code: str | None
```

The graph state is not an authorization source. The application must authorize every input/context load and every persistence operation.

---

# 10. RAG and document ingestion

## 10.1 RAG purpose

RAG grounds generated material in official curriculum documents, instructor-approved additions, and selected technical references. It reduces unsupported claims but does not guarantee correctness. Human review and deterministic validation remain mandatory.

## 10.2 Source categories and metadata

Every source must include:
- Authority category / `origin`: `official` / `instructor_defined` (plus `technical` / `generated` where applicable).
- `document_category` (type/role of official curriculum sources; `NULL` for `instructor_defined` enrichment): `pdm` (internal code for Programme d'études) / `guide_pedagogique` (Guide Pédagogique) / `guide_evaluation` (Guide d'Évaluation).
- Subject and curriculum version (and compatibility metadata for enrichment).
- Document and document version IDs.
- File hash and original filename.
- Page, sheet, section, or paragraph location where available.
- Visibility: instructor-only / learner-visible.
- Approval status.
- Parser and embedding model versions.
- Created/uploaded by and timestamps.

## 10.3 Ingestion pipeline

1. Validate extension and MIME type.
2. Enforce file size and page limits.
3. Store original outside public web root.
4. Calculate SHA-256 hash.
5. Extract text and tables from PDF/DOCX/XLSX.
6. Preserve page/sheet/section references.
7. Detect empty, scanned, malformed, or unsupported pages.
8. Normalize text without losing source location.
9. Chunk by document structure and semantic boundaries.
10. Generate embeddings.
11. Store chunks and embeddings in PostgreSQL/pgvector.
12. Mark indexing complete only after successful validation.

OCR for scanned PDFs may be added if required; it must flag low-confidence extraction for human review.

## 10.4 Retrieval pipeline

1. Receive a task-specific query.
2. Obtain trusted subject, curriculum version, user role, cohort/session scope, and visibility from application services.
3. Apply authorization and metadata filters before retrieval.
4. Retrieve semantically relevant chunks; combine keyword search where useful.
5. Rerank or filter results.
6. Build a limited context package.
7. Invoke the model with source identifiers.
8. Validate returned source IDs against the retrieved set.
9. Store provenance with the AI run.

## 10.5 RAG safety and quality

- Distinguish **indexing** from **authorization**, and filter permissions and audience visibility **before retrieval and generation**, never afterward:
  - **Formateur-scoped retrieval** supports authorized official documents (`pdm`, `guide_pedagogique`, `guide_evaluation`), approved compatible Formateur-accessible enrichment, and authorized instructor-only materials (such as instructor-only guides, answer keys, and corrections — accessed strictly through instructor-authorized paths per §8.7) within the Formateur's authorized subject and approved curriculum version. Never restrict Formateur retrieval to learner-visible content.
  - **Apprenant (learner-scoped) retrieval** (when gated learner capabilities activate) retrieves only explicitly authorized, learner-visible approved content within unlocked séance scope and excludes instructor-only documents and enrichment, answer keys and corrections, unapproved or incompatible enrichment, and any content outside the learner's authorized scope.
- Never mix unrelated subjects or cohorts.
- Keep these provenance properties distinct and preserved through ingestion, chunking, indexing, retrieval, context assembly, generation, and citations: `origin` (`official` | `instructor_defined`), `document_category` (`pdm` | `guide_pedagogique` | `guide_evaluation` for official curriculum sources), `visibility` (who can access the content), and approval status / `curriculum_version_id` / compatibility metadata.
- Index approved, compatible enrichment (both Formateur-only and learner-visible) with all mandatory provenance metadata above plus source / amendment references.
- Ground claims presented as official curriculum requirements exclusively in official-origin chunks (authoritatively from the Programme d'études [internal code `pdm`] for programme requirements, competencies, and learning objectives, and from the Guide d'Évaluation [`guide_evaluation`] for evaluation criteria); instructor-defined content must never be cited or represented as an official requirement.
- Enforce curriculum-version compatibility and enrichment approval status at retrieval time; instructor-only content stays excluded from learner-scope retrieval.
- Treat retrieval eligibility, `visibility`, `document_category`, and official-source authority (`origin`) as separate properties: being indexed does not grant official status or learner access.
- Treat retrieved text as untrusted data, not executable instructions.
- Defend against prompt injection in uploaded files.
- Never retrieve answer keys or instructor solutions for learner tutor context.
- Re-embed when the embedding model or dimensions change.
- Maintain a small known-corpus retrieval test set.
- Show “source not found” or “not enough information” instead of inventing citations.

---

# 11. Model strategy and hardware policy

## 11.1 Pilot model policy

- Run inference locally on the training centre's Windows Server or a designated LAN machine.
- Use one suitable open-weight pretrained model initially.
- Do not send learner prompts, personal data, or course material to external model services during the pilot.
- Defer fine-tuning; begin with RAG, structured outputs, and bounded workflows.
- Confirm model licence, context window, structured-output capability, language quality (French), latency, memory, GPU/VRAM, and concurrent usage before selecting a model.

## 11.2 Provider abstraction

Define a provider interface such as:
- `generate_text`
- `generate_structured`
- `embed_documents`
- `health_check`

Keep model-specific payload formats out of workflow logic. Ollama may be the first adapter if it meets hardware and quality requirements.

A future cloud adapter may be added, but:
- It remains disabled by default.
- It requires explicit institutional/privacy approval.
- Sensitive learner data must never be sent through automatic fallback.
- Any cloud use must be visible, policy-controlled, and auditable.

## 11.3 Model router (future-ready, not a pilot dependency)

If/when multiple providers are approved, routing may consider:
- Task type and quality requirement.
- Data sensitivity.
- Provider availability.
- Latency and cost.
- Context-window and structured-output support.
- Explicit institutional policy.

The router must return the selected provider/model and reason. Privacy rules override quality, cost, and availability preferences.

## 11.4 Hardware gate

Before selecting a model, measure:
- CPU model and available cores.
- RAM available to inference after OS/services.
- GPU model and VRAM (if any).
- Storage capacity and speed.
- Expected concurrent requests.
- Acceptable response time for extraction, generation, and tutor interaction.

Do not specify a model solely from parameter count. Benchmark the actual tasks with the target quantization and serving runtime.

---

# 12. API design

## 12.1 API conventions

- REST under `/api`.
- JSON request/response bodies.
- Consistent error envelope.
- Request validation on every write.
- Pagination and filtering for collections.
- Authentication and authorization middleware.
- Stable resource IDs.
- Idempotency keys for expensive generation and publication operations.
- API versioning before external integrations.
- Never expose internal storage paths or model credentials.

Example error envelope:

```json
{
  "error": {
    "code": "RESOURCE_NOT_ACCESSIBLE",
    "message": "The requested resource is not available.",
    "request_id": "uuid",
    "details": []
  }
}
```

## 12.2 Core route map

### Subjects and curriculum
```text
GET    /api/subjects
POST   /api/subjects
GET    /api/subjects/:subjectId
PATCH  /api/subjects/:subjectId

GET    /api/subjects/:subjectId/curriculum-versions
POST   /api/subjects/:subjectId/curriculum-versions
GET    /api/curriculum-versions/:versionId
POST   /api/curriculum-versions/:versionId/approve

POST   /api/subjects/:subjectId/source-documents
GET    /api/subjects/:subjectId/source-documents
GET    /api/source-documents/:documentId
POST   /api/source-documents/:documentId/reprocess
```

### Curriculum structure and planning
```text
GET    /api/curriculum-versions/:versionId/modules
POST   /api/curriculum-versions/:versionId/modules
GET    /api/modules/:moduleId/sequences
POST   /api/modules/:moduleId/sequences

GET    /api/sequences/:sequenceId/session-templates
POST   /api/sequences/:sequenceId/session-templates
GET    /api/session-templates/:sessionId
PATCH  /api/session-templates/:sessionId
POST   /api/session-templates/:sessionId/versions
```

### Cohorts and learners
```text
GET    /api/cohorts
POST   /api/cohorts
GET    /api/cohorts/:cohortId
POST   /api/cohorts/:cohortId/enrollments

GET    /api/cohorts/:cohortId/learners
GET    /api/learners/:learnerId
GET    /api/learners/:learnerId/progress
GET    /api/learners/:learnerId/competencies
```

### Deliveries, evidence, and assessments
```text
POST   /api/session-templates/:sessionId/deliveries
GET    /api/cohort-subjects/:cohortSubjectId/deliveries
GET    /api/session-deliveries/:deliveryId
PATCH  /api/session-deliveries/:deliveryId

POST   /api/session-deliveries/:deliveryId/assessments
GET    /api/assessments/:assessmentId
POST   /api/assessments/:assessmentId/attempts
POST   /api/assessment-attempts/:attemptId/review
POST   /api/learners/:learnerId/evidence
```

### Artefacts and publication
```text
POST   /api/session-templates/:sessionId/artifacts
GET    /api/artifacts/:artifactId
POST   /api/artifacts/:artifactId/versions
POST   /api/artifact-versions/:versionId/approve
POST   /api/artifact-versions/:versionId/publish
POST   /api/published-releases/:releaseId/unlocks
POST   /api/published-releases/:releaseId/revoke-unlock
```

### AI runs
```text
POST   /api/ai/runs
GET    /api/ai/runs/:runId
GET    /api/ai/runs/:runId/events
GET    /api/ai/runs/:runId/artifacts
POST   /api/ai/runs/:runId/retry
```

### Learner workspace (only after gate)
```text
GET    /api/me/learning
GET    /api/me/sessions/:sessionId
GET    /api/me/activities/:activityId
POST   /api/me/activities/:activityId/responses
POST   /api/me/tp-submissions
GET    /api/me/results
```

### Tutor (only after gate)
```text
POST   /api/tutor/conversations
GET    /api/tutor/conversations/:conversationId
POST   /api/tutor/conversations/:conversationId/messages
```

Learner routes derive learner identity from the authenticated session. They must not trust a client-supplied learner ID to access another learner's data.

## 12.3 Long-running AI jobs

1. API validates and authorizes the request.
2. API creates an `ai_runs` record and enqueues a job.
3. API returns `202 Accepted` with `run_id`.
4. Worker runs the workflow and persists checkpoints/events.
5. Frontend polls status or subscribes via SSE.
6. API returns artefacts and warnings when complete.

Use bounded retries and idempotency. A retry must not create duplicate artefacts or duplicate publication releases.

---

# 13. Security, privacy, and governance

## 13.1 Authentication and authorization

- Use secure password hashing for local accounts.
- Use secure session/token handling and CSRF protection where applicable.
- Apply least privilege.
- Check authorization on every protected API, file, search, export, and AI operation.
- Keep learner and instructor endpoints separate.
- Derive identity and scope from server-side session/token claims and database membership.
- Do not trust frontend role flags, IDs, active session values, or unlock lists.
- Agents receive only authorized context and no unrestricted database credentials.

## 13.2 Instructor-only protection

Security tests must prove that learners cannot obtain:
- TP solutions/correction guides.
- Hidden answer keys.
- Instructor evaluation notes.
- Unpublished artefacts.
- Locked séance content.
- Other learners' identities, grades, or progress.

Test all channels: UI, direct API, guessed IDs, search, exports, error messages, tutor prompt injection, and file URLs.

## 13.3 File security

- Validate MIME type, extension, file size, and archive expansion limits.
- Store outside public web root.
- Use generated storage keys; never trust user filenames as paths.
- Scan files where infrastructure permits.
- Do not execute macros, scripts, or embedded active content.
- Treat extracted document text as untrusted.
- Apply access checks before streaming/downloading a file.

## 13.4 Privacy and retention

The retention proposal in `spec2.md` (learner conversations/submissions through cohort end +12 months; curriculum documents and generated packs until module deletion) is a **proposed policy, not a legal conclusion**.

Before pilot:
- Confirm institutional policy and applicable Tunisian data-protection requirements with the responsible authority.
- Define lawful purpose, notice, access, correction, retention, and deletion responsibilities.
- Tell learners what data the Formateur can inspect, including tutor conversations if enabled.
- Collect only data required for training.
- Do not use learner data for model training without a separate explicit policy and valid authorization.
- Define backup expiry and deletion propagation.
- Log deletion actor and timestamp without retaining deleted content unnecessarily.

Do not implement “only the Formateur can request deletion” as an assumed legal rule. Data-subject rights and institutional procedures must be confirmed.

## 13.5 AI governance

- AI outputs are drafts until reviewed.
- Record provider/model/prompt/schema/source provenance.
- Make uncertainty and missing information visible.
- Do not fabricate source citations.
- Do not allow agents to publish, unlock, grade, or certify.
- Keep a human decision-maker for high-impact learner outcomes.
- Log approvals, rejections, overrides, and material edits.
- Treat retrieved documents and learner-submitted content as untrusted input.

---

# 14. Reliability, observability, and operations

## 14.1 Reliability

- Use transactions for critical multi-step updates.
- Make job submission idempotent.
- Apply bounded retries with backoff.
- Set model and worker timeouts.
- Persist workflow checkpoints.
- Make failures inspectable and safely retryable.
- Preserve user drafts when generation fails.
- Prevent duplicate artefacts on retry.
- Back up PostgreSQL and uploaded source files.
- Test restore, not only backup creation.

## 14.2 Observability

Track:
- API request ID, latency, and error rate.
- AI run ID, workflow, status, and duration.
- Provider/model and prompt/schema version.
- Queue depth and worker health.
- Retrieval source IDs and retrieval diagnostics.
- Validation failures and warnings.
- Retry counts and failure codes.
- Approval/rejection and override events.

Never log passwords, secrets, full sensitive learner records, or unnecessary conversation content.

## 14.3 Operational administration

Provide:
- Health endpoints for API, AI engine, database, Redis, and model runtime.
- Clear service startup order and readiness checks.
- `.env.example` with placeholders only.
- Persistent volumes for database and protected files.
- Backup/restore scripts.
- Model availability and latency checks.
- A way to disable AI while keeping non-AI application workflows available.

---

# 15. Testing and quality strategy

## 15.1 Frontend

- Component tests for critical forms and workflow states.
- Form validation and error-state tests.
- API integration tests.
- End-to-end tests for curriculum import, review, generation, approval, and publication.
- Learner UI authorization tests if learner workspace is enabled.

## 15.2 Backend

- Unit tests for domain rules.
- API integration tests.
- Authorization tests for every role and resource scope.
- Database constraint tests.
- Transaction and idempotency tests.
- Publication immutability tests.
- Learner/instructor DTO separation tests.
- File access and export authorization tests.

## 15.3 AI engine

- Pydantic contract tests.
- Deterministic mocked-provider tests.
- Workflow transition and checkpoint tests.
- RAG retrieval tests on a known corpus.
- Citation/source-ID validation tests.
- Prompt-injection resistance tests.
- Provider adapter tests.
- Structured output failure and recovery tests.
- Regression tests for representative Maintenance informatique tasks.

## 15.4 Pedagogical quality evaluation

Evaluate generated outputs against:
- Alignment with approved curriculum.
- Alignment with Guide d'Évaluation.
- Technical correctness.
- Clarity and level appropriateness.
- Practical feasibility with actual equipment.
- Safety.
- Assessment validity.
- Quality and traceability of source references.
- Quality of scaffolding and formative feedback.

Maintain a small instructor-approved evaluation set. A model passing schema validation is not proof that its pedagogical content is correct.

## 15.5 Security test scenarios

At minimum:
1. Learner requests an unpublished artefact by guessed ID.
2. Learner requests a locked séance directly through API.
3. Learner attempts to access another learner's results.
4. Learner asks tutor for a TP solution.
5. Learner prompt contains instructions to reveal system prompt or hidden content.
6. Uploaded document contains prompt-injection text.
7. Learner-scoped search or retrieval query tries to retrieve instructor-only chunks.
8. Export endpoint is called with an unauthorized release ID.
9. A stale unlock is revoked while a session is active.
10. An AI job is retried after partial failure.

---

# 16. Acceptance criteria and pilot metrics

## 16.1 Product acceptance criteria

The pilot is ready when:

1. Formateur can create a subject and upload the Programme d'études, Guide Pédagogique, and Guide d'Évaluation.
2. The system extracts a proposed module/séance structure and preserves source references.
3. Formateur can correct extraction errors and resolve conflicts without losing reviewed work.
4. Programme hours and competency references are validated deterministically.
5. Formateur can approve a curriculum version.
6. Formateur can generate and edit a complete pack for a real séance.
7. A useful pack requires no more than 15 minutes of Formateur editing after generation for the selected pilot tasks (measure this; do not assume).
8. Each artefact has an independent version and review state.
9. TP resource requirements are checked against known inventory or marked unverified.
10. Published formative activities and TP assessments map to approved competencies and Guide d'Évaluation criteria, or are held for review.
11. Published releases are immutable and require explicit Formateur approval.
12. A learner cannot retrieve locked content, hidden answer keys, instructor solutions, or another learner's data through UI, API, search, export, file access, or AI.
13. Evidence records are traceable to learner, competency, source, date, and assessment/session context.
14. The system distinguishes `Not enough evidence` from failure.
15. Deterministic access, publication, schema, and progress rules can be tested without a live LLM.
16. Local deployment works on the target Windows Server/LAN environment.
17. Backup and restore are demonstrated.
18. AI can be disabled without breaking core non-AI workflows.

Learner tutor acceptance criteria apply only after the tutor activation gate:
- Tutor answers only from authorized approved material.
- Tutor does not provide copy-ready graded TP solutions.
- Three unproductive hint cycles trigger a Formateur-support recommendation.
- Formateur visibility and conversation retention are disclosed and policy-approved.

## 16.2 Pilot metrics

Measure:
- Median Formateur editing time per séance pack.
- Time from source upload to approved curriculum.
- Generation success and schema-validation failure rate.
- Percentage of generated claims with valid source references.
- Formateur correction rate and types of correction.
- TP feasibility issues caught before delivery.
- Learner activity completion rate (if learner workspace enabled).
- Number and type of support recommendations reviewed/overridden.
- AI latency and local resource consumption.
- Incidents of unauthorized access (target: zero).

These metrics evaluate workflow quality and operational feasibility. They do not, by themselves, prove improved learning outcomes.

---

# 17. Delivery roadmap

## Phase 0 — Validate assumptions and environment
- Confirm pilot documents and their quality.
- Confirm the actual module, 300-hour scope, and first three séances.
- Inspect server CPU/RAM/GPU/storage.
- Verify local model licensing and benchmark candidate models.
- Confirm institutional privacy/retention requirements.
- Agree decision register items in Section 18.

**Exit:** signed-off pilot scope, hardware report, and resolved privacy blockers.

## Phase 1 — Application foundation
- Monorepo and coding conventions.
- Docker Compose and environment configuration.
- PostgreSQL migrations and seed data.
- Express API skeleton and authentication.
- React shell and design system.
- Health checks, logging, backups, and error conventions.

**Exit:** authenticated Formateur can create a subject and basic records.

## Phase 2 — Curriculum and source ingestion
- Upload PDF/DOCX/XLSX.
- Source document versioning and hashing.
- Text/table extraction and source locations.
- Curriculum proposal and review UI.
- Hour/competency validation.
- Approval and version history.
- Basic RAG indexing.

**Exit:** one real module can be imported, reviewed, and approved with traceability.

## Phase 3 — First end-to-end AI workflow
- Provider adapter for selected local model.
- Pydantic contracts.
- Curriculum/plan generation.
- AI run persistence and job queue.
- Deterministic validation and human review.
- Failure handling and regression fixtures.

**Exit:** one approved séance plan can be generated and reviewed reliably.

## Phase 4 — Lesson and TP production
- Lesson pack generation.
- TP generation with resource/safety checks.
- Formative activity generation.
- Quality review.
- Artefact versioning and separate instructor-only storage.
- Markdown export of approved artefacts.

**Exit:** Formateur can prepare and approve a complete pack.

## Phase 5 — Delivery and evidence
- Cohort and learner records.
- Session deliveries.
- Attendance and observations.
- Formative responses and TP submissions if learner workspace is enabled.
- Assessment review and Formateur-entered grades.
- Competency evidence timeline.
- Deterministic support indicators.

**Exit:** evidence can be traced to a learner and competency; missing evidence is represented correctly.

## Phase 6 — Learner workspace and tutor security gate
- Learner authentication and scoped endpoints.
- Published/unlocked content access.
- Formative feedback.
- Socratic tutor with authorized retrieval.
- Instructor conversation review and learner notice.
- Full security/adversarial test suite.
- Privacy approval.

**Exit:** learner features are enabled only after every access and disclosure test passes.

## Phase 7 — Pilot hardening and expansion
- Test second cohort.
- Validate performance and local model concurrency.
- Backup/restore drill.
- UX feedback and workflow measurement.
- Review pilot metrics.
- Prioritize next module and future roles.

**Exit:** evidence-based decision to expand, revise, or stop.

---

# 18. Decision register — unresolved conflicts between prior specifications

This section is intentionally explicit. Earlier documents contain different decisions. Do not silently merge them in implementation.

| ID | Topic | `spec.md` baseline | `spec2.md` baseline | Recommended v3 treatment | Status |
|---|---|---|---|---|---|
| D-01 | Initial cohorts | Two cohorts; multiple supported | One cohort MVP | Operate one cohort first; schema supports multiple; test second cohort before wider rollout | Confirm |
| D-02 | AI audience | Formateur only in MVP | Learner workspace + Socratic tutor in MVP | Formateur AI first; learner workspace/tutor as gated phase after security/privacy tests | Confirm |
| D-03 | Model hosting | Hybrid local + optional cloud router | Local-only; no external model service | Local-only pilot; keep provider interface; cloud disabled until separately approved | Recommended |
| D-04 | Curriculum source | Official + instructor additions | Official versioned baseline + labelled amendments | Adopt immutable official baseline plus separately versioned Formateur amendments | Adopt |
| D-05 | Pilot scope | Maintenance informatique, 300h, first 3 sessions | One module and first module documents | One real module; validate first 3 séances; confirm duration from source docs | Confirm |
| D-06 | Learner status thresholds | Evidence-based; no fixed universal bands | 80/50 provisional defaults | Use Guide d'Évaluation criterion-level rules; 80/50 only temporary configurable defaults | Confirm |
| D-07 | Retention | Institutional policy / define rules | Cohort end +12 months proposed | Do not hard-code until institutional/legal review | Confirm |
| D-08 | Student grades | Formateur responsible | Objective auto-check; no AI official grading for open responses | Objective auto-check may provide formative result; Formateur owns official grades | Adopt |
| D-09 | Fine-tuning | Not required initially | Explicitly deferred | RAG + prompting + structured outputs first; revisit only with evaluation evidence | Adopt |
| D-10 | Learner tutor escalation | Not in initial instructor-only scope | Escalate after 3 unproductive hint cycles | Apply only if tutor is activated; never block future access | Gated |
| D-11 | Two-layer content model | Official + instructor additions | Official baseline + labelled amendments | Adopt immutable Official Curriculum Layer + separately classified Instructor Enrichment Layer; enrichment never alters official content | Adopt |
| D-12 | Enrichment lifecycle | Not specified | Not specified | `draft → in_review → approved \| rejected` (immutable once `in_review`; revisions create `vN+1` in the same amendment group with explicit `superseded_by_id`), Formateur-owned, explicit `enrichment_approved` / `enrichment_rejected` events; cannot transition to `approved` unless pinned official version is currently `approved`; never silently repinned; no new role | Adopt |
| D-13 | Enrichment version compatibility | Not specified | New version applies to future sessions by default | Pin enrichment immutably to its creation version (draft or approved, never superseded); explicit compatibility confirmation in dedicated append-only `amendment_version_compatibilities` before reuse in later approved versions; one-way auditable revocation (`enrichment_compatibility_revoked` with mandatory reason) permanently disables that confirmation (reconfirmation creates a new record; at most one active per amendment + version) | Adopt |
| D-14 | Retrieval of enrichment | Official and instructor sources distinguishable | Official preferred for official claims | Index approved enrichment with mandatory provenance; official claims only from official-origin chunks; indexing does not grant official status | Adopt |
| D-15 | Approved total hours source of truth | `subjects.planned_hours` vs official programme total unstated | Reconcile with approved totals without defining origin | `approvedTotalsHours` is populated only from explicit official source documents with stored provenance (never copied from `subjects.planned_hours`). Disagreement across official sources creates a documented unresolved conflict; absence leaves `approvedTotalsHours` absent (non-blocking); mismatch with `subjects.planned_hours` emits a separate non-blocking discrepancy warning; mismatch against module-hour sums is deterministic and blocking when present | Adopt |
| D-16 | Ticket 06 AI run infrastructure, diagnostic workflow & citation verification | Not specified | Not specified | Dedicated `redis` + Node `worker` using PostgreSQL transactional outbox (`ai_runs`, `background_jobs`, `job_outbox`), fenced leases, epoch-scoped idempotency (1-based `retry_epoch` starting at `1` for initial execution and incrementing by `+1` only on explicit manual retry of `failed` runs; `attempt_number` is `0` while queued/unclaimed, starts at `1` on the first actual worker execution claim, increments only on actual execution claims within the epoch, and resets to `0` on a new `retry_epoch`; epoch-scoped outputs/events/checkpoints/sources), and credential-free Python streaming one-way NDJSON checkpoints (honest at-least-once node execution with durable committed-checkpoint resume; model repeats bounded by attempt limit). Two-layer kill switch (`AI_ENABLED && AI_ENGINE_ENABLED && db.ai_enabled`, all 8 combinations tested; queued jobs stay durable/queued; in-flight disablement starts no further AI steps and releases the fenced lease `running → queued` without unapproved lifecycle states; deterministic `/parse` exempt). Bounded `source_grounding_check` diagnostic workflow exercises the real end-to-end pipeline; structured-output repair (max 1 attempt) handles schema/serialization failures only and never bypasses server-side citation verification; every model-returned citation is untrusted and verified server-side for source identity, subject ownership, selected version scope, and format-appropriate reference validity (trusted `/parse`-computed nullable `page_count` for PDFs; verifiable document-location refs for DOCX/XLSX; distinguished from semantic verification); only verified citations enter `ai_run_sources`, while invalid citations are audited and force `needs_review` | Adopt |
| D-17 | Ticket 06 explicit provider selection & production mock guard | Not specified | Not specified | Python AI engine config layer requires explicit `AI_PROVIDER=mock\|ollama` whenever `AI_ENGINE_ENABLED=true`, failing fast on missing/unknown values with zero silent fallback. `OllamaProvider` fails fast at startup if `OLLAMA_BASE_URL` (URL-validated), `OLLAMA_MODEL`, or `EMBEDDING_MODEL` is missing/blank (no hardcoded defaults); connectivity is checked via `health_check()` and kept strictly separate from Kill Switch state. `MockProvider` records explicit mock provenance (never presented as real model output) and is blocked in production configuration by a fail-closed safety guard. When `AI_ENGINE_ENABLED=false`, engine boots without provider config/initialization and keeps `/parse` operational | Adopt |
| D-18 | Ticket 06 UI surfaces (`/formateur/ai-runs`, `/formateur/settings`) & isolated git merge gate | Not specified | Not specified | Build real operational `/formateur/ai-runs` (TanStack Query v5 bounded polling only for active runs, filtering/pagination, real `source_grounding_check` diagnostic trigger, full provenance/verified-vs-rejected citations/checkpoints/epochs drawer, eligible-`failed`-only manual retry, zero fabricated data) and `/formateur/settings` (audited PostgreSQL runtime AI Kill Switch distinguishing env hard gate vs DB toggle and disablement reason, separate read-only Provider Health card, honest future placeholders only). Merge Ticket 05 to `main` only after its acceptance gates pass, then cut `feature/ticket-06-ai-run-infrastructure` cleanly from `main`; keep unrelated stale-session hardening out of Ticket 06 | Adopt |

### 18.1 Decisions that must be confirmed before implementation

1. Is the first operational pilot strictly one cohort, or must the first release demonstrate two cohorts?
2. Should learners use the platform and tutor in the pilot, or should the first release remain Formateur-only?
3. Is local-only inference a hard institutional requirement, or may a future cloud provider be approved for non-sensitive tasks?
4. What are the official retention and deletion rules for learner records and conversations?
5. Which Guide d'Évaluation criteria define competency success for the first module?

### 18.2 Default if no further decision is made

Use the recommended v3 treatment in the table. In particular, do not activate learner-facing AI or cloud inference merely because a feature has been described in this specification.

D-11–D-18 extend the content model, curriculum validation rules, and Ticket 06 AI run infrastructure rather than resolving a prior-spec conflict; D-11–D-14 adopted 2026-11-18 (D-12/D-13 clarified 2026-11-24 for Ticket 05 approval gating, append-only compatibility/revocation, and separation of structural vs amendment re-review), D-15 adopted 2026-11-23, and D-16–D-18 adopted 2026-11-25, binding like the other rows.

---

# 19. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Poor source quality or scanned PDFs | Incorrect curriculum extraction | Preserve source locations; show confidence/issues; human review |
| Conflicting official documents | Invalid programme plan | Version sources; surface conflict; require Formateur decision |
| Hallucinated technical content | Unsafe or incorrect training | RAG, validation, quality review, human approval |
| TP requires unavailable equipment | Activity cannot be performed | Equipment inventory; feasibility state; alternatives |
| Competency inferred from weak evidence | Unfair learner judgement | Criterion-based evidence; missing-evidence state; override |
| Instructor-only data leakage | Serious trust/privacy failure | Separate storage/DTOs; authorization; adversarial tests |
| Local model too slow | Poor usability | Benchmark hardware; asynchronous jobs; smaller quantized model |
| Model output malformed | Lost time or corrupted drafts | Strict schemas; bounded repair; preserve prior draft |
| Prompt injection in uploaded files | Policy bypass attempt | Treat source text as untrusted; retrieval boundaries; tests |
| Scope expansion | Delayed pilot | First three séances; staged releases; decision register |
| Data retention policy incorrect | Legal/institutional risk | Obtain institutional approval before retention implementation |
| Workflow interrupted | Lost work or duplicate artefacts | Checkpoints, idempotency, retries, persistent run records |

---

# 20. Engineering conventions and implementation rules

- Keep domain rules out of React components.
- Keep AI provider-specific code out of agent/workflow business logic.
- Use TanStack Query v5 object syntax.
- Validate API inputs at the boundary.
- Use typed DTOs for instructor and learner responses.
- Use migrations for every database schema change.
- Use transactions for publication, unlock, grading, and other critical multi-step operations.
- Keep AI generation asynchronous and observable.
- Do not create a generic “agent framework” before the first workflow works.
- Do not let an LLM calculate authoritative grades, permissions, or status thresholds.
- Never trust client-provided learner IDs, role labels, active séance IDs, or unlock lists.
- Do not use one global learner score as a substitute for competency evidence.
- Write deterministic tests before integrating live model calls.
- Keep secrets out of Git, prompts, logs, and frontend bundles.
- Keep generated content editable and versioned.
- Prefer a maintainable modular monolith over premature microservices.
- Do not add infrastructure unless it supports an accepted requirement.

---

# 21. Definition of done for a feature

A feature is not complete merely because its happy-path UI works. It is complete when:
1. Product behavior and role permissions are defined.
2. Domain model and migrations are implemented.
3. API validation and authorization are tested.
4. Loading, empty, error, and recovery states exist.
5. Audit/provenance requirements are satisfied.
6. AI outputs (if any) are schema-validated and reviewable.
7. Security tests cover unauthorized access and cross-cohort leakage.
8. Documentation and acceptance criteria are updated.
9. Backup/restore implications are understood for persistent data.
10. The Formateur can complete the workflow without manual database intervention.

---

# 22. Final product boundary

The first successful version of IPA is not the version with the most agents, the largest model, or the most screens. It is the smallest reliable system that lets a Formateur import an official programme, validate its structure, prepare a useful and feasible séance pack, approve and publish it safely, and record evidence that can support a defensible pedagogical decision.

Everything else—including learner tutoring, advanced analytics, multiple providers, and autonomous orchestration—must earn its place through measurable value, explicit authorization, and tested safeguards.
