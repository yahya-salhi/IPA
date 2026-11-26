import json
from pathlib import Path
from typing import Any

import httpx
import pytest
from fixtures import write_minimal_pdf
from pydantic import ValidationError

from ai_engine.api import create_app
from ai_engine.config import EngineSettings
from ai_engine.providers import (
    GenerateOptions,
    Message,
    MockProvider,
    OllamaProvider,
    ProviderUnavailableError,
    StructuredOutputValidationError,
    build_provider,
)
from ai_engine.workflows import (
    AuthorizedSourceContext,
    ResumeCheckpointInput,
    SourceGroundingCheckOutput,
    WorkflowExecuteRequest,
    stream_source_grounding_check,
)

DOC_ID = "11111111-1111-4111-8111-111111111111"
DOC_VERSION_ID = "22222222-2222-4222-8222-222222222222"
SUBJECT_ID = "33333333-3333-4333-8333-333333333333"
RUN_ID = "44444444-4444-4444-8444-444444444444"
USER_ID = "55555555-5555-4555-8555-555555555555"


def _make_request(
    *,
    mock_scenario: str | None = "valid",
    resume_checkpoint: ResumeCheckpointInput | None = None,
) -> WorkflowExecuteRequest:
    return WorkflowExecuteRequest(
        run_id=RUN_ID,
        retry_epoch=1,
        attempt_number=1,
        workflow="source_grounding_check",
        subject_id=SUBJECT_ID,
        requested_by=USER_ID,
        authorized_sources=[
            AuthorizedSourceContext(
                document_id=DOC_ID,
                document_version_id=DOC_VERSION_ID,
                category="pdm",
                original_filename="pdm.pdf",
                mime_type="application/pdf",
                version_number=1,
                page_count=12,
                known_locations=["page 1"],
            )
        ],
        mock_scenario=mock_scenario,
        resume_checkpoint=resume_checkpoint,
    )


# ---------------------------------------------------------------------------
# Decision 5: Explicit provider selection, fail-fast validation & mock guard
# ---------------------------------------------------------------------------


def test_settings_reject_missing_or_unknown_provider_when_enabled() -> None:
    with pytest.raises(ValidationError, match="AI_PROVIDER"):
        EngineSettings(AI_ENGINE_ENABLED=True, AI_ENVIRONMENT="development")

    with pytest.raises(ValidationError, match="AI_PROVIDER"):
        EngineSettings(
            AI_ENGINE_ENABLED=True,
            AI_ENVIRONMENT="development",
            AI_PROVIDER="cloud-openai",
        )


def test_settings_forbid_mock_provider_in_production() -> None:
    with pytest.raises(ValidationError, match="forbidden when AI_ENVIRONMENT=production"):
        EngineSettings(
            AI_ENGINE_ENABLED=True,
            AI_ENVIRONMENT="production",
            AI_PROVIDER="mock",
        )

    # Default AI_ENVIRONMENT is fail-closed 'production'.
    with pytest.raises(ValidationError, match="forbidden when AI_ENVIRONMENT=production"):
        EngineSettings(AI_ENGINE_ENABLED=True, AI_PROVIDER="mock")


def test_settings_allow_mock_in_development_without_ollama_vars() -> None:
    settings = EngineSettings(
        AI_ENGINE_ENABLED=True,
        AI_ENVIRONMENT="development",
        AI_PROVIDER="mock",
    )
    provider = build_provider(settings)
    assert isinstance(provider, MockProvider)
    assert provider.provider_name == "mock"
    assert provider.is_mock is True


@pytest.mark.parametrize(
    ("overrides", "expected_field"),
    [
        ({"OLLAMA_MODEL": "local-gen", "EMBEDDING_MODEL": "local-emb"}, "OLLAMA_BASE_URL"),
        ({"OLLAMA_BASE_URL": "http://localhost:11434", "EMBEDDING_MODEL": "local-emb"}, "OLLAMA_MODEL"),
        ({"OLLAMA_BASE_URL": "http://localhost:11434", "OLLAMA_MODEL": "local-gen"}, "EMBEDDING_MODEL"),
        (
            {
                "OLLAMA_BASE_URL": "ftp://invalid-scheme",
                "OLLAMA_MODEL": "local-gen",
                "EMBEDDING_MODEL": "local-emb",
            },
            "valid http",
        ),
        (
            {
                "OLLAMA_BASE_URL": "not-a-url",
                "OLLAMA_MODEL": "local-gen",
                "EMBEDDING_MODEL": "local-emb",
            },
            "valid http",
        ),
    ],
)
def test_settings_fail_fast_for_ollama_missing_or_invalid_config(
    overrides: dict[str, Any],
    expected_field: str,
) -> None:
    with pytest.raises(ValidationError, match=expected_field):
        EngineSettings(
            AI_ENGINE_ENABLED=True,
            AI_ENVIRONMENT="production",
            AI_PROVIDER="ollama",
            **overrides,
        )


def test_settings_disabled_engine_boots_without_provider_config() -> None:
    settings = EngineSettings(AI_ENGINE_ENABLED=False)
    assert settings.ai_engine_enabled is False
    assert build_provider(settings) is None


# ---------------------------------------------------------------------------
# Provider protocol tests: MockProvider & OllamaProvider (no live server)
# ---------------------------------------------------------------------------


async def test_mock_provider_implements_all_four_operations() -> None:
    provider = MockProvider()
    text = await provider.generate_text("sys", [Message(role="user", content="Bonjour")])
    assert "[MOCK]" in text

    structured = await provider.generate_structured(
        SourceGroundingCheckOutput,
        "sys",
        [Message(role="user", content="check")],
        GenerateOptions(
            mock_scenario="valid",
            context_hints={
                "authorized_sources": [
                    {
                        "document_version_id": DOC_VERSION_ID,
                        "mime_type": "application/pdf",
                    }
                ]
            },
        ),
    )
    assert structured.schema_version == "1.0"
    assert structured.source_references[0].document_version_id == DOC_VERSION_ID

    embeddings = await provider.embed_documents(["maintenance", "reseau"])
    assert len(embeddings) == 2
    assert len(embeddings[0]) == 128
    assert embeddings[0] != embeddings[1]

    health = await provider.health_check()
    assert health.healthy is True
    assert health.is_mock is True
    assert health.provider == "mock"


async def test_ollama_provider_implements_four_operations_via_mock_transport() -> None:
    settings = EngineSettings(
        AI_ENGINE_ENABLED=True,
        AI_ENVIRONMENT="production",
        AI_PROVIDER="ollama",
        OLLAMA_BASE_URL="http://ollama.local:11434",
        OLLAMA_MODEL="benchmarked-gen-model",
        EMBEDDING_MODEL="benchmarked-embed-model",
    )

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(
                200,
                json={
                    "models": [
                        {"name": "benchmarked-gen-model:latest"},
                        {"name": "benchmarked-embed-model:latest"},
                    ]
                },
            )
        if request.url.path == "/api/chat":
            body = json.loads(request.content)
            assert body["model"] == "benchmarked-gen-model"
            assert body["stream"] is False
            if "format" in body:
                structured_body = {
                    "schema_version": "1.0",
                    "summary": "Vérification complète via runtime local.",
                    "checked_source_count": 1,
                    "findings": ["Source inspectée."],
                    "source_references": [
                        {
                            "document_version_id": DOC_VERSION_ID,
                            "chunk_id": None,
                            "page_number": 1,
                            "section": None,
                            "claim": "Observation ancrée page 1.",
                        }
                    ],
                }
                return httpx.Response(200, json={"message": {"content": json.dumps(structured_body)}})
            return httpx.Response(200, json={"message": {"content": "Réponse texte locale"}})
        if request.url.path == "/api/embed":
            body = json.loads(request.content)
            assert body["model"] == "benchmarked-embed-model"
            return httpx.Response(200, json={"embeddings": [[0.1, 0.2], [0.3, 0.4]]})
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = OllamaProvider(settings, client=client)
        assert provider.is_mock is False
        assert provider.provider_name == "ollama"
        assert provider.model_name == "benchmarked-gen-model"

        health = await provider.health_check()
        assert health.healthy is True
        assert health.is_mock is False

        text = await provider.generate_text("sys", [Message(role="user", content="ping")])
        assert text == "Réponse texte locale"

        structured = await provider.generate_structured(
            SourceGroundingCheckOutput,
            "sys",
            [Message(role="user", content="check")],
        )
        assert structured.source_references[0].document_version_id == DOC_VERSION_ID

        vectors = await provider.embed_documents(["a", "b"])
        assert vectors == [[0.1, 0.2], [0.3, 0.4]]


async def test_ollama_provider_never_falls_back_on_outage_or_malformed_json() -> None:
    settings = EngineSettings(
        AI_ENGINE_ENABLED=True,
        AI_ENVIRONMENT="production",
        AI_PROVIDER="ollama",
        OLLAMA_BASE_URL="http://ollama.local:11434",
        OLLAMA_MODEL="benchmarked-gen-model",
        EMBEDDING_MODEL="benchmarked-embed-model",
    )

    def offline_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(offline_handler)) as client:
        provider = OllamaProvider(settings, client=client)
        health = await provider.health_check()
        assert health.healthy is False
        assert health.provider == "ollama"
        assert health.is_mock is False

        with pytest.raises(ProviderUnavailableError):
            await provider.generate_text("sys", [Message(role="user", content="ping")])

    def bad_json_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"message": {"content": '{"broken": true}'}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(bad_json_handler)) as client:
        provider = OllamaProvider(settings, client=client)
        with pytest.raises(StructuredOutputValidationError):
            await provider.generate_structured(
                SourceGroundingCheckOutput,
                "sys",
                [Message(role="user", content="check")],
            )


# ---------------------------------------------------------------------------
# Bounded LangGraph workflow: NDJSON streaming, 1-attempt repair, checkpoint resume
# ---------------------------------------------------------------------------


async def test_workflow_streams_ndjson_checkpoints_and_result() -> None:
    provider = MockProvider()
    frames = [
        json.loads(line)
        async for line in stream_source_grounding_check(_make_request(mock_scenario="valid"), provider)
    ]

    frame_types = [f["frame_type"] for f in frames]
    assert "checkpoint" in frame_types
    assert "event" in frame_types
    assert frame_types[-1] == "result"

    checkpoint_keys = [
        f["payload"]["checkpoint_key"] for f in frames if f["frame_type"] == "checkpoint"
    ]
    assert checkpoint_keys == [
        "context_validated",
        "model_output_validated",
        "result_assembled",
    ]

    result = frames[-1]["payload"]
    assert result["status"] == "success"
    assert result["metadata"]["provider"] == "mock"
    assert result["metadata"]["is_mock"] is True
    assert result["sources"][0]["document_version_id"] == DOC_VERSION_ID


async def test_workflow_bounded_repair_succeeds_in_one_attempt_and_stops_on_persistent_failure() -> None:
    provider = MockProvider()
    repaired_frames = [
        json.loads(line)
        async for line in stream_source_grounding_check(
            _make_request(mock_scenario="malformed_then_repaired"), provider
        )
    ]
    repaired_result = repaired_frames[-1]["payload"]
    assert repaired_result["status"] == "needs_review"
    assert any(w["code"] == "STRUCTURED_OUTPUT_REPAIRED" for w in repaired_result["warnings"])

    failed_frames = [
        json.loads(line)
        async for line in stream_source_grounding_check(
            _make_request(mock_scenario="malformed_unrecoverable"), provider
        )
    ]
    failed_result = failed_frames[-1]["payload"]
    assert failed_result["status"] == "failed"
    assert failed_result["error_code"] == "SCHEMA_VALIDATION_FAILED"


async def test_workflow_resume_from_committed_checkpoint_skips_model_call() -> None:
    class CountingProvider(MockProvider):
        def __init__(self) -> None:
            super().__init__()
            self.structured_calls = 0

        async def generate_structured(self, *args: Any, **kwargs: Any) -> Any:
            self.structured_calls += 1
            return await super().generate_structured(*args, **kwargs)

    provider = CountingProvider()
    committed_state = {
        "validated_output": {
            "schema_version": "1.0",
            "summary": "Sortie validée déjà persistée.",
            "checked_source_count": 1,
            "findings": ["Reprise depuis le point de contrôle."],
            "source_references": [
                {
                    "document_version_id": DOC_VERSION_ID,
                    "chunk_id": None,
                    "page_number": 1,
                    "section": None,
                    "claim": "Citation reprise.",
                }
            ],
        },
        "warnings": [],
    }
    req = _make_request(
        resume_checkpoint=ResumeCheckpointInput(
            checkpoint_key="model_output_validated",
            checkpoint_order=2,
            state=committed_state,
        )
    )
    frames = [json.loads(line) async for line in stream_source_grounding_check(req, provider)]
    assert provider.structured_calls == 0
    assert any(
        f["frame_type"] == "event" and f["payload"]["event"] == "resumed_from_checkpoint"
        for f in frames
    )
    assert frames[-1]["payload"]["status"] == "success"


# ---------------------------------------------------------------------------
# FastAPI boundary: kill switch vs /parse exemption & separate provider health
# ---------------------------------------------------------------------------


async def test_api_disabled_engine_blocks_workflows_but_keeps_parse_operational(
    tmp_path: Path,
) -> None:
    settings = EngineSettings(AI_ENGINE_ENABLED=False)
    app = create_app(settings=settings)
    pdf_path = write_minimal_pdf(tmp_path / "pdm.pdf", ["PDM Maintenance"])

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://test",
    ) as client:
        health_res = await client.get("/health")
        assert health_res.status_code == 200
        health_body = health_res.json()
        assert health_body["ai_engine_enabled"] is False
        assert health_body["provider_health"]["status"] == "disabled"

        wf_res = await client.post("/workflows/execute", json=_make_request().model_dump())
        assert wf_res.status_code == 503
        assert wf_res.json()["detail"]["code"] == "AI_DISABLED"

        parse_res = await client.post(
            "/parse?filename=pdm.pdf",
            content=pdf_path.read_bytes(),
        )
        assert parse_res.status_code == 200
        assert parse_res.json()["page_count"] == 1


async def test_api_enabled_engine_streams_ndjson_and_reports_unhealthy_ollama() -> None:
    mock_settings = EngineSettings(
        AI_ENGINE_ENABLED=True,
        AI_ENVIRONMENT="test",
        AI_PROVIDER="mock",
    )
    mock_app = create_app(settings=mock_settings)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=mock_app),
        base_url="http://test",
    ) as client:
        health_res = await client.get("/health")
        assert health_res.status_code == 200
        body = health_res.json()
        assert body["ai_engine_enabled"] is True
        assert body["provider_health"]["status"] == "healthy"
        assert body["provider_health"]["is_mock"] is True

        exec_res = await client.post("/workflows/execute", json=_make_request().model_dump())
        assert exec_res.status_code == 200
        lines = [json.loads(line) for line in exec_res.text.strip().splitlines()]
        assert lines[-1]["frame_type"] == "result"
        assert lines[-1]["payload"]["metadata"]["is_mock"] is True

    # Ollama unreachable -> health reports unhealthy, /workflows/execute returns 503 without fallback
    ollama_settings = EngineSettings(
        AI_ENGINE_ENABLED=True,
        AI_ENVIRONMENT="production",
        AI_PROVIDER="ollama",
        OLLAMA_BASE_URL="http://ollama.local:11434",
        OLLAMA_MODEL="benchmarked-gen",
        EMBEDDING_MODEL="benchmarked-embed",
    )

    def fail_transport(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(fail_transport)) as o_client:
        unhealthy_provider = OllamaProvider(ollama_settings, client=o_client)
        ollama_app = create_app(settings=ollama_settings, provider=unhealthy_provider)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=ollama_app),
            base_url="http://test",
        ) as client:
            health_res = await client.get("/health")
            assert health_res.status_code == 200
            h_body = health_res.json()
            assert h_body["ai_engine_enabled"] is True
            assert h_body["provider_health"]["status"] == "unhealthy"
            assert h_body["provider_health"]["is_mock"] is False

            exec_res = await client.post(
                "/workflows/execute",
                json=_make_request(mock_scenario=None).model_dump(),
            )
            assert exec_res.status_code == 503
            assert exec_res.json()["detail"]["code"] == "AI_PROVIDER_UNAVAILABLE"

            # Production / non-mock provider strictly rejects mock_scenario
            forbidden_mock = await client.post(
                "/workflows/execute",
                json=_make_request(mock_scenario="mixed_citations").model_dump(),
            )
            assert forbidden_mock.status_code == 400
            assert forbidden_mock.json()["detail"]["code"] == "MOCK_SCENARIO_FORBIDDEN"


async def test_mock_provider_mixed_citations_returns_one_valid_and_one_invalid() -> None:
    provider = MockProvider()
    frames = [
        json.loads(line)
        async for line in stream_source_grounding_check(
            _make_request(mock_scenario="mixed_citations"),
            provider,
        )
    ]
    result = frames[-1]["payload"]
    assert result["metadata"]["is_mock"] is True
    assert len(result["sources"]) == 2
    assert result["sources"][0]["document_version_id"] == DOC_VERSION_ID
    assert result["sources"][0]["page_number"] == 1
    assert result["sources"][1]["document_version_id"] == "00000000-0000-4000-8000-000000000000"
