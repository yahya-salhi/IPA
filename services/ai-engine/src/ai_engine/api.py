from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .config import EngineSettings
from .errors import PageCountExceededError, UnsupportedSourceError
from .models import ParsedDocument
from .parsers import parse_document
from .providers import (
    EmbeddingResult,
    ModelCapability,
    Provider,
    ProviderAuthenticationError,
    ProviderError,
    ProviderRateLimitError,
    ProviderRegistry,
    ProviderTimeoutError,
    ProviderUnavailableError,
    UnsupportedCapabilityError,
    build_provider_registry,
)
from .workflows import (
    PlanWorkflowRequest,
    WorkflowExecuteRequest,
    stream_pedagogical_plan,
    stream_source_grounding_check,
)


class EmbedRequest(BaseModel):
    """Credential-free embedding request contract for Node API/worker (Ticket 07)."""

    model_config = ConfigDict(extra="forbid")

    texts: list[str] = Field(min_length=1, max_length=128)

    @field_validator("texts")
    @classmethod
    def validate_non_empty_texts(cls, values: list[str]) -> list[str]:
        cleaned: list[str] = []
        for item in values:
            stripped = item.strip()
            if not stripped:
                raise ValueError("Each text to embed must be non-empty.")
            cleaned.append(stripped)
        return cleaned


async def parse_endpoint(
    request: Request,
    filename: str = Query(min_length=1),
    max_pages: int | None = Query(default=None, ge=1),
) -> ParsedDocument:
    """Deterministic document parsing — permanently exempt from AI kill switches (D-16)."""
    payload = await request.body()
    safe_name = Path(filename).name
    with TemporaryDirectory() as directory:
        path = Path(directory) / safe_name
        path.write_bytes(payload)
        try:
            return await parse_document(path, max_pages=max_pages)
        except PageCountExceededError as error:
            raise HTTPException(
                status_code=413,
                detail={
                    "code": "PAGE_COUNT_EXCEEDED",
                    "page_count": error.page_count,
                    "max_pages": error.max_pages,
                },
            ) from error
        except UnsupportedSourceError as error:
            raise HTTPException(status_code=415, detail=str(error)) from error


def create_app(
    *,
    settings: EngineSettings | None = None,
    provider: Provider | None = None,
    registry: ProviderRegistry | None = None,
) -> FastAPI:
    try:
        resolved_settings = settings if settings is not None else EngineSettings()
    except ValueError as exc:
        raise RuntimeError(f"Invalid AI engine configuration: {exc}") from exc

    resolved_registry: ProviderRegistry | None
    if registry is not None:
        resolved_registry = registry
    elif provider is not None:
        resolved_registry = ProviderRegistry.from_single_provider(provider)
    else:
        resolved_registry = build_provider_registry(resolved_settings)

    api = FastAPI(title="IPA AI Engine", version="0.0.0")
    api.state.settings = resolved_settings
    api.state.registry = resolved_registry
    api.state.provider = resolved_registry.primary if resolved_registry is not None else None

    api.post("/parse")(parse_endpoint)

    @api.get("/health")
    async def health() -> dict[str, Any]:
        """Reports liveness, engine kill-switch state, provider health, and capability bindings (zero secrets)."""
        current_settings: EngineSettings = api.state.settings
        current_registry: ProviderRegistry | None = api.state.registry
        if not current_settings.ai_engine_enabled or current_registry is None:
            return {
                "status": "ok",
                "ai_engine_enabled": False,
                "provider_health": {
                    "status": "disabled",
                    "provider": None,
                    "model": None,
                    "is_mock": False,
                    "runtime_version": None,
                    "detail": "Moteur IA désactivé par la configuration serveur.",
                },
                "capabilities": {},
            }

        bound = current_registry.bound_providers()
        health_by_provider_id: dict[int, Any] = {}
        unhealthy_notes: list[str] = []
        for bound_provider, bound_caps in bound:
            p_res = await bound_provider.health_check()
            health_by_provider_id[id(bound_provider)] = p_res
            if not p_res.healthy:
                caps_label = ", ".join(c.value for c in bound_caps) or "primary"
                unhealthy_notes.append(
                    f"{p_res.provider} ({caps_label}) : {p_res.detail or 'indisponible'}"
                )

        primary_health = health_by_provider_id[id(current_registry.primary)]
        all_healthy = primary_health.healthy and not unhealthy_notes
        capabilities_summary = current_registry.describe_capabilities()
        for cap_key, cap_entry in capabilities_summary.items():
            bound_for_cap = current_registry.get(ModelCapability(cap_key))
            if bound_for_cap is not None and id(bound_for_cap) in health_by_provider_id:
                cap_health = health_by_provider_id[id(bound_for_cap)]
                cap_entry["healthy"] = cap_health.healthy
                cap_entry["health_detail"] = cap_health.detail

        detail_text = (
            primary_health.detail
            if all_healthy or not primary_health.healthy
            else f"Fournisseur secondaire indisponible — {'; '.join(unhealthy_notes)}"
        )
        return {
            "status": "ok",
            "ai_engine_enabled": True,
            "provider_health": {
                "status": "healthy" if all_healthy else "unhealthy",
                "provider": primary_health.provider,
                "model": primary_health.model,
                "is_mock": primary_health.is_mock,
                "runtime_version": primary_health.runtime_version,
                "detail": detail_text,
            },
            "capabilities": capabilities_summary,
        }

    @api.post("/workflows/execute")
    async def execute_workflow(body: WorkflowExecuteRequest) -> StreamingResponse:
        """Executes a bounded workflow through the capability registry and streams NDJSON."""
        current_settings: EngineSettings = api.state.settings
        current_registry: ProviderRegistry | None = api.state.registry
        if not current_settings.ai_engine_enabled or current_registry is None:
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "AI_DISABLED",
                    "message": "Le moteur IA est désactivé par la configuration serveur.",
                },
            )

        try:
            structured_provider = current_registry.require(ModelCapability.STRUCTURED_GENERATION)
        except UnsupportedCapabilityError as exc:
            raise HTTPException(
                status_code=400,
                detail={"code": exc.code, "message": exc.public_message},
            ) from exc

        if body.mock_scenario is not None and (
            current_settings.ai_environment == "production" or not structured_provider.is_mock
        ):
            raise HTTPException(
                status_code=400,
                detail={
                    "code": "MOCK_SCENARIO_FORBIDDEN",
                    "message": "Le paramètre mock_scenario est interdit hors fournisseur simulé non-production.",
                },
            )

        if not structured_provider.is_mock:
            p_health = await structured_provider.health_check()
            if not p_health.healthy:
                raise HTTPException(
                    status_code=503,
                    detail={
                        "code": "AI_PROVIDER_UNAVAILABLE",
                        "message": p_health.detail
                        or "Le fournisseur d'inférence est indisponible.",
                    },
                )

        return StreamingResponse(
            stream_source_grounding_check(body, structured_provider),
            media_type="application/x-ndjson",
        )

    @api.post("/workflows/plan")
    async def execute_plan_workflow(body: PlanWorkflowRequest) -> StreamingResponse:
        """Executes single-pass pedagogical plan generation/repair and streams NDJSON v1.1.

        Per approved Decision Q1 (Option B1), performs no per-request provider.health_check()
        or replacement pre-stream network probe; mid-stream provider failures emit NDJSON
        failure frames after HTTP 200 streaming has started.
        """
        current_settings: EngineSettings = api.state.settings
        current_registry: ProviderRegistry | None = api.state.registry
        if not current_settings.ai_engine_enabled or current_registry is None:
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "AI_DISABLED",
                    "message": "Le moteur IA est désactivé par la configuration serveur.",
                },
            )

        try:
            structured_provider = current_registry.require(ModelCapability.STRUCTURED_GENERATION)
        except UnsupportedCapabilityError as exc:
            raise HTTPException(
                status_code=400,
                detail={"code": exc.code, "message": exc.public_message},
            ) from exc

        if body.mock_scenario is not None and (
            current_settings.ai_environment == "production" or not structured_provider.is_mock
        ):
            raise HTTPException(
                status_code=400,
                detail={
                    "code": "MOCK_SCENARIO_FORBIDDEN",
                    "message": "Le paramètre mock_scenario est interdit hors fournisseur simulé non-production.",
                },
            )

        return StreamingResponse(
            stream_pedagogical_plan(body, structured_provider),
            media_type="application/x-ndjson",
        )

    @api.post("/embeddings", response_model=EmbeddingResult)
    async def create_embeddings(body: EmbedRequest) -> EmbeddingResult:
        """Computes embeddings via the capability-bound embedding Provider with 5-tuple identity."""
        current_settings: EngineSettings = api.state.settings
        current_registry: ProviderRegistry | None = api.state.registry
        if not current_settings.ai_engine_enabled or current_registry is None:
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "AI_DISABLED",
                    "message": "Le moteur IA est désactivé par la configuration serveur.",
                },
            )
        try:
            embed_provider = current_registry.require(ModelCapability.EMBEDDINGS)
            return await embed_provider.embed_with_metadata(body.texts)
        except UnsupportedCapabilityError as exc:
            raise HTTPException(
                status_code=400,
                detail={"code": exc.code, "message": exc.public_message},
            ) from exc
        except ProviderAuthenticationError as exc:
            raise HTTPException(
                status_code=502,
                detail={"code": exc.code, "message": exc.public_message},
            ) from exc
        except ProviderTimeoutError as exc:
            raise HTTPException(
                status_code=504,
                detail={"code": exc.code, "message": exc.public_message},
            ) from exc
        except ProviderRateLimitError as exc:
            detail: dict[str, Any] = {
                "code": exc.code,
                "message": exc.public_message,
            }
            headers: dict[str, str] | None = None
            if exc.retry_after_seconds is not None:
                detail["retry_after_seconds"] = exc.retry_after_seconds
                headers = {"Retry-After": str(exc.retry_after_seconds)}
            raise HTTPException(
                status_code=429,
                detail=detail,
                headers=headers,
            ) from exc
        except ProviderUnavailableError as exc:
            raise HTTPException(
                status_code=503,
                detail={"code": exc.code, "message": exc.public_message},
            ) from exc
        except ProviderError as exc:
            raise HTTPException(
                status_code=502,
                detail={"code": exc.code, "message": exc.public_message},
            ) from exc

    return api
