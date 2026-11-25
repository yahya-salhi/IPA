from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class AuthorizedSourceContext(BaseModel):
    """Server-authorized source version metadata supplied by Express/Worker."""

    model_config = ConfigDict(extra="forbid")

    document_id: str = Field(min_length=1)
    document_version_id: str = Field(min_length=1)
    category: str = Field(min_length=1)
    original_filename: str = Field(min_length=1)
    mime_type: str = Field(min_length=1)
    version_number: int = Field(ge=1)
    page_count: int | None = Field(default=None, ge=1)
    known_locations: list[str] = Field(default_factory=list)


class ResumeCheckpointInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    checkpoint_key: str = Field(min_length=1)
    checkpoint_order: int = Field(ge=1)
    state: dict[str, Any] = Field(default_factory=dict)


class WorkflowExecuteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    run_id: str = Field(min_length=1)
    retry_epoch: int = Field(ge=1)
    attempt_number: int = Field(ge=1)
    workflow: Literal["source_grounding_check"]
    subject_id: str = Field(min_length=1)
    curriculum_version_id: str | None = None
    requested_by: str = Field(min_length=1)
    authorized_sources: list[AuthorizedSourceContext] = Field(min_length=1)
    diagnostic_note: str | None = None
    mock_scenario: str | None = None
    foreign_document_version_id: str | None = None
    resume_checkpoint: ResumeCheckpointInput | None = None


class SourceReference(BaseModel):
    model_config = ConfigDict(extra="forbid")

    document_version_id: str = Field(min_length=1)
    chunk_id: str | None = None
    page_number: int | None = None
    section: str | None = None
    claim: str = Field(min_length=1)


class RunWarning(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=1)
    message: str = Field(min_length=1)
    requires_instructor_review: bool = False


class AgentMetadata(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workflow: str = Field(min_length=1)
    provider: str = Field(min_length=1)
    model: str = Field(min_length=1)
    runtime_version: str | None = None
    is_mock: bool
    prompt_version: str = Field(min_length=1)
    schema_version: str = Field(min_length=1)


class SourceGroundingCheckOutput(BaseModel):
    """Strict versioned output contract for the Ticket 06 diagnostic workflow."""

    model_config = ConfigDict(extra="forbid")

    schema_version: Literal["1.0"]
    summary: str = Field(min_length=5)
    checked_source_count: int = Field(ge=0)
    findings: list[str] = Field(min_length=1)
    source_references: list[SourceReference] = Field(min_length=1)


class CheckpointPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    checkpoint_key: str = Field(min_length=1)
    checkpoint_order: int = Field(ge=1)
    state: dict[str, Any] = Field(default_factory=dict)


class EventPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    event: str = Field(min_length=1)
    details: dict[str, Any] = Field(default_factory=dict)


class ResultPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["success", "needs_review", "failed"]
    data: dict[str, Any] = Field(default_factory=dict)
    sources: list[SourceReference] = Field(default_factory=list)
    warnings: list[RunWarning] = Field(default_factory=list)
    metadata: AgentMetadata
    error_code: str | None = None
    error_message: str | None = None


class NdjsonFrameBase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    frame_schema_version: Literal["1.0"] = "1.0"
    run_id: str = Field(min_length=1)
    retry_epoch: int = Field(ge=1)
    attempt_number: int = Field(ge=1)
    seq: int = Field(ge=0)
    dedupe_key: str = Field(min_length=1)
    emitted_at: str = Field(
        default_factory=lambda: datetime.now(UTC).isoformat().replace("+00:00", "Z")
    )


class CheckpointFrame(NdjsonFrameBase):
    frame_type: Literal["checkpoint"] = "checkpoint"
    payload: CheckpointPayload


class EventFrame(NdjsonFrameBase):
    frame_type: Literal["event"] = "event"
    payload: EventPayload


class ResultFrame(NdjsonFrameBase):
    frame_type: Literal["result"] = "result"
    payload: ResultPayload
