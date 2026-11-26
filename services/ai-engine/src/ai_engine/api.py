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
    Provider,
    ProviderError,
    ProviderTimeoutError,
    ProviderUnavailableError,
    build_provider,
)
from .workflows import WorkflowExecuteRequest, stream_source_grounding_check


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
) -> FastAPI:
    try:
        resolved_settings = settings if settings is not None else EngineSettings()
    except ValueError as exc:
        raise RuntimeError(f"Invalid AI engine configuration: {exc}") from exc

    resolved_provider: Provider | None = (
        provider if provider is not None else build_provider(resolved_settings)
    )

    api = FastAPI(title="IPA AI Engine", version="0.0.0")
    api.state.settings = resolved_settings
    api.state.provider = resolved_provider

    api.post("/parse")(parse_endpoint)

    @api.get("/health")
    async def health() -> dict[str, Any]:
        """Reports liveness, engine kill-switch state, and provider health separately (D-17)."""
        current_settings: EngineSettings = api.state.settings
        current_provider: Provider | None = api.state.provider
        if not current_settings.ai_engine_enabled:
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
            }

        assert current_provider is not None
        p_health = await current_provider.health_check()
        return {
            "status": "ok",
            "ai_engine_enabled": True,
            "provider_health": {
                "status": "healthy" if p_health.healthy else "unhealthy",
                "provider": p_health.provider,
                "model": p_health.model,
                "is_mock": p_health.is_mock,
                "runtime_version": p_health.runtime_version,
                "detail": p_health.detail,
            },
        }

    @api.post("/workflows/execute")
    async def execute_workflow(body: WorkflowExecuteRequest) -> StreamingResponse:
        """Executes a bounded workflow and streams typed NDJSON checkpoints/events/result."""
        current_settings: EngineSettings = api.state.settings
        current_provider: Provider | None = api.state.provider
        if not current_settings.ai_engine_enabled or current_provider is None:
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "AI_DISABLED",
                    "message": "Le moteur IA est désactivé par la configuration serveur.",
                },
            )

        if body.mock_scenario is not None and (
            current_settings.ai_environment == "production" or not current_provider.is_mock
        ):
            raise HTTPException(
                status_code=400,
                detail={
                    "code": "MOCK_SCENARIO_FORBIDDEN",
                    "message": "Le paramètre mock_scenario est interdit hors fournisseur simulé non-production.",
                },
            )

        if not current_provider.is_mock:
            p_health = await current_provider.health_check()
            if not p_health.healthy:
                raise HTTPException(
                    status_code=503,
                    detail={
                        "code": "AI_PROVIDER_UNAVAILABLE",
                        "message": p_health.detail
                        or "Le fournisseur d'inférence local est indisponible.",
                    },
                )

        return StreamingResponse(
            stream_source_grounding_check(body, current_provider),
            media_type="application/x-ndjson",
        )

    @api.post("/embeddings", response_model=EmbeddingResult)
    async def create_embeddings(body: EmbedRequest) -> EmbeddingResult:
        """Computes embeddings via the configured Provider with authoritative 5-tuple identity."""
        current_settings: EngineSettings = api.state.settings
        current_provider: Provider | None = api.state.provider
        if not current_settings.ai_engine_enabled or current_provider is None:
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "AI_DISABLED",
                    "message": "Le moteur IA est désactivé par la configuration serveur.",
                },
            )
        try:
            return await current_provider.embed_with_metadata(body.texts)
        except ProviderTimeoutError as exc:
            raise HTTPException(
                status_code=504,
                detail={"code": exc.code, "message": exc.public_message},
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
