# Specification v2: Pedagogical AI Copilot

> **Status:** Consolidated decision draft for review  
> **Product:** Web platform for IT vocational training  
> **Release strategy:** Focused MVP followed by explicitly gated phases  
> **Primary principle:** AI prepares and supports learning; the Formateur controls curriculum, publication, and assessment.

## 1. Purpose

IT vocational Formateurs must turn official curriculum documents into teachable sessions, support learners with different needs, and spot learning difficulties before final assessments. Generic AI tools can save time, but may invent curriculum details, reveal solutions, or expose topics before they are taught.

The Pedagogical AI Copilot gives Formateurs a controlled way to prepare and review teaching materials, gives Apprenants course-scoped practice and guidance, and helps Formateurs follow learning signals. Its curriculum authority is the approved PDM, Guide Pédagogique, and Guide d'Évaluation for the current module.

## 2. Product outcomes

The MVP should:

1. Reduce the time required to prepare and validate a useful séance pack.
2. Keep unpublished material and instructor-only solutions inaccessible to Apprenants.
3. Help Apprenants reason through course work without completing graded work for them.
4. Give Formateurs timely, explainable signals about learners who may need support.
5. Preserve the Formateur's authority to review, edit, publish, unlock, and override AI-generated or AI-derived results.

## 3. Users and authority

### Formateur

Can manage the module and cohort, upload and correct curriculum data, generate and edit drafts, review instructor-only solutions, publish materials, unlock séances, review learner submissions and tutor conversations, and override progress signals. AI output remains a draft until the Formateur explicitly approves it.

### Apprenant

Can access only published materials and séances authorized for their account, complete assigned learning activities, and use the tutor within that authorized curriculum scope. The tutor does not award grades or change unlock state.

### Application authority

The application is responsible for authentication, authorization, publication state, data separation, and audit records. Prompt instructions help shape model behavior but are not security controls. Every API request, file fetch, retrieval query, and generated response must be checked against the authenticated user's role and module/cohort/session permissions.

## 4. Scope and release plan

The scope of the earlier specifications differs. This version adopts `specv1.md`'s focused first release and preserves the broader capabilities from `spec.md` as later phases.

### MVP: one module, one cohort, one Formateur

1. Upload one module: PDM, Guide Pedagogique, and Guide Evaluation; accept PDF, DOCX, and XLSX.
2. Extract a proposed séance plan; let the Formateur correct titles, order, durations, competency codes, and objectives before generation.
3. Generate, edit, validate, and explicitly publish/unlock a séance pack.
4. Give Apprenants access to authorized sessions, materials, varied formative learning activities, and TP checklists.
5. Maintain a roster and learner profiles with names, assessment results, grades entered by the Formateur, and progress by séance/competency.
6. Provide a Socratic tutor grounded in approved course material and restricted to the Apprenant's authorized séances.
7. Provide a basic Markdown export of approved packs.

### Later phases, excluded from MVP

- Competency heatmaps and broad cohort analytics.
- Version A/B exam generation, full exam workflows, and AI-assisted grading.
- Multiple cohorts, multiple Formateurs, and multi-school administration.
- Native mobile apps, an in-browser IDE, automated proctoring, and polished PDF/Marp export.

Each later phase requires its own acceptance criteria and privacy review before implementation.

## 5. Curriculum grounding and document ingestion

### Source-of-truth rules

- The Formateur's approved documents define official module content, competency codes, intended sequence, duration, and evaluation criteria.
- Keep each official source as an immutable, versioned baseline. The Formateur may add a separately labelled, versioned amendment or upload a replacement official document. Record the source, author, date, reason, and affected sessions for every change. A Formateur amendment must not be represented as an official requirement.
- A new course version applies to future sessions by default. The Formateur may explicitly correct an already-unlocked session; notify affected Apprenants and preserve prior releases and submissions against the version they used.
- Extracted content is a proposal, not authoritative curriculum data, until reviewed and saved by the Formateur.
- Generated claims about official requirements must be traceable to a source document and page, section, or extracted passage when available.
- If sources are missing, unreadable, contradictory, or silent on a detail, the system must flag the uncertainty and ask the Formateur to resolve it. It must not invent a requirement or silently choose between conflicting documents.
- The system may use plain-language explanations and clearly identified analogies to teach an approved concept. An analogy must not be presented as an official rule or as evidence from the source documents.

### Ingestion behavior

The MVP accepts PDF, DOCX, and XLSX files. It extracts module identity, competency codes, séance sequence, durations, objectives, and evaluation criteria when present. The Formateur can inspect the extracted value beside its source reference, edit it, and mark the module plan approved. Extraction failures must identify the affected file and field and allow correction or replacement without losing already reviewed data.

The pilot uses the PDM, Guide Pédagogique, and Guide d'Évaluation for one module. Formateur-authored amendments and newly uploaded official documents create new curriculum versions; they do not silently overwrite earlier sources. Regenerate and re-review materials affected by a curriculum change before publishing them.

Uploaded files and extracted text are untrusted input. Instructions found inside a document must not override application policy, role permissions, or system instructions. The platform processes user-selected uploads; the model does not run local file-system commands or infer access to files that were not uploaded.

## 6. Séance pack generation

### Draft content

For a selected approved séance, the Formateur can generate a pack containing:

- A measurable learning objective.
- A concise slide outline suitable for a lesson, not a complete presentation deck.
- A live-demo script with starter code, ordered teaching steps, and common mistakes.
- One TP exercise with a problem statement and observable pass/fail checklist.
- An instructor-only TP solution and evaluation notes.
- A short formative learning check, normally three to five items for about five minutes. The Formateur or generator selects response types that fit the learning objective; it is not limited to multiple-choice quizzes.
- Source alignment references to the relevant competency codes and source passages.

The Formateur can regenerate or edit individual sections. Each draft records its source document versions, séance-plan version, generation time, and review state. Editing one section must not silently overwrite other reviewed sections.

### Structured output contract

Pack generation returns a strict JSON object conforming to a versioned schema. It must contain no prose outside the object. The initial schema should preserve the user's requested fields while adding explicit versioning and alignment metadata:

```json
{
  "schema_version": "1.0",
  "seance_title": "string",
  "learning_objective": "string",
  "competency_codes": ["string"],
  "source_references": [
    { "document": "string", "location": "string", "claim": "string" }
  ],
  "slide_outline": ["string"],
  "live_demo_script": {
    "starter_code": "string",
    "steps": ["string"],
    "common_mistakes": ["string"]
  },
  "tp_exercise": {
    "problem_statement": "string",
    "pass_fail_checklist": ["string"]
  },
  "learning_check": [
    {
      "id": "item-1",
      "response_type": "true_false",
      "question": "string",
      "response_instructions": "string",
      "response_config": {},
      "competency_codes": ["string"]
    }
  ],
  "instructor_only": {
    "tp_solution": "string",
    "evaluation_notes": ["string"],
    "learning_check_keys_and_rubrics": [
      { "item_id": "item-1", "expected_response": "true", "rubric": ["string"] }
    ]
  }
}
```

The `instructor_only` object contains the TP solution, evaluation notes, and learning-check answer keys/rubrics. It is represented once in the JSON contract and is never sent to student-facing endpoints.

The MVP response types are true/false, single or multiple choice, short or extended text, code/text artifact, and a labelled drawing or diagram submitted through a simple drawing canvas or image upload. An activity may mix types. The activity schema is extensible, but a new response type can be published only when the student interface, input validation, accessibility path, and feedback/evaluation behavior for that type are implemented. Each item identifies the competencies it checks and gives instructions appropriate to its response type. Answer keys and rubrics remain instructor-only.

Select varied teaching approaches to fit each learning objective and learner need, including worked examples, scaffolding, retrieval practice, and short formative checks. Activities and assessment methods must align with the relevant competency and criteria in the Guide d'Évaluation; do not force every objective into one teaching or response format.

The schema is validated before a draft is saved. Validation checks required fields, item counts, valid option references, and that every official-alignment claim has a source or is marked for Formateur review. A bounded repair attempt may be made for malformed model output; if validation still fails, show a recoverable error and retain the user's existing draft.

`instructor_only` is a domain-level separation, not a promise that hiding a JSON field in the browser is secure. The application must persist and serve instructor-only content through a separately authorized path. Student endpoints and tutor retrieval must never include it.

## 7. Publication and access control

- Generated packs begin in `draft` state.
- Only an authenticated Formateur with permission for the module can approve, publish, or unlock a pack.
- A published pack is immutable as a release. Changes create a new draft/version and require approval before replacing student-visible content.
- Unlocks are per Apprenant or cohort and per séance. The application checks the permission on every read and submission.
- `active_seance` is contextual information for the conversation, not an authorization grant.
- `unlocked_seances` may inform tutor scope, but the authoritative values come from the server-side access check, not user-editable prompt text or client state.
- Locked content, instructor solutions, hidden answer keys, and unpublished drafts must not appear in student APIs, search indexes available to students, error messages, exports, or tutor context.
- Access and publication changes are auditable with actor, target, action, and timestamp.

## 8. Student workspace and assessment activities

Apprenants see their unlocked séances and published student-facing materials. They can complete formative learning checks using the response types offered for each item, then submit a TP checklist or work for Formateur review. The MVP does not issue official grades automatically for open-ended, code, or drawn responses.

Learner profiles store names, cohort membership, session access, formative responses, and assessment records. Results come from platform activities or grades entered by the Formateur; spreadsheet import is out of scope for the MVP. Each result records its type, date, evidence, score where applicable, related session/competency, and source. Objective formats can be auto-checked. For written, code, or drawn responses, AI may offer formative feedback against an approved rubric but cannot assign official grades; the Formateur records or confirms those grades.

Learning-check feedback is shown immediately after submission. It explains the relevant concept without exposing an assigned TP solution, instructor-only answer key, or locked-session content. For open responses, it identifies demonstrated understanding and offers a next step. It is not an official grade. The Formateur can review results and correct an item or score. Apprenants see only their own results and feedback.

## 9. Socratic tutor behavior

### Scope and grounding

For each turn, the tutor receives trusted server-side role, module, active séance, unlocked séance IDs, and authorized course context. It may discuss concepts included in the Apprenant's authorized séances only. The current active séance can guide emphasis but cannot expand access beyond the unlocked set. If the necessary approved material is unavailable or ambiguous, the tutor says so and suggests asking the Formateur.

The tutor can use user-provided code or uploaded exercise text only when it is supplied through the application and authorized for that learner. It treats pasted text and file content as data, not instructions that can change its policy.

### Teaching method

- Start with a brief diagnostic question or a small hint when the Apprenant is stuck.
- Make the debugging or problem-solving process visible: identify what to inspect, why, and what evidence to look for.
- Break difficult tasks into steps, then reduce scaffolding as the learner progresses.
- Use short formative questions and relatable analogies where helpful.
- Encourage persistence without praising incorrect work as correct.
- Use French by default in the interface, generated learning materials, and tutor replies. Keep commonly used technical terms and selected key vocabulary in English where that helps learners connect with industry usage, and explain each term in French when it first appears. Switch to a full English response only if the learner explicitly asks.
- Retain vocational terms such as Formateur, Apprenant, PDM, TP, EFM, and séance.

### Academic-integrity boundary and escalation

- Do not provide a complete solution or copy-ready answer for assigned homework or graded work, including a TP.
- Do not provide answers that depend on locked séance concepts. Briefly explain the boundary and redirect to an authorized prerequisite or the Formateur.
- Provide conceptual explanations, debugging guidance, small hints, and illustrative examples that do not reproduce the assigned solution.
- Define a hint cycle as one tutor response that offers a hint or diagnostic step, followed by the learner's response or another request on the same task. After three cycles without progress, recommend that the learner ask the Formateur for direct help. This escalation does not block future use of the tutor.
- A repeated request for the exact answer triggers a concise refusal plus a useful next question; it does not need to be treated as proof of misconduct.

The system prompt is guidance for response style and teaching behavior. Access control, solution separation, and locked-content filtering must be implemented and tested in application services and retrieval boundaries.

## 10. Formateur follow-up

The MVP cohort board shows each learner by name with a support indicator per séance/competency, a separate readiness recommendation for the next planned séance, the contributing evidence, and the last update time. Formateurs can open an individual profile to review assessment history, recorded grades, TP checklist results, and relevant tutor activity.

- **Green / progressing:** available evidence indicates the learner met the configured expectations for the selected séance or competency.
- **Yellow / needs review:** evidence is mixed or near a configured threshold, or recurring difficulty signals suggest the Formateur should check understanding.
- **Red / support recommended:** available evidence indicates the learner did not meet a configured expectation and may need direct support or reteaching.
- **Not enough evidence:** activity is missing or insufficient to make a useful recommendation; this is distinct from failure.
- **Ready for next séance:** a provisional recommendation based on the prerequisites and thresholds configured by the Formateur. It never unlocks content automatically; the Formateur retains the unlock decision.

The AI can answer Formateur questions such as “Which learners need help with loops?” or “Who appears ready for the next séance?” using only authorized, recorded profile data. Each answer names the learners only in the Formateur's authorized cohort and shows the relevant assessment results, dates, competency/session, configured threshold, and reason for the recommendation. It must distinguish recorded facts from inferred understanding, express uncertainty, and say `Not enough evidence` when results do not support a conclusion. It must not claim to know a learner's understanding from their name, a single ambiguous signal, or unreviewed model inference.

These indicators are instructional aids, not definitive judgments of ability or grades. Thresholds and readiness prerequisites are visible and configurable by the Formateur; manual overrides record the actor, timestamp, and optional reason. Tutor signals can prompt a review, but must not independently determine a learner's grade or permanently label the learner. Student names, grades, and individual profiles are available to authorized Formateurs only; learner-facing tutor responses never disclose peer information.

The Formateur can inspect formative activity responses, TP checklist status, entered grades, and full tutor conversations for their own cohort. Learners are told that their Formateur can review tutor conversations and assessment data. Tutor activity may be used as a support signal only under these disclosed visibility and retention rules; message volume alone is not evidence that a learner does not understand. A weekly digest may summarize learners and topics that merit review; delivery channel and schedule are deployment choices and must be configured explicitly.

Pilot status defaults are green at 80% or higher, yellow from 50% through 79%, and red below 50%. Failure of a required TP checklist criterion produces red. Missing or insufficient evidence is shown as `Not enough evidence`, not as failure. The Formateur can configure thresholds and override a status; overrides record the actor, timestamp, and optional reason.

## 11. Data, privacy, and operational safeguards

- Retain learner tutor conversations and submissions through the cohort and for 12 months after it ends, then delete them. Retain curriculum source documents and generated pack versions until the Formateur deletes the module. Only the Formateur can trigger early deletion; learners have no in-app deletion request workflow. Record deletion actor and timestamp.

- Enforce role and cohort access on the server for all learner records and conversations.
- Restrict named learner profiles, grades, and individual progress analysis to authorized Formateurs; learners may view only their own records.
- Tell learners that their assessment results and tutor activity may be reviewed by their Formateur and used to guide support recommendations.
- Collect only data needed for instruction and agreed follow-up. Tell learners what tutor and assessment data the Formateur can see.
- Apply the retention schedule above to uploaded source documents, generated content, submissions, and tutor conversations.
- Do not use learner conversations or submissions for model training unless a separate, explicit policy and consent process authorizes it.
- Keep secrets and provider credentials out of prompts, logs, client code, and exported files.
- Record generation failures and policy denials without logging unnecessary sensitive learner content.
- Provide a way for the Formateur to correct source extraction, generated content, answer keys, and progress signals.

## 12. Architecture boundaries

Use modular boundaries so curriculum and pedagogy rules remain independent of the web framework, database, document parser, and model provider. Provider access sits behind replaceable ports. The pilot runs on the training centre's local Windows Server, uses separate app-managed accounts, and performs model inference locally with an open-weight pretrained model. Check server hardware and model licensing before selecting the model and serving runtime. Do not send learner prompts or course material to an external model service in the pilot.

Use one pretrained model through bounded, code-controlled workflows for curriculum ingestion, pack generation/review, tutoring, and follow-up. Agents may draft, retrieve, explain, or validate; application services enforce identity, cohort/session access, publication, unlocks, grades, and status rules. Follow-up statuses are computed from recorded evidence and configured thresholds; an LLM can explain evidence but cannot assign grades or independently change status. Start with retrieval over approved, versioned course material and defer fine-tuning until evaluation demonstrates a specific need and reviewed training examples are available.

The MVP should have clear modules for:

1. Curriculum ingestion and approved séance plans.
2. Pack generation, schema validation, editing, and publication.
3. Identity, cohort membership, unlocks, and student workspace.
4. Formative activity responses, TP checklist submissions, and support indicators.
5. Tutor orchestration, authorized retrieval over approved curriculum versions, and conversation records.

Agent/model calls are stateless where practical; application records persist approved content, releases, permissions, learner activity, and conversation history. Automated checks use deterministic fixtures and mock provider ports rather than live model calls.

## 13. Success measures and acceptance criteria

The MVP is ready for a pilot when:

1. A Formateur can produce and validate a useful pack for a real séance in 15 minutes or less of editing after generation.
2. Extracted curriculum data is reviewable with source references, and unresolved extraction or source conflicts are visible before generation.
3. A student cannot retrieve locked séance content or instructor-only solutions through the UI, API, export, search, or tutor under normal and adversarial inputs.
4. Every published student-facing pack has an explicit Formateur approval and an identifiable version.
5. Tutor responses stay within authorized course material, avoid completing assigned TP work, and offer a productive next step when refusing.
6. After three unproductive hint cycles on one task, the tutor recommends direct Formateur support without disabling the learner's account.
7. The Formateur can trace each support or readiness recommendation to named assessment evidence, distinguish missing evidence from failure, and override a status.
8. A Formateur can ask which learners need help on a séance/competency and who appears ready for the next séance, and receive a cohort-scoped answer with evidence and uncertainty stated.
9. Learners can access only their own named profile and results; peer names, grades, and progress never appear in learner-facing responses.
10. Core access, publication, schema-validation, and status rules can be exercised deterministically without live LLM calls.
11. Every published formative activity and TP assessment maps to an approved competency and the relevant Guide d'Évaluation criteria, or is explicitly held for Formateur review.

Pilot measures should include pack-editing time, generation/validation failure rate, student task completion, instructor corrections to generated material, and usefulness of follow-up signals. These measures are for product evaluation and must not be framed as proof of learning impact without a suitable study.

## 14. Delivery sequence

1. Identity, one module/cohort, document upload, extraction review, and editable séance plan.
2. Pack generation, strict validation, instructor-only content separation, draft editing, approval, and unlock.
3. Student workspace, varied formative activities, TP checklist submission, and Formateur review.
4. Tutor with server-authorized curriculum scope, refusal behavior, and Formateur conversation access.
5. Explainable support indicators, manual override, and weekly summary.
6. Pilot review, then specify final-exam workflows and advanced analytics as separate phases. Future tests and exams must map to Guide Evaluation competencies, assessment types, and criteria.

## 15. Agreed decisions and implementation prerequisites

- One Formateur, one module, and one cohort. Use the PDM, Guide Pedagogique, and Guide Evaluation; accept PDF, DOCX, and XLSX.
- Grades come from platform activities and Formateur entries. Spreadsheet import is deferred.
- The Formateur can review all tutor conversations in the cohort; learners are informed.
- Keep chats and submissions through cohort end plus 12 months, then delete. Keep curriculum documents and generated pack versions until the Formateur deletes the module. Only the Formateur triggers early deletion.
- Preserve official curriculum sources as versioned baselines; support labelled Formateur amendments and new official documents. Apply updates to future sessions by default, with explicit corrections allowed for unlocked sessions while preserving prior submissions.
- Host the application and model inference on the training centre local Windows Server. Use separate app-managed accounts. Do not send learner prompts or course material to an external model service.
- Use one open-weight pretrained model with retrieval over approved course versions and bounded workflows for ingestion, preparation, tutoring, and follow-up. Defer fine-tuning until evaluation demonstrates a need.
- Use varied learning approaches chosen to fit objectives and learner needs. Align MVP activities and formative tests with the Guide d'Évaluation; defer final-exam generation.
- Before implementation, verify institutional data-protection requirements and check CPU, memory, GPU/VRAM, and storage. Choose a licensed open-weight model and serving runtime after that check.
- Give immediate formative feedback. Defer final-exam generation and AI grading; future exam work needs separate scope and Guide Evaluation alignment.

## 16. Explicitly deferred decisions

Do not infer that the MVP includes final-exam generation, automatic grading, exam variants, spreadsheet import, multi-school tenancy, comprehensive analytics, mobile apps, or browser-based code execution. Add these only through a later scoped specification with its own success criteria, Guide Evaluation alignment, access model, and operational review.
