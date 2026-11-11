# Intelligent Pedagogical Assistant --- Product & Technical Specification

**Document:** `spec.md`\
**Version:** 1.0\
**Date:** 10 November 2026\
**Status:** Initial product and technical specification\
**Primary language:** English (domain terms may also appear in French)

------------------------------------------------------------------------

## 1. Product Overview

### 1.1 Purpose

The **Intelligent Pedagogical Assistant (IPA)** is a platform that helps
a vocational-training instructor (*formateur*) design, prepare, deliver,
assess, and improve training programmes.

It combines conventional application workflows with AI agents,
retrieval-augmented generation (RAG), and human approval. Its purpose is
not merely to generate text. It should support the complete pedagogical
lifecycle:

1.  Organise subjects, official curricula, modules, sequences, sessions,
    cohorts, and learners.
2.  Transform an official curriculum into a structured, teachable plan.
3.  Generate lesson materials adapted to each session.
4.  Design realistic practical work (TP) based on available equipment
    and constraints.
5.  Prepare theoretical and practical assessments with marking criteria.
6.  Track each learner's progress and competency evidence over time.
7.  Give the instructor useful recommendations while keeping pedagogical
    decisions under human control.

### 1.2 Core product principle

The platform is an **instructor-first work environment**, not a
chatbot-first application.

The instructor works through structured screens and workflows. AI is
invoked in the context of a subject, curriculum, session, TP,
assessment, or learner record. Generated outputs are drafts until
reviewed and approved by the instructor.

### 1.3 Initial pilot

  Item                       Initial value
  -------------------------- ----------------------------------------------
  Training domain            Maintenance informatique
  Programme duration         300 hours
  Initial instructor users   1
  Initial cohorts            2
  Curriculum source          Official programme plus instructor additions
  Initial scope              First 3 sessions, then expand
  AI access                  Instructor only
  Learner AI access          Not included in MVP

The architecture must support multiple instructors and more cohorts
later without requiring a redesign.

------------------------------------------------------------------------

## 2. Goals, Non-Goals, and Success Criteria

### 2.1 Goals

-   Reduce the time required to prepare high-quality lessons, TPs, and
    assessments.
-   Keep generated content aligned with official curriculum
    requirements.
-   Adapt pedagogical methods to the session's objectives, duration,
    learners, and equipment.
-   Make practical work feasible in the actual training environment.
-   Maintain a longitudinal, evidence-based view of each learner's
    competencies.
-   Preserve traceability: identify which source documents and
    curriculum versions informed each output.
-   Support local and cloud AI models through a controlled model router.
-   Keep the instructor responsible for approval, grading decisions, and
    publication.

### 2.2 Non-goals for the first release

-   A learner-facing AI tutor or public chatbot.
-   Fully autonomous grading or automatic certification decisions.
-   Replacing the official curriculum or institutional information
    system.
-   Automatically publishing AI-generated content without instructor
    review.
-   A complex multi-tenant SaaS platform in the first iteration.
-   Kubernetes or cloud-first infrastructure.
-   Full learning-management-system functionality such as online
    examinations, video conferencing, or e-learning delivery.

### 2.3 Success criteria

The MVP should demonstrate that an instructor can:

1.  Create a subject and import its official curriculum.
2.  Add instructor-specific changes without overwriting the official
    source.
3.  Create a curriculum structure with hours, modules, sequences,
    competencies, and session templates.
4.  Generate a session plan, course draft, TP draft, and assessment
    draft.
5.  Review and approve each generated artifact independently.
6.  Assign the same session template to different cohorts while keeping
    actual delivery records separate.
7.  Record learner assessment results and competency evidence.
8.  View a learner progress summary based on evidence collected over
    time.
9.  Trace AI outputs to their sources and generation runs.

------------------------------------------------------------------------

## 3. Users and Permissions

### 3.1 MVP user

**Formateur (Instructor)**

The instructor can:

-   Manage subjects and curriculum versions.
-   Upload and manage source documents.
-   Create and edit modules, sequences, and session templates.
-   Generate and revise pedagogical content.
-   Approve, reject, or request regeneration of AI artifacts.
-   Manage cohorts, learners, enrolments, and session deliveries.
-   Record attendance, assessment results, observations, and evidence.
-   View individual learner progress and recommendations.

### 3.2 Future roles

The data model should be compatible with future roles such as:

-   Training coordinator / responsible person.
-   Administrator.
-   Quality manager.
-   Read-only auditor.
-   Learner.

These roles are not required for the first MVP.

### 3.3 Access control principles

-   Apply role-based access control when additional roles are
    introduced.
-   Enforce authorization in the backend, not only in the frontend.
-   Agents must not receive unrestricted database access.
-   Sensitive learner data must be protected and exposed only when
    required for a task.
-   Keep an audit trail for important human decisions and changes.

------------------------------------------------------------------------

## 4. Pedagogical Domain and Terminology

The platform must model the distinction between planned curriculum and
actual training delivery.

### 4.1 Main entities

-   **Subject:** A training subject or course, for example *Maintenance
    informatique*.
-   **Curriculum Version:** A version of the official or adapted
    programme.
-   **Module:** A major part of a curriculum.
-   **Sequence:** A coherent learning unit within a module.
-   **Competency:** A skill or learning outcome that a learner is
    expected to demonstrate.
-   **Session Template:** The planned blueprint for a session:
    objectives, duration, activities, resources, and assessment
    approach.
-   **Cohort:** A group of learners.
-   **Cohort Subject:** The relationship between a cohort and a subject,
    including the curriculum version followed.
-   **Session Delivery:** The actual delivery of a session to a specific
    cohort on a particular date.
-   **Learner:** A trainee enrolled in a cohort.
-   **Assessment:** A planned theoretical or practical evaluation.
-   **Assessment Attempt:** A learner's actual attempt and result.
-   **Competency Evidence:** An observation, result, practical output,
    or other evidence that supports a competency judgement.
-   **Learner Mastery:** A calculated or reviewed summary of the
    learner's current competency level.

### 4.2 Critical distinction: Session Template vs Session Delivery

A **Session Template** represents what should be taught. It belongs to
the curriculum plan and can be reused.

A **Session Delivery** represents what actually happened with one
cohort. It stores the actual date, instructor notes, attendance,
changes, and delivery-specific evidence.

Example: the same session template, "PC hardware diagnostics", may be
delivered to Cohort A on Monday and Cohort B on Wednesday. The planned
content is shared, but attendance, results, observations, and delivery
notes must remain separate.

### 4.3 Curriculum source strategy: Hybrid

The platform must preserve two layers:

1.  **Official curriculum:** the original institutional or national
    programme, treated as an authoritative source and never silently
    overwritten.
2.  **Instructor adaptation:** additional explanations, sequencing
    changes, examples, local constraints, and pedagogical adjustments.

The application should show differences or conflicts between the
official source and instructor additions. Every adapted curriculum must
have its own version and provenance.

### 4.4 Pedagogical methods

The planner should select methods according to the session objectives
and context. Supported methods should include:

-   Direct instruction.
-   Demonstration.
-   Guided practice.
-   Discovery learning.
-   Problem-based learning.
-   Project-based learning.
-   Collaborative learning.
-   Mixed theoretical and practical instruction.

The system must not select a method merely because it sounds modern. It
should justify the choice against the learning objective, learner level,
duration, equipment, safety constraints, and assessment method.

------------------------------------------------------------------------

## 5. Functional Requirements

### 5.1 Subject and curriculum management

The instructor can:

-   Create and edit subjects.
-   Define programme duration and target audience.
-   Upload official programme documents.
-   Extract and review modules, sequences, hours, and competencies.
-   Create curriculum versions.
-   Add instructor adaptations without changing the original official
    content.
-   Approve a curriculum version before using it to generate session
    plans.
-   Compare curriculum versions.
-   Track source documents and page/section references.

Validation rules:

-   Module and sequence hours must be consistent with the approved
    programme totals.
-   A curriculum version must belong to the same subject as the
    cohort-subject assignment.
-   Only an approved curriculum version should be used for normal
    delivery planning.
-   Changes to an approved curriculum should create a new version rather
    than silently modifying historical records.

### 5.2 Session planning

For each session template, the system should support:

-   Title and description.
-   Module and sequence.
-   Duration.
-   Learning objectives.
-   Competencies addressed.
-   Prerequisites.
-   Learner level.
-   Theoretical/practical/mixed classification.
-   Pedagogical methods.
-   Activities and timing.
-   Required equipment and resources.
-   Safety instructions.
-   Assessment approach.
-   References to source documents.

The planner should check that session duration and coverage remain
consistent with the approved curriculum.

### 5.3 Course creation

The Course Creator should produce a structured lesson draft that may
include:

-   Learning objectives.
-   Prerequisite knowledge.
-   A clear introduction.
-   Concepts and explanations.
-   Step-by-step procedures.
-   Examples drawn from realistic professional situations.
-   Diagrams or image-generation prompts where appropriate.
-   Suggested video or external learning references.
-   Instructor notes.
-   Learner exercises.
-   Summary and knowledge checks.
-   References and source citations.

Content should be adapted to the learners' level and to the session's
objectives. It should not invent official requirements or present
unsupported technical claims as facts.

### 5.4 Practical work (TP) creation

The TP Engineer should generate practical activities that can actually
be performed in the training centre.

Each TP should include:

-   Title and context.
-   Professional scenario or problem.
-   Learning objectives and competencies.
-   Duration.
-   Required tools, materials, software, and equipment.
-   Required starting conditions.
-   Safety and handling instructions.
-   Step-by-step tasks.
-   Expected outputs.
-   Validation/checking steps.
-   Troubleshooting hints where appropriate.
-   Instructor solution or correction guide.
-   Assessment rubric and criteria.
-   Adaptations for limited equipment or different learner levels.

A TP must be checked against the centre's available equipment and
resources. If a required item is unavailable or the equipment inventory
is unknown, the system must flag the dependency instead of pretending
the TP is feasible.

### 5.5 Assessment design

The Assessment Designer should support:

-   Theoretical assessments.
-   Practical assessments.
-   Mixed assessments.
-   Questions and tasks aligned with competencies.
-   Difficulty and expected duration.
-   Clear instructions.
-   Answer keys or correction guides.
-   Scoring rules.
-   Rubrics for practical performance.
-   Criteria and performance levels.
-   Feedback guidance.

Assessment design must distinguish between **assessment criteria** and
**competency evidence**. A score alone may not be sufficient to
establish mastery.

The instructor remains responsible for validating assessments and
grading decisions. The system must not make automatic certification
decisions.

### 5.6 Cohort management

The instructor can:

-   Create multiple cohorts.
-   Associate cohorts with one or more subjects.
-   Assign a curriculum version to a cohort-subject relationship.
-   Enrol learners.
-   View session plans and deliveries per cohort.
-   Record actual session delivery dates and changes.
-   Keep learner evidence and results isolated by learner and cohort
    context.

### 5.7 Learner progress tracking

The platform should build an evidence-based learner profile over the
full subject duration (for example, 300 hours).

Potential evidence sources:

-   Theoretical assessment results.
-   Practical assessment results.
-   TP completion and quality.
-   Instructor observations.
-   Demonstrated procedures.
-   Repeated errors.
-   Improvement over time.
-   Attendance, where available.

The system should:

-   Map evidence to one or more competencies.
-   Keep the evidence source, date, context, and assessor.
-   Show competency progress over time.
-   Identify competencies with insufficient evidence.
-   Distinguish "not yet assessed" from "not yet mastered".
-   Suggest targeted remediation or additional practice.
-   Explain the evidence behind recommendations.

**Important:** Attendance is not proof of mastery. A learner's
competency status must be based on relevant evidence, not attendance
alone.

### 5.8 AI artifact review and versioning

Every generated artifact should have:

-   Artifact type.
-   Input context and relevant entity IDs.
-   Content and structured output.
-   Source references.
-   AI run ID.
-   Model/provider metadata.
-   Creation timestamp.
-   Version number.
-   Status: draft, in review, approved, rejected, or archived.
-   Human reviewer and review timestamp, where applicable.

The instructor should be able to regenerate one artifact without
regenerating the entire session package.

------------------------------------------------------------------------

## 6. Application Architecture

### 6.1 Architectural overview

The system is divided into four principal layers:

1.  **Frontend:** React application for instructor workflows.
2.  **Application backend:** Node.js/Express API for authentication,
    domain operations, authorization, and persistence.
3.  **AI orchestration service:** Python/FastAPI service using LangGraph
    for agent workflows, RAG, model routing, and structured outputs.
4.  **Infrastructure:** PostgreSQL with pgvector, Redis, file storage,
    and local/cloud model providers.

### 6.2 Recommended technology stack

  -----------------------------------------------------------------------
  Layer                   Technology              Responsibility
  ----------------------- ----------------------- -----------------------
  Frontend                React + Vite            Instructor interface

  Styling                 Tailwind CSS            UI styling

  Server state            TanStack Query v5       API state, caching,
                                                  mutations

  Forms                   React Hook Form         Form handling

  Frontend validation     Zod                     Client-side schemas

  Backend                 Node.js + Express       REST API and business
                                                  operations

  Backend validation      Zod or equivalent       Request validation

  AI service              Python + FastAPI        AI orchestration API

  Agent workflows         LangGraph               Stateful agent
                                                  workflows

  AI schemas              Pydantic                Typed AI contracts

  Database                PostgreSQL              Relational domain data

  Vector search           pgvector                Embedding storage and
                                                  similarity search

  Background jobs         Redis + worker          Long-running tasks and
                                                  queueing

  Local models            Ollama                  Local inference

  Cloud models            Provider adapters       Optional cloud
                                                  inference

  File storage            Local storage           Documents and generated
                          initially;              files
                          S3-compatible later     

  Deployment              Docker Compose          Local/LAN deployment
  -----------------------------------------------------------------------

The initial deployment should be straightforward on a Windows or Linux
server in a local network. Kubernetes is not required for the MVP.

### 6.3 Service boundaries

**React frontend** - Presents instructor workflows. - Calls the
application API. - Displays AI run status and artifacts. - Does not call
model providers directly.

**Node.js application API** - Owns authentication and authorization. -
Owns domain CRUD and business rules. - Validates requests. - Stores
domain data. - Starts AI jobs and exposes their status. - Does not
implement complex agent reasoning.

**Python AI engine** - Owns RAG and agent workflows. - Validates AI
inputs and outputs. - Calls model providers through adapters. - Returns
structured outputs and provenance. - Does not have unrestricted access
to the production database.

**PostgreSQL** - Stores authoritative application records. - Stores
vector embeddings through pgvector. - Enforces relational integrity.

**Redis and workers** - Handle asynchronous AI jobs. - Support retries,
job status, and background processing.

### 6.4 Monorepo structure

``` text
intelligent-pedagogical-assistant/
├── apps/
│   └── web/                    # React + Vite frontend
├── services/
│   ├── api/                    # Node.js + Express backend
│   └── ai-engine/              # Python + FastAPI + LangGraph
├── packages/
│   └── contracts/              # Shared API/schema documentation
├── database/
│   ├── migrations/
│   ├── seeds/
│   └── diagrams/
├── storage/
│   ├── source-documents/
│   └── generated-artifacts/
├── docs/
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── DATABASE.md
│   ├── AGENTS.md
│   ├── AGENT_CONTRACTS.md
│   ├── WORKFLOWS.md
│   ├── RAG_DESIGN.md
│   ├── SECURITY.md
│   ├── TESTING.md
│   ├── ROADMAP.md
│   └── DECISIONS.md
├── infra/
│   ├── docker/
│   └── scripts/
├── .env.example
├── docker-compose.yml
└── spec.md
```

This `spec.md` is the consolidated source of truth. The other documents
can later be split out when the project grows.

------------------------------------------------------------------------

## 7. Database Design

### 7.1 Database principles

-   Use PostgreSQL as the primary database.
-   Use UUID primary keys.
-   Use foreign keys and explicit constraints.
-   Use `created_at` and `updated_at` timestamps consistently.
-   Use soft deletion only where restoration or audit requirements
    justify it.
-   Version curricula and AI artifacts.
-   Keep planned templates separate from actual delivery records.
-   Store source provenance and AI run metadata.
-   Use pgvector for document embeddings.
-   Do not store important domain relationships only inside JSON fields.
-   Use JSONB for flexible AI payloads or provider metadata, not as a
    substitute for relational modelling.

### 7.2 Core ERD

The following ERD describes the principal entities. It is a logical
starting point; implementation migrations should add all required
constraints, indexes, and deletion policies.

``` mermaid
erDiagram
    INSTRUCTORS ||--o{ SUBJECTS : owns
    SUBJECTS ||--o{ CURRICULUM_VERSIONS : has
    CURRICULUM_VERSIONS ||--o{ MODULES : contains
    MODULES ||--o{ SEQUENCES : contains
    SEQUENCES ||--o{ SESSION_TEMPLATES : plans
    SUBJECTS ||--o{ COMPETENCIES : defines
    SESSION_TEMPLATES }o--o{ COMPETENCIES : targets

    COHORTS ||--o{ COHORT_SUBJECTS : follows
    SUBJECTS ||--o{ COHORT_SUBJECTS : teaches
    CURRICULUM_VERSIONS ||--o{ COHORT_SUBJECTS : uses
    COHORTS ||--o{ ENROLLMENTS : includes
    LEARNERS ||--o{ ENROLLMENTS : joins

    SESSION_TEMPLATES ||--o{ SESSION_DELIVERIES : delivered_as
    COHORT_SUBJECTS ||--o{ SESSION_DELIVERIES : schedules

    SESSION_DELIVERIES ||--o{ PRACTICAL_WORKS : uses
    SESSION_DELIVERIES ||--o{ ASSESSMENTS : includes
    ASSESSMENTS ||--o{ ASSESSMENT_ATTEMPTS : receives
    LEARNERS ||--o{ ASSESSMENT_ATTEMPTS : makes

    LEARNERS ||--o{ COMPETENCY_EVIDENCE : demonstrates
    COMPETENCIES ||--o{ COMPETENCY_EVIDENCE : evidenced_by
    LEARNERS ||--o{ LEARNER_MASTERY : has
    COMPETENCIES ||--o{ LEARNER_MASTERY : tracks

    SUBJECTS ||--o{ SOURCE_DOCUMENTS : references
    SOURCE_DOCUMENTS ||--o{ DOCUMENT_CHUNKS : split_into

    INSTRUCTORS ||--o{ AI_RUNS : starts
    AI_RUNS ||--o{ AI_ARTIFACTS : produces
```

### 7.3 Core tables and suggested fields

The following is a logical schema specification, not a final migration
script. Exact SQL types, constraints, and indexes should be defined in
migrations.

#### `instructors`

-   `id` UUID primary key
-   `name`
-   `email`
-   `password_hash` or external identity reference
-   `created_at`
-   `updated_at`

#### `subjects`

-   `id`
-   `instructor_id` FK
-   `code`
-   `title`
-   `description`
-   `total_hours`
-   `target_level`
-   `status`
-   timestamps

#### `curriculum_versions`

-   `id`
-   `subject_id` FK
-   `version_number`
-   `source_type` (`official`, `adapted`, `hybrid`)
-   `status` (`draft`, `in_review`, `approved`, `archived`)
-   `change_summary`
-   `approved_by`
-   `approved_at`
-   timestamps

#### `modules`

-   `id`
-   `curriculum_version_id` FK
-   `title`
-   `description`
-   `sequence_order`
-   `planned_hours`

#### `sequences`

-   `id`
-   `module_id` FK
-   `title`
-   `description`
-   `sequence_order`
-   `planned_hours`

#### `competencies`

-   `id`
-   `subject_id` FK
-   `code`
-   `title`
-   `description`
-   `competency_type`
-   `expected_level`

#### `session_templates`

-   `id`
-   `sequence_id` FK
-   `title`
-   `description`
-   `duration_minutes`
-   `session_type` (`theoretical`, `practical`, `mixed`)
-   `objectives` JSONB
-   `activities` JSONB
-   `equipment_requirements` JSONB
-   `safety_instructions` JSONB
-   `pedagogical_methods` JSONB
-   `status`
-   `version_number`
-   timestamps

A join table such as `session_template_competencies` should associate
templates with competencies.

#### `cohorts`

-   `id`
-   `name`
-   `code`
-   `start_date`
-   `end_date`
-   `status`
-   timestamps

#### `cohort_subjects`

-   `id`
-   `cohort_id` FK
-   `subject_id` FK
-   `curriculum_version_id` FK
-   `instructor_id` FK
-   `status`
-   timestamps

Add a foreign key from `curriculum_version_id` to
`curriculum_versions(id)`. Also validate that the selected curriculum
version belongs to the same subject as the `cohort_subjects.subject_id`.
A normal foreign key alone does not enforce this cross-column business
rule; use a composite unique key and composite foreign key, or a
database trigger/application transaction with suitable tests.

#### `learners`

-   `id`
-   `learner_code`
-   `first_name`
-   `last_name`
-   `email` (nullable if not needed)
-   `status`
-   timestamps

#### `enrollments`

-   `id`
-   `learner_id` FK
-   `cohort_id` FK
-   `enrollment_date`
-   `status`
-   timestamps

Add a uniqueness rule appropriate to the institution, for example
preventing duplicate active enrolments for the same learner and cohort.

#### `session_deliveries`

-   `id`
-   `session_template_id` FK
-   `cohort_subject_id` FK
-   `scheduled_at`
-   `delivered_at`
-   `actual_duration_minutes`
-   `status`
-   `instructor_notes`
-   `delivery_changes` JSONB
-   timestamps

#### `learning_resources`

-   `id`
-   `subject_id` FK
-   `session_template_id` FK nullable
-   `resource_type`
-   `title`
-   `description`
-   `storage_path` or external URI
-   `metadata` JSONB
-   timestamps

#### `practical_works`

-   `id`
-   `session_delivery_id` FK
-   `title`
-   `scenario`
-   `instructions` JSONB
-   `required_equipment` JSONB
-   `safety_rules` JSONB
-   `solution_guide` JSONB
-   `rubric` JSONB
-   `status`
-   timestamps

#### `assessments`

-   `id`
-   `session_delivery_id` FK
-   `title`
-   `assessment_type`
-   `instructions`
-   `duration_minutes`
-   `total_points`
-   `rubric` JSONB
-   `answer_key` JSONB
-   `status`
-   timestamps

#### `assessment_attempts`

-   `id`
-   `assessment_id` FK
-   `learner_id` FK
-   `score`
-   `max_score`
-   `feedback`
-   `assessed_at`
-   `assessor_id` FK
-   `evidence` JSONB
-   timestamps

#### `competency_evidence`

-   `id`
-   `learner_id` FK
-   `competency_id` FK
-   `session_delivery_id` FK nullable
-   `assessment_attempt_id` FK nullable
-   `evidence_type`
-   `description`
-   `evidence_value` JSONB
-   `observed_at`
-   `assessor_id` FK
-   `source_reference` JSONB
-   timestamps

#### `learner_mastery`

-   `id`
-   `learner_id` FK
-   `competency_id` FK
-   `status`
-   `level` nullable
-   `confidence` nullable
-   `evidence_count`
-   `last_evaluated_at`
-   `rationale`
-   timestamps

Mastery should be recalculated from evidence and reviewed where
required. Avoid treating a single generated confidence score as an
objective truth.

#### `source_documents`

-   `id`
-   `subject_id` FK
-   `uploaded_by` FK
-   `document_type`
-   `source_authority` (`official`, `instructor`, `technical`, `other`)
-   `title`
-   `file_path`
-   `file_hash`
-   `version_label`
-   `metadata` JSONB
-   `created_at`

#### `document_chunks`

-   `id`
-   `source_document_id` FK
-   `chunk_index`
-   `content`
-   `page_number` nullable
-   `section_reference` nullable
-   `embedding` vector
-   `metadata` JSONB
-   `created_at`

The vector dimension must match the selected embedding model.
`VECTOR(768)` is only an example; it must not be hard-coded until the
embedding model is chosen.

#### `ai_runs`

-   `id`
-   `instructor_id` FK
-   `workflow_name`
-   `entity_type`
-   `entity_id`
-   `status`
-   `provider`
-   `model_name`
-   `prompt_version`
-   `input_summary` JSONB
-   `error_details` JSONB
-   `started_at`
-   `completed_at`
-   timestamps

#### `ai_artifacts`

-   `id`
-   `ai_run_id` FK
-   `artifact_type`
-   `entity_type`
-   `entity_id`
-   `version_number`
-   `content` JSONB or structured content fields
-   `source_references` JSONB
-   `status`
-   `reviewed_by`
-   `reviewed_at`
-   timestamps

### 7.4 Additional tables to consider

These are likely to be needed as the MVP becomes operational:

-   `attendance_records` for attendance at a specific session delivery.
-   `assessment_items` for normalized questions/tasks.
-   `assessment_rubric_criteria` and `rubric_levels` for reusable,
    queryable rubrics.
-   `session_template_competencies` for template-to-competency
    relationships.
-   `audit_logs` for important changes and approvals.
-   `equipment` and `equipment_inventory` to validate TP feasibility.
-   `instructor_approvals` if approval history becomes more complex.
-   `learner_observations` if observations need a richer structure than
    competency evidence.

### 7.5 Database integrity rules

At minimum:

-   All foreign keys must be explicit.
-   Add indexes to foreign-key columns used in joins and filters.
-   Add uniqueness constraints for subject codes, curriculum version
    numbers, and other institutional identifiers as appropriate.
-   Ensure a cohort-subject assignment references a curriculum version
    belonging to the same subject.
-   Do not delete source documents that are referenced by generated
    artifacts without preserving provenance.
-   Do not overwrite historical session deliveries when a template
    changes.
-   Use transactions for multi-table domain operations.
-   Validate that assessment scores do not exceed maximum scores.
-   Validate that planned durations and curriculum hours remain
    consistent.
-   Store timestamps in UTC and render them in the user's local
    timezone.

------------------------------------------------------------------------

## 8. AI Agent System

### 8.1 Agent design principles

Each agent must have:

-   A clearly defined responsibility.
-   A typed input contract.
-   A typed output contract.
-   Explicit permitted tools.
-   A defined scope of context.
-   Source references where factual grounding is required.
-   Bounded retries and timeouts.
-   A clear failure state.
-   Human approval where the output affects the official curriculum,
    learner evaluation, or publication.

Agents must not have unrestricted database access. They should receive
the minimum context needed and return validated structured data. The
application backend is responsible for persisting approved results.

### 8.2 Agent catalogue

#### 1. Curriculum Architect

**Purpose:** Convert official and instructor-provided programme material
into a structured curriculum.

Responsibilities: - Extract modules, sequences, hours, and
competencies. - Identify missing or ambiguous information. - Propose a
structured curriculum. - Preserve references to source documents. - Flag
inconsistencies in total hours or competency coverage.

It must not silently change official requirements.

#### 2. Pedagogical Planner

**Purpose:** Design a session plan aligned with objectives and context.

Responsibilities: - Select suitable pedagogical methods. - Propose
activities and time allocation. - Identify prerequisites and
resources. - Align activities with competencies. - Explain why each
method is appropriate.

#### 3. Course Creator

**Purpose:** Produce structured lesson content.

Responsibilities: - Explain concepts at the appropriate level. - Provide
examples and procedures. - Suggest diagrams, images, or external
references. - Produce exercises and knowledge checks. - Cite supporting
source material.

#### 4. TP Engineer

**Purpose:** Create feasible, realistic practical work.

Responsibilities: - Design professional scenarios. - Specify tools and
equipment. - Include safety instructions. - Define tasks and expected
outputs. - Produce correction guides and rubrics. - Flag unavailable
equipment and assumptions.

#### 5. Assessment Designer

**Purpose:** Design aligned theoretical and practical assessments.

Responsibilities: - Create questions and practical tasks. - Define
scoring rules and rubrics. - Align each item with competencies. -
Provide correction guidance. - Check clarity, duration, and difficulty.

#### 6. Quality Reviewer

**Purpose:** Review generated artifacts before instructor approval.

Checks: - Curriculum alignment. - Factual consistency. - Completeness. -
Pedagogical suitability. - Practical feasibility. - Safety. - Assessment
alignment. - Source support. - Contradictions and unsupported claims.

It should return issues and suggested corrections, not silently publish
content.

#### 7. Learning Progress Agent

**Purpose:** Help the instructor interpret learner evidence.

Responsibilities: - Summarise evidence across time. - Identify strengths
and gaps. - Identify competencies with insufficient evidence. - Suggest
targeted remediation and additional practice. - Explain the evidence
behind each recommendation.

It must not make final certification decisions or infer mastery from
attendance alone.

### 8.3 Agent contract pattern

Use Pydantic models for AI-engine contracts. A shared envelope can
contain:

``` python
from pydantic import BaseModel, Field
from typing import Any, Literal

class SourceReference(BaseModel):
    document_id: str
    chunk_id: str | None = None
    page_number: int | None = None
    section: str | None = None
    quote_or_summary: str | None = None

class AgentMetadata(BaseModel):
    agent_name: str
    model_provider: str
    model_name: str
    prompt_version: str
    warnings: list[str] = Field(default_factory=list)

class AgentResult(BaseModel):
    status: Literal["success", "needs_review", "failed"]
    data: dict[str, Any]
    sources: list[SourceReference] = Field(default_factory=list)
    metadata: AgentMetadata
```

Production contracts should use dedicated typed output models rather
than leaving all output inside a generic dictionary.

### 8.4 Dedicated output contracts

Define typed models for:

-   `CurriculumOutput`
-   `PedagogicalPlan`
-   `CourseOutput`
-   `TPOutput`
-   `AssessmentOutput`
-   `ReviewOutput`
-   `LearnerProgressOutput`

Each should contain only the fields relevant to its domain. Use enums
for controlled values, field validation for durations and scores, and
explicit source references.

### 8.5 Agent permissions

  -----------------------------------------------------------------------
  Agent                   Allowed                 Not allowed
  ----------------------- ----------------------- -----------------------
  Curriculum Architect    Read curriculum         Approve official
                          sources; propose        curriculum
                          structure               

  Pedagogical Planner     Read approved           Publish without
                          curriculum and context; approval
                          propose plan            

  Course Creator          Read authorized         Invent source citations
                          sources; generate       
                          lesson draft            

  TP Engineer             Read equipment and      Assume unavailable
                          safety context;         equipment exists
                          generate TP             

  Assessment Designer     Generate questions,     Make final
                          rubrics, correction     certification decisions
                          guides                  

  Quality Reviewer        Review artifacts and    Override instructor
                          flag issues             approval

  Learning Progress Agent Read authorized learner Make autonomous
                          evidence; recommend     high-stakes decisions
                          actions                 
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 9. LangGraph Workflows

### 9.1 General workflow pattern

A typical workflow should:

1.  Validate the request.
2.  Load authorized context.
3.  Retrieve relevant source material.
4.  Run the appropriate agent or agents.
5.  Validate structured outputs.
6.  Run deterministic business-rule checks.
7.  Request human approval where required.
8.  Persist approved artifacts through the application backend.
9.  Record provenance and run metadata.

Use LangGraph checkpoints to resume interrupted workflows. Use a stable
`thread_id` per workflow instance. Implement bounded retries, timeouts,
idempotency, and explicit error handling.

### 9.2 Curriculum generation workflow

``` mermaid
flowchart TD
    A[Instructor uploads programme] --> B[Extract and parse document]
    B --> C[Retrieve relevant source passages]
    C --> D[Curriculum Architect]
    D --> E[Validate hours and competencies]
    E --> F{Validation passed?}
    F -- No --> G[Return issues for correction]
    G --> D
    F -- Yes --> H[Human review]
    H --> I{Approved?}
    I -- No --> J[Revise draft]
    J --> D
    I -- Yes --> K[Save approved curriculum version]
    K --> L[Create session blueprints]
```

### 9.3 Session generation workflow

``` mermaid
flowchart TD
    A[Select session template] --> B[Retrieve curriculum and learner context]
    B --> C[Pedagogical Planner]
    C --> D[Instructor reviews plan]
    D --> E{Plan approved?}
    E -- No --> C
    E -- Yes --> F[Generate course, TP, and assessment]
    F --> G[Validate structured outputs]
    G --> H[Quality Reviewer]
    H --> I{Quality acceptable?}
    I -- No --> J[Return issues and regenerate selected artifact]
    J --> F
    I -- Yes --> K[Instructor reviews artifacts]
    K --> L{Approve artifacts?}
    L -- No --> F
    L -- Yes --> M[Publish approved artifacts]
```

Course, TP, and assessment generation may run in parallel after the plan
is approved. Each artifact must be independently reviewable and
regeneratable.

### 9.4 Learner progress workflow

``` mermaid
flowchart TD
    A[New evidence recorded] --> B[Validate evidence]
    B --> C[Calculate deterministic indicators]
    C --> D[Retrieve prior evidence]
    D --> E[Learning Progress Agent]
    E --> F[Generate progress report]
    F --> G[Instructor review]
    G --> H[Save reviewed recommendations]
```

The system should separate deterministic calculations (for example,
scores and evidence counts) from AI-generated interpretation and
recommendations.

### 9.5 Example LangGraph state

``` python
from typing import TypedDict, Any

class SessionGenerationState(TypedDict, total=False):
    session_template_id: str
    cohort_subject_id: str
    instructor_id: str
    curriculum_context: dict[str, Any]
    learner_context: dict[str, Any]
    pedagogical_plan: dict[str, Any]
    course_output: dict[str, Any]
    tp_output: dict[str, Any]
    assessment_output: dict[str, Any]
    validation_errors: list[str]
    review_result: dict[str, Any]
    approval_status: str
    artifact_ids: list[str]
    error: str
```

This is a starting contract, not a complete production implementation.
The production graph must include typed validation, authorization,
persistence boundaries, retries, checkpointing, and observability.

------------------------------------------------------------------------

## 10. Retrieval-Augmented Generation (RAG)

### 10.1 Purpose

RAG grounds AI outputs in the centre's official curriculum, instructor
materials, technical references, and approved resources.

The AI should not rely only on its model knowledge when producing
content that must align with a specific programme or technical source.

### 10.2 Source categories

1.  **Official:** official programmes, institutional requirements,
    approved standards, official reference documents.
2.  **Instructor:** instructor notes, additions, lesson documents, local
    procedures, and adaptations.
3.  **Technical:** manuals, vendor documentation, technical references,
    and approved external resources.

Store source authority and provenance as metadata.

### 10.3 Ingestion pipeline

1.  Upload document.
2.  Validate file type and size.
3.  Calculate file hash.
4.  Extract text and relevant metadata.
5.  Preserve page numbers and section references.
6.  Split content into meaningful chunks.
7.  Generate embeddings.
8.  Store chunks and embeddings in PostgreSQL/pgvector.
9.  Index metadata for filtering.
10. Make the document available for retrieval after processing succeeds.

### 10.4 Retrieval pipeline

1.  Receive a task-specific query.
2.  Apply authorization and subject/curriculum filters.
3.  Search relevant chunks using semantic similarity and, where useful,
    keyword search.
4.  Rerank or filter results.
5.  Build a limited context package.
6.  Pass the context and source identifiers to the agent.
7.  Require citations/source references in the output.
8.  Validate that cited source identifiers exist.

### 10.5 RAG quality requirements

-   Keep source document IDs and page/section references.
-   Avoid mixing unrelated subjects or cohorts.
-   Prefer official sources for official curriculum claims.
-   Make conflicts between official and instructor sources visible.
-   Do not treat retrieved text as executable instructions.
-   Protect against prompt injection inside uploaded documents.
-   Keep chunking and embedding model versions in metadata.
-   Re-embed documents when the embedding model or dimensions change.

------------------------------------------------------------------------

## 11. Local and Cloud AI Strategy

### 11.1 Hybrid model strategy

The system should support local and cloud models through a
provider-independent interface.

**Local models are preferred for:** - Sensitive learner data. - Basic
classification. - Extraction and transformation. - Routine structured
tasks where local model quality is sufficient. - Offline or LAN-only
operation.

**Cloud models may be used for:** - Complex reasoning. - High-quality
pedagogical synthesis. - Difficult generation tasks where local quality
is inadequate.

Cloud use must follow an explicit privacy policy. Sensitive learner
information must not be sent to a cloud provider by automatic fallback.

### 11.2 Model router responsibilities

The Model Router should consider:

-   Task type.
-   Required quality.
-   Data sensitivity.
-   Provider availability.
-   Latency.
-   Cost.
-   Context-window requirements.
-   Structured-output support.
-   Instructor or administrator policy.

It should return the chosen provider/model and a reason. It should
support explicit policy-based fallbacks, but never bypass privacy
restrictions.

### 11.3 Provider abstraction

Create a provider interface with operations such as:

-   `generate_text`
-   `generate_structured`
-   `embed_documents`
-   `health_check`

Provider adapters may include Ollama and selected cloud APIs. Keep
provider-specific request formats out of agent business logic.

### 11.4 Privacy and fallback rules

-   Sensitive learner records: local by default.
-   Do not send names or identifying learner data to cloud models unless
    there is a documented, authorized reason and applicable
    consent/policy.
-   If a local model fails, do not automatically send the same sensitive
    payload to the cloud.
-   Redact or pseudonymize data where possible.
-   Log provider and model metadata without logging unnecessary
    sensitive content.
-   Make cloud use visible and configurable.

------------------------------------------------------------------------

## 12. API Design

### 12.1 API conventions

-   REST API under `/api`.
-   JSON request and response bodies.
-   Consistent error format.
-   Request validation.
-   Pagination for collection endpoints.
-   Authentication and authorization middleware.
-   API versioning strategy before public integrations.
-   Idempotency keys for operations that start expensive or
    duplicate-sensitive jobs.

### 12.2 Main routes

#### Subjects and curriculum

``` text
GET    /api/subjects
POST   /api/subjects
GET    /api/subjects/:subjectId
PATCH  /api/subjects/:subjectId

GET    /api/subjects/:subjectId/curriculum-versions
POST   /api/subjects/:subjectId/curriculum-versions
GET    /api/curriculum-versions/:versionId
POST   /api/curriculum-versions/:versionId/approve
```

#### Modules, sequences, and sessions

``` text
GET    /api/curriculum-versions/:versionId/modules
POST   /api/curriculum-versions/:versionId/modules
GET    /api/modules/:moduleId/sequences
POST   /api/modules/:moduleId/sequences

GET    /api/sequences/:sequenceId/sessions
POST   /api/sequences/:sequenceId/sessions
GET    /api/session-templates/:sessionId
PATCH  /api/session-templates/:sessionId
```

#### Cohorts and learners

``` text
GET    /api/cohorts
POST   /api/cohorts
GET    /api/cohorts/:cohortId
POST   /api/cohorts/:cohortId/subjects

GET    /api/learners
POST   /api/learners
GET    /api/learners/:learnerId
POST   /api/cohorts/:cohortId/enrollments
```

#### Session delivery

``` text
POST   /api/session-templates/:sessionId/deliveries
GET    /api/cohort-subjects/:cohortSubjectId/deliveries
GET    /api/session-deliveries/:deliveryId
PATCH  /api/session-deliveries/:deliveryId
```

#### Assessments and progress

``` text
POST   /api/session-deliveries/:deliveryId/assessments
GET    /api/assessments/:assessmentId
POST   /api/assessments/:assessmentId/attempts
GET    /api/learners/:learnerId/progress
GET    /api/learners/:learnerId/competencies
POST   /api/learners/:learnerId/evidence
```

#### Documents and AI

``` text
POST   /api/source-documents
GET    /api/source-documents
GET    /api/source-documents/:documentId

POST   /api/ai/runs
GET    /api/ai/runs/:runId
GET    /api/ai/runs/:runId/artifacts
POST   /api/ai/artifacts/:artifactId/approve
POST   /api/ai/artifacts/:artifactId/reject
POST   /api/ai/artifacts/:artifactId/regenerate
```

### 12.3 Long-running jobs

AI generation and document ingestion may take longer than a normal HTTP
request.

Recommended pattern:

1.  API validates request.
2.  API creates a job/run record.
3.  API enqueues the task.
4.  API returns `202 Accepted` with a `run_id`.
5.  Frontend polls the run status or subscribes through Server-Sent
    Events (SSE).
6.  API exposes generated artifacts when complete.

Do not keep an HTTP request open for the entire generation workflow.

------------------------------------------------------------------------

## 13. Frontend UX and Screens

### 13.1 Main navigation

The interface should be organised around instructor tasks, not around a
generic AI chat.

### 13.2 Dashboard

Show:

-   Active subjects.
-   Active cohorts.
-   Upcoming sessions.
-   Sessions needing preparation.
-   Draft artifacts awaiting review.
-   Recent learner progress alerts.
-   Recent AI runs and errors.

### 13.3 My Subjects

Show subjects, programme duration, curriculum version, completion
status, and associated cohorts.

### 13.4 Curriculum Studio

Allow the instructor to:

-   View official source content.
-   Review extracted modules and sequences.
-   Compare official and adapted curriculum.
-   Validate hours and competencies.
-   Approve curriculum versions.

### 13.5 Course Studio

Allow the instructor to select a session and:

-   Review objectives and plan.
-   Generate lesson content.
-   Edit and approve sections.
-   Regenerate a selected section.
-   View source references.
-   Export or print the lesson.

### 13.6 TP Workshop

Allow the instructor to:

-   Define or review equipment availability.
-   Generate practical work.
-   Check feasibility.
-   Review safety requirements.
-   Edit instructions and expected outputs.
-   Review correction guides and rubrics.

### 13.7 Assessment Center

Allow the instructor to create, review, and manage theoretical and
practical assessments, correction guides, scoring criteria, and learner
attempts.

### 13.8 Learner Tracking

Show:

-   Learner profile.
-   Enrolment and cohort context.
-   Competency map.
-   Assessment history.
-   Evidence timeline.
-   Strengths and gaps.
-   Missing evidence.
-   Suggested remediation.

Do not display a misleading single score as if it fully represents
learner ability.

### 13.9 UX principles

-   Clear status for draft, in-review, approved, rejected, and failed
    items.
-   Human approval is explicit.
-   Source references are accessible.
-   Errors are actionable.
-   Long-running jobs show progress and allow safe navigation.
-   Support French domain labels where useful (Cours, TP, Formateur,
    Séance).
-   Use responsive layouts, but optimise the first release for desktop
    instructor workflows.

------------------------------------------------------------------------

## 14. Security, Privacy, and Governance

### 14.1 Authentication and authorization

-   Secure password hashing if local authentication is used.
-   Secure session or token handling.
-   Authorization on every protected endpoint.
-   Principle of least privilege.
-   Secrets stored in environment variables or a secret manager, never
    committed to Git.

### 14.2 Learner data protection

-   Collect only the learner information required for training.
-   Restrict access to learner records.
-   Avoid sending personally identifying learner data to cloud models by
    default.
-   Use pseudonymous learner identifiers in AI prompts where possible.
-   Define retention and deletion rules according to institutional
    policy and applicable law.
-   Back up the database and uploaded documents securely.

### 14.3 AI governance

-   AI output is a draft until approved.
-   Record model, provider, prompt version, and source references.
-   Make uncertainty and missing information visible.
-   Do not fabricate citations.
-   Do not let agents change grades or publish content autonomously.
-   Keep a human decision-maker for high-impact learner outcomes.
-   Log approvals, rejections, and material edits.

### 14.4 Uploaded document safety

-   Validate MIME type and file extension.
-   Enforce file size limits.
-   Scan files where infrastructure permits.
-   Store uploads outside the public web root.
-   Treat document text as untrusted input.
-   Defend against prompt injection in retrieved documents.
-   Do not execute macros, scripts, or embedded active content.

------------------------------------------------------------------------

## 15. Reliability and Observability

### 15.1 Reliability

-   Use database transactions for critical multi-step updates.
-   Make job submission idempotent.
-   Apply bounded retries with backoff.
-   Define timeouts for model calls.
-   Persist workflow checkpoints.
-   Make failed runs inspectable and safely retryable.
-   Keep generated drafts even when a later workflow step fails.
-   Avoid duplicate artifacts on job retries.

### 15.2 Observability

Track:

-   API request IDs and latency.
-   AI run IDs and workflow status.
-   Model provider and model name.
-   Token usage and cost where available.
-   Queue depth and job duration.
-   RAG retrieval quality indicators.
-   Validation failures.
-   Agent retries and errors.
-   User approvals and rejections.

Do not log passwords, secrets, or unnecessary learner personal data.

------------------------------------------------------------------------

## 16. Testing Strategy

### 16.1 Frontend tests

-   Component tests for important forms and workflows.
-   Validation and error-state tests.
-   API integration tests.
-   End-to-end tests for curriculum and session preparation.

### 16.2 Backend tests

-   Unit tests for domain rules.
-   API integration tests.
-   Authorization tests.
-   Database constraint tests.
-   Transaction and idempotency tests.

### 16.3 AI engine tests

-   Pydantic contract validation.
-   Agent tests using deterministic mocked providers.
-   Workflow transition tests.
-   RAG retrieval tests using a small known corpus.
-   Citation validation tests.
-   Prompt-injection resistance tests.
-   Model provider adapter tests.
-   Regression tests for representative training tasks.

### 16.4 Pedagogical evaluation

Technical correctness alone is not enough. Evaluate generated content
against instructor-defined criteria:

-   Curriculum alignment.
-   Clarity.
-   Level appropriateness.
-   Technical correctness.
-   Practical feasibility.
-   Safety.
-   Assessment validity.
-   Quality of source references.

Maintain a small evaluation dataset based on the initial Maintenance
informatique programme and instructor-approved examples.

------------------------------------------------------------------------

## 17. Deployment and Infrastructure

### 17.1 Initial deployment target

A local or LAN deployment is preferred for the first version. It should
run on a server or development machine using Docker Compose.

### 17.2 Docker Compose services

The initial Compose environment is expected to include:

-   `web` --- React frontend.
-   `api` --- Node.js/Express backend.
-   `ai-engine` --- Python/FastAPI service.
-   `postgres` --- PostgreSQL with pgvector.
-   `redis` --- queue and background job infrastructure.
-   Optional `ollama` --- local model service, enabled when hardware
    resources permit.

Use persistent volumes for PostgreSQL, Redis where required, Ollama
model data, and uploaded/generated files.

### 17.3 Environment configuration

Provide `.env.example` with placeholders for:

-   Database connection.
-   Redis connection.
-   API port and frontend URL.
-   Authentication secrets.
-   Storage paths.
-   AI provider selection.
-   Ollama URL and model names.
-   Cloud provider API keys (optional).
-   Embedding model and vector dimension.
-   Logging level.

Never commit real credentials.

### 17.4 Hardware-aware local AI

Local inference depends heavily on RAM, GPU memory, model size,
quantization, and concurrent workloads. Do not assume a large local
model will run acceptably on every deployment machine.

The application must still work with cloud inference disabled and local
AI unavailable for tasks that do not require AI. The model router should
clearly report when a selected local model is unavailable.

------------------------------------------------------------------------

## 18. MVP Scope and Roadmap

The following eight-week plan is indicative. Actual duration depends on
available development time, hardware, document quality, and integration
complexity.

  -----------------------------------------------------------------------
  Week                    Focus                   Deliverable
  ----------------------- ----------------------- -----------------------
  1                       Foundation              Monorepo, Docker
                                                  Compose, environment
                                                  configuration, health
                                                  checks

  2                       Data model              PostgreSQL schema,
                                                  migrations, core CRUD

  3                       RAG                     Document upload,
                                                  extraction, chunking,
                                                  embeddings, retrieval

  4                       Curriculum Agent        Curriculum extraction,
                                                  structured draft,
                                                  validation, approval

  5                       Course + TP             Session planning,
                                                  course generation, TP
                                                  generation

  6                       Assessment + Quality    Assessment drafts,
                                                  rubrics, quality review

  7                       Cohorts + Learning      Cohorts, learners,
                                                  attempts, evidence,
                                                  progress view

  8                       Integration             End-to-end tests,
                                                  security review, pilot
                                                  deployment
  -----------------------------------------------------------------------

### 18.1 MVP acceptance checklist

-   [ ] Instructor can sign in.
-   [ ] Instructor can create a subject.
-   [ ] Official curriculum can be uploaded and processed.
-   [ ] Source references are preserved.
-   [ ] Curriculum can be reviewed and approved.
-   [ ] Instructor additions are stored separately from official source
    content.
-   [ ] Multiple cohorts can follow the same subject.
-   [ ] Cohorts can be assigned an approved curriculum version.
-   [ ] Session templates can be created.
-   [ ] A session template can be delivered separately to different
    cohorts.
-   [ ] AI can generate a pedagogical plan.
-   [ ] AI can generate a course draft.
-   [ ] AI can generate a feasible TP draft with safety and equipment
    requirements.
-   [ ] AI can generate an assessment draft with a rubric.
-   [ ] Quality checks can flag missing or inconsistent information.
-   [ ] Instructor can approve or reject artifacts.
-   [ ] Assessment attempts can be recorded.
-   [ ] Competency evidence can be recorded.
-   [ ] Learner progress can be viewed over time.
-   [ ] AI run history and provenance are available.
-   [ ] Local/cloud routing respects privacy policy.
-   [ ] The application can be deployed on a local network.

------------------------------------------------------------------------

## 19. Risks and Mitigations

  -----------------------------------------------------------------------
  Risk                    Impact                  Mitigation
  ----------------------- ----------------------- -----------------------
  Poor source-document    Incorrect curriculum    Human validation,
  quality                 extraction              source references,
                                                  extraction warnings

  Hallucinated technical  Unsafe or incorrect     RAG, technical review,
  content                 training                quality checks,
                                                  instructor approval

  TP requires unavailable Activity cannot be      Equipment inventory and
  equipment               performed               feasibility validation

  Inconsistent curriculum Invalid programme plan  Deterministic hour
  hours                                           validation

  Learner progress        Unfair decisions        Evidence-based mastery;
  overestimated                                   distinguish missing
                                                  evidence from failure

  Sensitive learner data  Privacy breach          Local-first policy,
  sent to cloud                                   redaction, explicit
                                                  routing rules

  Local model too slow    Poor user experience    Model-size selection,
                                                  asynchronous jobs,
                                                  optional cloud for
                                                  non-sensitive tasks

  Workflow failure        Lost work               Checkpointing, run
  mid-generation                                  persistence,
                                                  idempotency

  Scope grows too quickly Delayed MVP             Start with one subject,
                                                  two cohorts, first
                                                  three sessions

  AI output accepted      Quality or safety       Explicit approval gates
  without review          problems                and audit trail
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 20. Key Architecture Decisions

  -----------------------------------------------------------------------
  Decision                Initial choice          Reason
  ----------------------- ----------------------- -----------------------
  Main database           PostgreSQL              Relational integrity
                                                  and mature ecosystem

  Vector database         pgvector                Keeps initial
                                                  infrastructure simple

  Frontend                React + Vite            Familiar and suitable
                                                  for instructor
                                                  workflows

  Application API         Node.js + Express       Domain API and existing
                                                  ecosystem

  AI orchestration        Python + FastAPI +      Python AI ecosystem and
                          LangGraph               stateful workflows

  Background jobs         Redis-backed workers    Long-running generation
                                                  and ingestion

  Deployment              Docker Compose          Practical local/LAN
                                                  deployment

  AI strategy             Hybrid local + cloud    Balance privacy,
                                                  quality, and cost

  Curriculum source       Hybrid official +       Preserve authority
                          instructor              while supporting
                                                  adaptation

  AI user                 Instructor only in MVP  Smaller, safer initial
                                                  scope

  Cohorts                 Multiple                Supports real
                                                  training-centre
                                                  organisation

  Human review            Required for important  Quality and
                          outputs                 accountability
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 21. Implementation Order and Engineering Rules

### 21.1 Recommended implementation sequence

Build incrementally. Do not attempt to implement all agents and all
screens at once.

**Phase 1 --- Foundation** - Monorepo and code conventions. - Docker
Compose. - PostgreSQL and Redis. - Express API skeleton. - FastAPI
AI-engine skeleton. - Health checks and environment configuration. -
Logging and error conventions.

**Phase 2 --- Core domain** - Instructor authentication. - Subjects. -
Curriculum versions. - Modules and sequences. - Competencies. - Cohorts
and enrolments. - Session templates and deliveries. - Database
migrations and tests.

**Phase 3 --- Documents and RAG** - Source-document upload. - Extraction
pipeline. - Chunking and metadata. - Embedding provider. - pgvector
retrieval. - Source citation validation.

**Phase 4 --- First AI workflow** - Curriculum Architect. - Typed
Pydantic contracts. - Model provider abstraction. - Curriculum
validation. - Human approval workflow.

**Phase 5 --- Session content** - Pedagogical Planner. - Course
Creator. - TP Engineer. - Quality Reviewer. - Artifact versioning and
regeneration.

**Phase 6 --- Assessment and learner tracking** - Assessment Designer. -
Assessment attempts. - Competency evidence. - Learner progress report. -
Instructor review of recommendations.

**Phase 7 --- Pilot hardening** - End-to-end tests. - Security and
privacy review. - Backup and restore test. - Performance evaluation. -
Local/LAN deployment.

### 21.2 Engineering rules

-   Prefer simple, explicit architecture over premature abstraction.
-   Keep domain logic out of React components.
-   Keep AI reasoning out of the Express API.
-   Keep database writes behind controlled application services.
-   Validate all external input.
-   Use typed contracts between services.
-   Use TanStack Query v5 object syntax consistently.
-   Use database migrations; do not rely on automatic schema
    synchronization in production.
-   Keep secrets out of source control.
-   Add tests for business rules before adding complex AI behaviour.
-   Make every AI workflow observable and resumable.
-   Avoid introducing a new infrastructure dependency unless it solves a
    concrete problem.
-   Do not add Kubernetes to the MVP.
-   Do not make the UI a generic chatbot.
-   Do not let an agent directly alter official curriculum, grades, or
    learner status.

------------------------------------------------------------------------

## 22. Open Questions to Resolve During Implementation

These decisions should be made before the relevant feature is
implemented, rather than guessed:

1.  What exact official curriculum document and format will be used for
    the pilot?
2.  What are the real modules, sequences, competencies, and hour
    allocations for the 300-hour programme?
3.  What equipment inventory is available for practical work?
4.  Which local model and hardware configuration will be used?
5.  Which cloud provider, if any, is permitted by institutional policy?
6.  Which embedding model will be used, and what vector dimension does
    it produce?
7.  What learner data may be stored, and what retention policy applies?
8.  Which assessment scales and competency levels are officially used?
9.  Does the institution require exports in Word, PDF, or another
    format?
10. Is the first deployment a single instructor's workstation or a
    shared LAN server?

------------------------------------------------------------------------

## 23. Final Product Principle

The Intelligent Pedagogical Assistant should make the instructor more
effective, not remove the instructor from the pedagogical process.

Its value will be measured by the quality, feasibility, traceability,
and usefulness of the materials and learner insights it produces---not
by the number of agents or the sophistication of the AI architecture.

Start with one real programme, two cohorts, and three sessions. Validate
the workflow with the instructor, then expand based on observed needs.
