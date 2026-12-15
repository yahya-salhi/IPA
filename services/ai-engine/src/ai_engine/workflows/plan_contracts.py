from datetime import UTC, datetime
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    StrictStr,
    StringConstraints,
    model_validator,
)

from .contracts import (
    AgentMetadata,
    CheckpointPayload,
    EventPayload,
    RunWarning,
    SourceReference,
)

PEDAGOGICAL_PLAN_SCHEMA_VERSION: Literal["1.0"] = "1.0"
PEDAGOGICAL_PLAN_WORKFLOW_NAME: Literal["pedagogical_plan_generation"] = (
    "pedagogical_plan_generation"
)

DeliveryType = Literal["theoretical", "practical", "mixed"]
ObjectiveClassification = Literal[
    "official_requirement",
    "officially_derived",
    "instructor_defined",
]
ActivityPhase = Literal[
    "introduction",
    "presentation",
    "demonstration",
    "guided_practice",
    "independent_practice",
    "assessment",
    "synthesis",
    "transition",
]
ResourceCategory = Literal[
    "equipment",
    "software",
    "material",
    "documentation",
    "other",
]
ResourceRequirementLevel = Literal["mandatory", "optional", "alternative"]
AssessmentMethod = Literal[
    "diagnostic_questioning",
    "formative_check",
    "practical_observation",
    "tp_checklist",
    "written_exercise",
    "oral_questioning",
    "none",
]
CitationRefKind = Literal["retrieved_chunk", "structured_baseline"]
CitationClaimType = Literal[
    "official_requirement",
    "pedagogical_guidance",
    "evaluation_guidance",
    "instructor_enrichment",
]
CitationTargetSection = Literal[
    "objectives",
    "competencies",
    "methods",
    "activities",
    "resources",
    "safety",
    "assessment",
    "general",
]
RetrievalBucketStatus = Literal[
    "sufficient",
    "source_not_found",
    "document_not_provided",
    "no_scoped_enrichment",
    "excluded_by_request",
]
PlanMockScenario = Literal[
    "valid_cited",
    "empty_citations",
    "repairable_then_valid",
    "repairable_then_invalid",
    "role_mismatch",
    "fabricated_chunk",
    "enrichment_as_official",
    "duration_mismatch",
    "secret_leak",
]
PLAN_MOCK_SCENARIOS: tuple[PlanMockScenario, ...] = (
    "valid_cited",
    "empty_citations",
    "repairable_then_valid",
    "repairable_then_invalid",
    "role_mismatch",
    "fabricated_chunk",
    "enrichment_as_official",
    "duration_mismatch",
    "secret_leak",
)

TrimmedStr1To40 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)
]
TrimmedStr1To60 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)
]
TrimmedStr1To200 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]
TrimmedStr1To300 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)
]
TrimmedStr1To1500 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=1, max_length=1500)
]
TrimmedStr1 = Annotated[StrictStr, StringConstraints(strip_whitespace=True, min_length=1)]
TrimmedStr2To120 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=2, max_length=120)
]
TrimmedStr2To150 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=2, max_length=150)
]
TrimmedStr2To200 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=2, max_length=200)
]
TrimmedStr2To300 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=2, max_length=300)
]
TrimmedStr2To1000 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=2, max_length=1000)
]
TrimmedStr2To1500 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=2, max_length=1500)
]
TrimmedStr3To200 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=3, max_length=200)
]
TrimmedStr3To400 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=3, max_length=400)
]
TrimmedStr5To300 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=5, max_length=300)
]
TrimmedStr5To400 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=5, max_length=400)
]
TrimmedStr5To500 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=5, max_length=500)
]
TrimmedStr10To1000 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=10, max_length=1000)
]
TrimmedStr10To1500 = Annotated[
    StrictStr, StringConstraints(strip_whitespace=True, min_length=10, max_length=1500)
]


class PlanSourceCitation(BaseModel):
    """Shallow provider-safe citation reference (ADR-04 §7.2, exact parity with ndjsonPlanSourceCitationSchema)."""

    model_config = ConfigDict(extra="forbid")

    citation_id: TrimmedStr1To40
    ref_kind: CitationRefKind
    chunk_id: TrimmedStr1 | None = None
    baseline_ref: TrimmedStr1To200 | None = None
    claim_type: CitationClaimType
    target_section: CitationTargetSection
    claim: TrimmedStr5To400

    @model_validator(mode="after")
    def validate_ref_xor(self) -> "PlanSourceCitation":
        if self.ref_kind == "retrieved_chunk":
            if self.chunk_id is None:
                raise ValueError("chunk_id est obligatoire lorsque ref_kind = 'retrieved_chunk'.")
            if self.baseline_ref is not None:
                raise ValueError("baseline_ref doit être null lorsque ref_kind = 'retrieved_chunk'.")
        else:
            if self.baseline_ref is None:
                raise ValueError(
                    "baseline_ref est obligatoire lorsque ref_kind = 'structured_baseline'."
                )
            if self.chunk_id is not None:
                raise ValueError("chunk_id doit être null lorsque ref_kind = 'structured_baseline'.")
        return self


class ProposedLearningObjective(BaseModel):
    """Exact parity with wireProposedLearningObjectiveSchema."""

    model_config = ConfigDict(extra="forbid")

    objective_id: TrimmedStr1To40
    statement: TrimmedStr5To500
    proposed_classification: ObjectiveClassification
    competency_codes: list[TrimmedStr1To60] = Field(default_factory=list, max_length=10)
    supporting_citation_ids: list[TrimmedStr1To40] = Field(default_factory=list, max_length=20)


class PedagogicalMethodWire(BaseModel):
    """Exact parity with wirePedagogicalMethodSchema."""

    model_config = ConfigDict(extra="forbid")

    method_id: TrimmedStr1To40
    name: TrimmedStr2To120
    rationale: TrimmedStr5To500


class PlannedActivityWire(BaseModel):
    """Exact parity with wirePlannedActivitySchema."""

    model_config = ConfigDict(extra="forbid")

    order: StrictInt = Field(ge=1)
    title: TrimmedStr3To200
    phase: ActivityPhase
    duration_minutes: StrictInt = Field(ge=1, le=600)
    description: TrimmedStr10To1000
    method_id: TrimmedStr1To40
    instructor_role: TrimmedStr3To400
    learner_activity: TrimmedStr3To400
    competency_codes: list[TrimmedStr1To60] = Field(default_factory=list, max_length=10)
    resource_ids: list[TrimmedStr1To40] = Field(default_factory=list, max_length=15)


class PlanResourceWire(BaseModel):
    """Exact parity with wirePlanResourceSchema."""

    model_config = ConfigDict(extra="forbid")

    resource_id: TrimmedStr1To40
    name: TrimmedStr2To150
    category: ResourceCategory
    requirement_level: ResourceRequirementLevel
    quantity_or_spec: TrimmedStr1To200 | None = None
    constraint_note: TrimmedStr1To300 | None = None


class PlanAssessmentApproachWire(BaseModel):
    """Exact parity with wirePlanAssessmentApproachSchema.

    Server-owned `requires_evaluation_guide_review` is intentionally omitted and forbidden.
    """

    model_config = ConfigDict(extra="forbid")

    summary: TrimmedStr10To1000
    methods: list[AssessmentMethod] = Field(min_length=1, max_length=6)
    evaluation_criteria_codes: list[TrimmedStr1To60] = Field(default_factory=list, max_length=20)
    observable_evidence: list[TrimmedStr5To300] = Field(min_length=1, max_length=10)


class PedagogicalPlanOutput(BaseModel):
    """Strict Pydantic v2 wire contract — PedagogicalPlanOutput v1.0 (ADR-04 §7.2).

    Exact field-by-field parity with `wirePedagogicalPlanOutputSchema` in
    `services/api/src/domain/pedagogical-plan-mapper.ts`. Server-owned fields
    (`planned_minutes`, `requires_evaluation_guide_review`, lifecycle/revision/status
    fields) are intentionally omitted and rejected by `extra="forbid"`.
    """

    model_config = ConfigDict(extra="forbid")

    schema_version: Literal["1.0"]
    title: TrimmedStr3To200
    description: TrimmedStr10To1500
    learner_level: TrimmedStr2To200
    delivery_type: DeliveryType
    prerequisites: list[TrimmedStr2To300] = Field(default_factory=list, max_length=15)
    learning_objectives: list[ProposedLearningObjective] = Field(min_length=1, max_length=12)
    competency_codes: list[TrimmedStr1To60] = Field(min_length=1, max_length=20)
    pedagogical_methods: list[PedagogicalMethodWire] = Field(min_length=1, max_length=8)
    activities: list[PlannedActivityWire] = Field(min_length=1, max_length=20)
    resources: list[PlanResourceWire] = Field(default_factory=list, max_length=25)
    safety_instructions: list[TrimmedStr3To400] = Field(default_factory=list, max_length=15)
    assessment_approach: PlanAssessmentApproachWire
    source_references: list[PlanSourceCitation] = Field(default_factory=list, max_length=40)
    uncertainties_or_gaps: list[TrimmedStr5To400] = Field(default_factory=list, max_length=10)


class PlanTemplateContextInput(BaseModel):
    """Server-authorized session template header passed by Node (read-only prompt context)."""

    model_config = ConfigDict(extra="forbid")

    code: TrimmedStr1To40
    title: TrimmedStr3To200
    description: TrimmedStr1To1500 | None = None
    planned_minutes: StrictInt = Field(ge=1, le=600)
    delivery_type: DeliveryType


class PlanBaselineObjectiveInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    baseline_ref: TrimmedStr1To200
    scope: Literal["sequence", "module"]
    official_text: TrimmedStr1


class PlanBaselineCodeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    baseline_ref: TrimmedStr1To200
    code: TrimmedStr1To60
    description: TrimmedStr1


class PlanStructuredBaselineInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    module_code: TrimmedStr1To60
    module_title: TrimmedStr1To200
    module_baseline_ref: TrimmedStr1To200
    sequence_code: TrimmedStr1To60
    sequence_title: TrimmedStr1To200
    sequence_baseline_ref: TrimmedStr1To200
    seance_baseline_ref: TrimmedStr1To200 | None = None
    seance_title: TrimmedStr1To200 | None = None
    seance_planned_minutes: StrictInt | None = Field(default=None, ge=0)
    official_objectives: list[PlanBaselineObjectiveInput] = Field(default_factory=list)
    official_competencies: list[PlanBaselineCodeInput] = Field(default_factory=list)
    official_evaluation_criteria: list[PlanBaselineCodeInput] = Field(default_factory=list)


class PlanRetrievedChunkInput(BaseModel):
    """Frozen Checkpoint #1 retrieved chunk passed to Python as untrusted evidence data."""

    model_config = ConfigDict(extra="forbid")

    chunk_id: TrimmedStr1
    origin: Literal["official", "instructor_defined"]
    document_category: Literal["pdm", "guide_pedagogique", "guide_evaluation"] | None = None
    document_version_id: TrimmedStr1 | None = None
    amendment_id: TrimmedStr1 | None = None
    location: TrimmedStr1To300 | None = None
    content: TrimmedStr1


class PlanRetrievalBucketStatusesInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pdm: RetrievalBucketStatus
    guide_pedagogique: RetrievalBucketStatus
    guide_evaluation: RetrievalBucketStatus
    instructor_enrichment: RetrievalBucketStatus


class PlanGenerationInputsWire(BaseModel):
    """Untrusted Formateur per-run planning context (never official curriculum evidence)."""

    model_config = ConfigDict(extra="forbid")

    target_learner_level: TrimmedStr2To200 | None = None
    local_constraints: TrimmedStr2To1000 | None = None
    planning_notes: TrimmedStr2To1500 | None = None
    include_enrichment: StrictBool = True


class PlanRepairContextInput(BaseModel):
    """Bounded Stage 2 repair payload supplied by Node after claiming `schema_repair_claimed`."""

    model_config = ConfigDict(extra="forbid")

    raw_output: str = Field(min_length=1)
    validation_error: str = Field(min_length=1)


class PlanWorkflowRequest(BaseModel):
    """Strict input contract for `POST /workflows/plan` (ADR-05 §2.3 & §4)."""

    model_config = ConfigDict(extra="forbid")

    run_id: TrimmedStr1
    retry_epoch: StrictInt = Field(ge=1)
    attempt_number: StrictInt = Field(ge=1)
    workflow: Literal["pedagogical_plan_generation"] = "pedagogical_plan_generation"
    mode: Literal["generate", "repair"] = "generate"
    subject_id: TrimmedStr1
    curriculum_version_id: TrimmedStr1
    session_template_id: TrimmedStr1
    requested_by: TrimmedStr1
    template_context: PlanTemplateContextInput
    planning_baseline: PlanStructuredBaselineInput
    retrieved_chunks: list[PlanRetrievedChunkInput] = Field(default_factory=list)
    retrieval_bucket_statuses: PlanRetrievalBucketStatusesInput
    plan_inputs: PlanGenerationInputsWire = Field(default_factory=PlanGenerationInputsWire)
    repair_context: PlanRepairContextInput | None = None
    mock_scenario: PlanMockScenario | None = None

    @model_validator(mode="after")
    def validate_mode_repair_context(self) -> "PlanWorkflowRequest":
        if self.mode == "repair" and self.repair_context is None:
            raise ValueError("repair_context est obligatoire lorsque mode = 'repair'.")
        if self.mode == "generate" and self.repair_context is not None:
            raise ValueError("repair_context doit être null lorsque mode = 'generate'.")
        return self


class ResultPayloadV11(BaseModel):
    """NDJSON v1.1 result payload (exact parity with ndjsonResultPayloadV11Schema)."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["success", "needs_review", "failed"]
    data: dict[str, Any] = Field(default_factory=dict)
    sources: list[SourceReference] = Field(default_factory=list)
    grounded_citations: list[PlanSourceCitation] = Field(default_factory=list)
    warnings: list[RunWarning] = Field(default_factory=list)
    metadata: AgentMetadata
    error_code: str | None = None
    error_message: str | None = None


class NdjsonFrameBaseV11(BaseModel):
    model_config = ConfigDict(extra="forbid")

    frame_schema_version: Literal["1.1"] = "1.1"
    run_id: str = Field(min_length=1)
    retry_epoch: StrictInt = Field(ge=1)
    attempt_number: StrictInt = Field(ge=1)
    seq: StrictInt = Field(ge=0)
    dedupe_key: str = Field(min_length=1)
    emitted_at: str = Field(
        default_factory=lambda: datetime.now(UTC).isoformat().replace("+00:00", "Z")
    )


class CheckpointFrameV11(NdjsonFrameBaseV11):
    frame_type: Literal["checkpoint"] = "checkpoint"
    payload: CheckpointPayload


class EventFrameV11(NdjsonFrameBaseV11):
    frame_type: Literal["event"] = "event"
    payload: EventPayload


class ResultFrameV11(NdjsonFrameBaseV11):
    frame_type: Literal["result"] = "result"
    payload: ResultPayloadV11
