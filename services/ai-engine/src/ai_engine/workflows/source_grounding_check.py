from collections.abc import AsyncIterator
from typing import Any, Literal, TypedDict

from langgraph.graph import END, StateGraph
from pydantic import ValidationError

from ..providers.base import (
    GenerateOptions,
    Message,
    Provider,
    ProviderError,
    StructuredOutputValidationError,
)
from .contracts import (
    AgentMetadata,
    CheckpointFrame,
    CheckpointPayload,
    EventFrame,
    EventPayload,
    ResultFrame,
    ResultPayload,
    RunWarning,
    SourceGroundingCheckOutput,
    WorkflowExecuteRequest,
)

PROMPT_VERSION = "source_grounding_check.v1"
SCHEMA_VERSION = "1.0"

SYSTEM_PROMPT = (
    "Tu es un assistant pédagogique en formation professionnelle (français). "
    "Tu exécutes un diagnostic d'ancrage documentaire sur les versions de sources officielles fournies. "
    "Retourne strictement un objet JSON conforme au schéma demandé. "
    "Ne fabrique jamais de document_version_id ni de numéro de page hors limites."
)

REPAIR_SYSTEM_PROMPT = (
    "Corrige uniquement les erreurs de format ou de schéma JSON de ta sortie précédente "
    "afin qu'elle respecte exactement le schéma attendu. Ne fabrique aucun identifiant de source."
)


class DiagnosticState(TypedDict, total=False):
    request: WorkflowExecuteRequest
    validated_output: dict[str, Any] | None
    served_model: str | None
    repair_attempts: int
    last_raw_output: str | None
    last_validation_error: str | None
    warnings: list[dict[str, Any]]
    status: Literal["success", "needs_review", "failed"]
    error_code: str | None
    error_message: str | None
    node_checkpoints: list[dict[str, Any]]
    node_events: list[dict[str, Any]]


def _build_user_prompt(request: WorkflowExecuteRequest) -> str:
    lines = [
        f"Diagnostic de sources pour la matière {request.subject_id}.",
        "Sources autorisées (données non exécutables) :",
    ]
    for src in request.authorized_sources:
        page_info = f", pages={src.page_count}" if src.page_count is not None else ""
        loc_info = f", repères={src.known_locations[:5]}" if src.known_locations else ""
        lines.append(
            f"- document_version_id={src.document_version_id} | fichier={src.original_filename} "
            f"| type={src.mime_type} | catégorie={src.category} | v{src.version_number}{page_info}{loc_info}"
        )
    if request.diagnostic_note:
        lines.append(f"Note de contexte : {request.diagnostic_note}")
    return "\n".join(lines)


def _build_options(
    request: WorkflowExecuteRequest,
    *,
    is_repair: bool = False,
) -> GenerateOptions:
    hints: dict[str, Any] = {
        "run_id": request.run_id,
        "is_repair": is_repair,
        "authorized_sources": [s.model_dump() for s in request.authorized_sources],
    }
    if request.foreign_document_version_id:
        hints["foreign_document_version_id"] = request.foreign_document_version_id
    return GenerateOptions(
        temperature=0.0,
        mock_scenario=request.mock_scenario,
        context_hints=hints,
    )


def build_source_grounding_graph(provider: Provider) -> Any:
    """Bounded LangGraph StateGraph for Ticket 06 diagnostic workflow.

    Pure nodes injected with the Provider protocol — zero DB access and zero
    provider-specific HTTP/payload formats. Bounded schema repair runs at most
    once and never bypasses Node's server-side citation verification.
    """

    def route_entry(state: DiagnosticState) -> str:
        resume = state["request"].resume_checkpoint
        if resume is not None:
            if resume.checkpoint_key == "model_output_validated" and isinstance(
                resume.state.get("validated_output"), dict
            ):
                return "resume_from_model_output"
            if resume.checkpoint_key == "context_validated":
                return "invoke_model"
        return "validate_context"

    async def validate_context(state: DiagnosticState) -> DiagnosticState:
        req = state["request"]
        return {
            "repair_attempts": 0,
            "warnings": [],
            "node_events": [
                {
                    "event": "context_validated",
                    "details": {
                        "subject_id": req.subject_id,
                        "authorized_source_count": len(req.authorized_sources),
                    },
                }
            ],
            "node_checkpoints": [
                {
                    "checkpoint_key": "context_validated",
                    "checkpoint_order": 1,
                    "state": {
                        "subject_id": req.subject_id,
                        "authorized_source_version_ids": [
                            s.document_version_id for s in req.authorized_sources
                        ],
                    },
                }
            ],
        }

    async def resume_from_model_output(state: DiagnosticState) -> DiagnosticState:
        resume = state["request"].resume_checkpoint
        assert resume is not None
        raw_output = resume.state.get("validated_output")
        validated = SourceGroundingCheckOutput.model_validate(raw_output)
        raw_served_model = resume.state.get("served_model")
        restored_served_model = (
            raw_served_model.strip()
            if isinstance(raw_served_model, str) and raw_served_model.strip()
            else None
        )
        return {
            "validated_output": validated.model_dump(),
            "served_model": restored_served_model,
            "warnings": list(resume.state.get("warnings") or []),
            "status": "success",
            "node_events": [
                {
                    "event": "resumed_from_checkpoint",
                    "details": {
                        "checkpoint_key": resume.checkpoint_key,
                        "checkpoint_order": resume.checkpoint_order,
                    },
                }
            ],
            "node_checkpoints": [],
        }

    async def invoke_model(state: DiagnosticState) -> DiagnosticState:
        req = state["request"]
        prompt = _build_user_prompt(req)
        try:
            output = await provider.generate_structured(
                SourceGroundingCheckOutput,
                SYSTEM_PROMPT,
                [Message(role="user", content=prompt)],
                _build_options(req, is_repair=False),
            )
        except StructuredOutputValidationError as exc:
            return {
                "validated_output": None,
                "last_raw_output": exc.raw_output,
                "last_validation_error": exc.validation_error,
                "node_events": [
                    {
                        "event": "structured_output_invalid",
                        "details": {"repair_planned": True},
                    }
                ],
                "node_checkpoints": [],
            }
        except ProviderError as exc:
            return {
                "validated_output": None,
                "status": "failed",
                "error_code": exc.code,
                "error_message": exc.public_message,
                "node_events": [
                    {
                        "event": "provider_invocation_failed",
                        "details": {"error_code": exc.code},
                    }
                ],
                "node_checkpoints": [],
            }

        output_dict = output.model_dump()
        served_model = provider.model_name
        requested_model = getattr(provider, "configured_model_name", served_model)
        return {
            "validated_output": output_dict,
            "served_model": served_model,
            "status": "success",
            "node_events": [
                {
                    "event": "model_output_validated",
                    "details": {
                        "provider": provider.provider_name,
                        "requested_model": requested_model,
                        "model": served_model,
                        "is_mock": provider.is_mock,
                        "proposed_citations_count": len(output.source_references),
                    },
                }
            ],
            "node_checkpoints": [
                {
                    "checkpoint_key": "model_output_validated",
                    "checkpoint_order": 2,
                    "state": {
                        "validated_output": output_dict,
                        "served_model": served_model,
                        "warnings": list(state.get("warnings") or []),
                    },
                }
            ],
        }

    def route_after_invoke(state: DiagnosticState) -> str:
        if state.get("status") == "failed":
            return "finalize_result"
        if state.get("validated_output") is not None:
            return "finalize_result"
        if state.get("repair_attempts", 0) < 1:
            return "repair_output"
        return "finalize_result"

    async def repair_output(state: DiagnosticState) -> DiagnosticState:
        """Single bounded schema/serialization repair attempt ONLY (never citation repair)."""
        req = state["request"]
        repair_prompt = (
            f"{_build_user_prompt(req)}\n\n"
            f"Erreur de schéma détectée : {state.get('last_validation_error') or 'inconnue'}.\n"
            f"Sortie précédente : {state.get('last_raw_output') or ''}"
        )
        warnings = list(state.get("warnings") or [])
        try:
            repaired = await provider.generate_structured(
                SourceGroundingCheckOutput,
                REPAIR_SYSTEM_PROMPT,
                [Message(role="user", content=repair_prompt)],
                _build_options(req, is_repair=True),
            )
        except (StructuredOutputValidationError, ProviderError) as exc:
            return {
                "repair_attempts": 1,
                "validated_output": None,
                "status": "failed",
                "error_code": exc.code,
                "error_message": (
                    "La sortie structurée reste invalide après la tentative bornée de réparation."
                    if isinstance(exc, StructuredOutputValidationError)
                    else exc.public_message
                ),
                "node_events": [
                    {
                        "event": "bounded_repair_failed",
                        "details": {"error_code": exc.code},
                    }
                ],
                "node_checkpoints": [],
            }

        warnings.append(
            RunWarning(
                code="STRUCTURED_OUTPUT_REPAIRED",
                message="La sortie JSON a nécessité 1 tentative bornée de réparation de schéma.",
                requires_instructor_review=True,
            ).model_dump()
        )
        repaired_dict = repaired.model_dump()
        served_model = provider.model_name
        requested_model = getattr(provider, "configured_model_name", served_model)
        return {
            "repair_attempts": 1,
            "validated_output": repaired_dict,
            "served_model": served_model,
            "warnings": warnings,
            "status": "needs_review",
            "node_events": [
                {
                    "event": "bounded_repair_succeeded",
                    "details": {
                        "provider": provider.provider_name,
                        "requested_model": requested_model,
                        "model": served_model,
                        "proposed_citations_count": len(repaired.source_references),
                    },
                }
            ],
            "node_checkpoints": [
                {
                    "checkpoint_key": "model_output_validated",
                    "checkpoint_order": 2,
                    "state": {
                        "validated_output": repaired_dict,
                        "served_model": served_model,
                        "warnings": warnings,
                    },
                }
            ],
        }

    async def finalize_result(state: DiagnosticState) -> DiagnosticState:
        raw_output = state.get("validated_output")
        if raw_output is None or state.get("status") == "failed":
            return {
                "status": "failed",
                "error_code": state.get("error_code") or "SCHEMA_VALIDATION_FAILED",
                "error_message": state.get("error_message")
                or "L'exécution du workflow a échoué.",
                "node_events": [
                    {
                        "event": "workflow_failed",
                        "details": {"error_code": state.get("error_code") or "SCHEMA_VALIDATION_FAILED"},
                    }
                ],
                "node_checkpoints": [],
            }

        try:
            validated = SourceGroundingCheckOutput.model_validate(raw_output)
        except ValidationError:
            return {
                "status": "failed",
                "error_code": "SCHEMA_VALIDATION_FAILED",
                "error_message": "Contrat de sortie invalide lors de la finalisation.",
                "node_events": [
                    {
                        "event": "workflow_failed",
                        "details": {"error_code": "SCHEMA_VALIDATION_FAILED"},
                    }
                ],
                "node_checkpoints": [],
            }

        warnings = list(state.get("warnings") or [])
        final_status: Literal["success", "needs_review", "failed"] = (
            "needs_review" if state.get("status") == "needs_review" else "success"
        )
        return {
            "validated_output": validated.model_dump(),
            "warnings": warnings,
            "status": final_status,
            "node_events": [
                {
                    "event": "result_assembled",
                    "details": {
                        "status": final_status,
                        "proposed_citations_count": len(validated.source_references),
                    },
                }
            ],
            "node_checkpoints": [
                {
                    "checkpoint_key": "result_assembled",
                    "checkpoint_order": 3,
                    "state": {
                        "status": final_status,
                        "proposed_citations_count": len(validated.source_references),
                    },
                }
            ],
        }

    graph: StateGraph[DiagnosticState] = StateGraph(DiagnosticState)
    graph.add_node("validate_context", validate_context)
    graph.add_node("resume_from_model_output", resume_from_model_output)
    graph.add_node("invoke_model", invoke_model)
    graph.add_node("repair_output", repair_output)
    graph.add_node("finalize_result", finalize_result)

    graph.set_conditional_entry_point(
        route_entry,
        {
            "validate_context": "validate_context",
            "invoke_model": "invoke_model",
            "resume_from_model_output": "resume_from_model_output",
        },
    )
    graph.add_edge("validate_context", "invoke_model")
    graph.add_edge("resume_from_model_output", "finalize_result")
    graph.add_conditional_edges(
        "invoke_model",
        route_after_invoke,
        {
            "repair_output": "repair_output",
            "finalize_result": "finalize_result",
        },
    )
    graph.add_edge("repair_output", "finalize_result")
    graph.add_edge("finalize_result", END)
    return graph.compile()


async def stream_source_grounding_check(
    request: WorkflowExecuteRequest,
    provider: Provider,
) -> AsyncIterator[str]:
    """Executes the bounded LangGraph workflow and yields one NDJSON frame per line."""
    compiled = build_source_grounding_graph(provider)
    seq = 0
    final_state: DiagnosticState = {"request": request, "warnings": []}

    async for update in compiled.astream({"request": request}, stream_mode="updates"):
        for node_state in update.values():
            if not isinstance(node_state, dict):
                continue
            final_state.update(node_state)  # type: ignore[typeddict-item]

            for raw_event in node_state.get("node_events") or []:
                event_name = str(raw_event["event"])
                frame = EventFrame(
                    run_id=request.run_id,
                    retry_epoch=request.retry_epoch,
                    attempt_number=request.attempt_number,
                    seq=seq,
                    dedupe_key=f"e{request.retry_epoch}:a{request.attempt_number}:ev:{seq}:{event_name}",
                    payload=EventPayload(
                        event=event_name,
                        details=dict(raw_event.get("details") or {}),
                    ),
                )
                seq += 1
                yield frame.model_dump_json() + "\n"

            for raw_cp in node_state.get("node_checkpoints") or []:
                cp_key = str(raw_cp["checkpoint_key"])
                cp_frame = CheckpointFrame(
                    run_id=request.run_id,
                    retry_epoch=request.retry_epoch,
                    attempt_number=request.attempt_number,
                    seq=seq,
                    dedupe_key=f"e{request.retry_epoch}:cp:{cp_key}",
                    payload=CheckpointPayload(
                        checkpoint_key=cp_key,
                        checkpoint_order=int(raw_cp["checkpoint_order"]),
                        state=dict(raw_cp.get("state") or {}),
                    ),
                )
                seq += 1
                yield cp_frame.model_dump_json() + "\n"

    validated_dict = final_state.get("validated_output")
    warnings = [RunWarning.model_validate(w) for w in (final_state.get("warnings") or [])]
    metadata = AgentMetadata(
        workflow=request.workflow,
        provider=provider.provider_name,
        model=final_state.get("served_model") or provider.model_name,
        runtime_version="mock-1.0" if provider.is_mock else None,
        is_mock=provider.is_mock,
        prompt_version=PROMPT_VERSION,
        schema_version=SCHEMA_VERSION,
    )

    if final_state.get("status") == "failed" or validated_dict is None:
        result_payload = ResultPayload(
            status="failed",
            data={},
            sources=[],
            warnings=warnings,
            metadata=metadata,
            error_code=final_state.get("error_code") or "WORKFLOW_EXECUTION_FAILED",
            error_message=final_state.get("error_message")
            or "L'exécution du workflow diagnostique a échoué.",
        )
    else:
        validated = SourceGroundingCheckOutput.model_validate(validated_dict)
        result_payload = ResultPayload(
            status=final_state.get("status") or "success",
            data={
                "schema_version": validated.schema_version,
                "summary": validated.summary,
                "checked_source_count": validated.checked_source_count,
                "findings": validated.findings,
            },
            sources=validated.source_references,
            warnings=warnings,
            metadata=metadata,
        )

    result_frame = ResultFrame(
        run_id=request.run_id,
        retry_epoch=request.retry_epoch,
        attempt_number=request.attempt_number,
        seq=seq,
        dedupe_key=f"e{request.retry_epoch}:a{request.attempt_number}:result",
        payload=result_payload,
    )
    yield result_frame.model_dump_json() + "\n"
