from __future__ import annotations

import json
from typing import Any, Literal

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationError

from ai_engine.api import create_app
from ai_engine.config import EngineSettings
from ai_engine.providers import (
    AnthropicProvider,
    GeminiProvider,
    Message,
    MockProvider,
    ModelCapability,
    OllamaProvider,
    OpenAIProvider,
    Provider,
    ProviderAuthenticationError,
    ProviderLocality,
    ProviderRegistry,
    ProviderTimeoutError,
    ProviderUnavailableError,
    StructuredOutputValidationError,
    UnsupportedCapabilityError,
    build_provider_registry,
)

# ---------------------------------------------------------------------------
# 1. Provider selection & independent per-capability routing
# ---------------------------------------------------------------------------


def test_independent_per_capability_provider_selection_mixes_cloud_gen_with_local_embeddings() -> None:
    settings = EngineSettings(
        AI_ENGINE_ENABLED=True,
        AI_ENVIRONMENT="production",
        AI_ALLOW_CLOUD_PROVIDERS=True,
        AI_PROVIDER="anthropic",
        ANTHROPIC_API_KEY="sk-ant-test-secret-do-not-leak",
        ANTHROPIC_MODEL="claude-configured-model",
        AI_TEXT_PROVIDER="openai",
        AI_TEXT_MODEL="gpt-configured-text",
        OPENAI_API_KEY="sk-openai-test-secret-do-not-leak",
        AI_EMBEDDING_PROVIDER="ollama",
        OLLAMA_BASE_URL="http://localhost:11434",
        EMBEDDING_MODEL="local-embed-model",
    )
    registry = build_provider_registry(settings)
    assert registry is not None

    structured = registry.require(ModelCapability.STRUCTURED_GENERATION)
    text = registry.require(ModelCapability.TEXT_GENERATION)
    embed = registry.require(ModelCapability.EMBEDDINGS)

    assert isinstance(structured, AnthropicProvider)
    assert structured.provider_name == "anthropic"
    assert structured.model_name == "claude-configured-model"
    assert structured.locality == ProviderLocality.CLOUD

    assert isinstance(text, OpenAIProvider)
    assert text.provider_name == "openai"
    assert text.model_name == "gpt-configured-text"

    assert isinstance(embed, OllamaProvider)
    assert embed.provider_name == "ollama"
    assert embed.embedding_model_name == "local-embed-model"
    assert embed.locality == ProviderLocality.LOCAL

    # Reranking was never configured and must NOT silently substitute another model.
    with pytest.raises(UnsupportedCapabilityError) as exc_info:
        registry.require(ModelCapability.RERANKING)
    assert exc_info.value.code == "UNSUPPORTED_CAPABILITY"

    # Non-secret capability summary never contains API keys.
    summary_json = json.dumps(registry.describe_capabilities())
    assert "sk-ant-test-secret" not in summary_json
    assert "sk-openai-test-secret" not in summary_json
    assert '"anthropic"' in summary_json
    assert '"ollama"' in summary_json


def test_vllm_future_local_extension_registers_cleanly() -> None:
    settings = EngineSettings(
        AI_ENGINE_ENABLED=True,
        AI_ENVIRONMENT="production",
        AI_PROVIDER="vllm",
        VLLM_BASE_URL="http://127.0.0.1:8001/v1",
        VLLM_MODEL="qwen-selfhosted-local",
        VLLM_EMBEDDING_MODEL="bge-selfhosted-local",
    )
    registry = build_provider_registry(settings)
    assert registry is not None
    gen = registry.require(ModelCapability.STRUCTURED_GENERATION)
    assert gen.provider_name == "vllm"
    assert gen.locality == ProviderLocality.LOCAL
    assert gen.is_mock is False


# ---------------------------------------------------------------------------
# 2. Cloud policy gate, missing credentials & secret redaction
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("cloud_provider", ["openai", "gemini", "anthropic"])
def test_cloud_providers_disabled_by_default_per_spec4_policy(cloud_provider: str) -> None:
    with pytest.raises(ValidationError, match="AI_ALLOW_CLOUD_PROVIDERS=true"):
        EngineSettings(
            AI_ENGINE_ENABLED=True,
            AI_ENVIRONMENT="development",
            AI_PROVIDER=cloud_provider,
            OPENAI_API_KEY="sk-test",
            OPENAI_MODEL="gpt-x",
            OPENAI_EMBEDDING_MODEL="emb-x",
            GEMINI_API_KEY="gm-test",
            GEMINI_MODEL="gemini-x",
            GEMINI_EMBEDDING_MODEL="gemb-x",
            ANTHROPIC_API_KEY="sk-ant-test",
            ANTHROPIC_MODEL="claude-x",
        )


@pytest.mark.parametrize(
    ("kwargs", "expected_msg"),
    [
        (
            {"AI_PROVIDER": "openai", "OPENAI_MODEL": "gpt-x", "OPENAI_EMBEDDING_MODEL": "emb-x"},
            "OPENAI_API_KEY",
        ),
        (
            {"AI_PROVIDER": "openai", "OPENAI_API_KEY": "sk-test", "OPENAI_EMBEDDING_MODEL": "emb-x"},
            "OPENAI_MODEL",
        ),
        (
            {"AI_PROVIDER": "openai", "OPENAI_API_KEY": "sk-test", "OPENAI_MODEL": "gpt-x"},
            "OPENAI_EMBEDDING_MODEL",
        ),
        (
            {"AI_PROVIDER": "gemini", "GEMINI_MODEL": "gem-x", "GEMINI_EMBEDDING_MODEL": "gemb-x"},
            "GEMINI_API_KEY",
        ),
        (
            {"AI_PROVIDER": "gemini", "GEMINI_API_KEY": "gm-test", "GEMINI_MODEL": "gem-x"},
            "GEMINI_EMBEDDING_MODEL",
        ),
        (
            {"AI_PROVIDER": "anthropic", "ANTHROPIC_MODEL": "claude-x"},
            "ANTHROPIC_API_KEY",
        ),
        (
            {"AI_PROVIDER": "anthropic", "ANTHROPIC_API_KEY": "sk-ant-test"},
            "ANTHROPIC_MODEL",
        ),
        (
            {
                "AI_PROVIDER": "anthropic",
                "ANTHROPIC_API_KEY": "sk-ant-test",
                "ANTHROPIC_MODEL": "claude-x",
                "AI_EMBEDDING_PROVIDER": "anthropic",
            },
            "AI_EMBEDDING_PROVIDER=anthropic is unsupported",
        ),
    ],
)
def test_missing_credentials_or_models_fail_fast(kwargs: dict[str, Any], expected_msg: str) -> None:
    with pytest.raises(ValidationError, match=expected_msg):
        EngineSettings(
            AI_ENGINE_ENABLED=True,
            AI_ENVIRONMENT="development",
            AI_ALLOW_CLOUD_PROVIDERS=True,
            **kwargs,
        )


def test_mock_provider_isolation_blocks_mock_even_as_capability_override_in_production() -> None:
    with pytest.raises(ValidationError, match="forbidden when AI_ENVIRONMENT=production"):
        EngineSettings(
            AI_ENGINE_ENABLED=True,
            AI_ENVIRONMENT="production",
            AI_ALLOW_CLOUD_PROVIDERS=True,
            AI_PROVIDER="anthropic",
            ANTHROPIC_API_KEY="sk-ant-test",
            ANTHROPIC_MODEL="claude-x",
            AI_EMBEDDING_PROVIDER="mock",
        )


def test_secrets_never_leak_in_repr_or_health_endpoint() -> None:
    secret_val = "sk-super-secret-value-987654321"
    provider = OpenAIProvider(
        api_key=SecretStr(secret_val),
        base_url="https://api.openai.com/v1",
        model="gpt-configured",
        embedding_model="text-embed-configured",
        client=httpx.AsyncClient(
            transport=httpx.MockTransport(lambda _req: httpx.Response(200, json={"id": "gpt-configured"}))
        ),
    )
    assert secret_val not in repr(provider)

    settings = EngineSettings(
        AI_ENGINE_ENABLED=True,
        AI_ENVIRONMENT="development",
        AI_ALLOW_CLOUD_PROVIDERS=True,
        AI_PROVIDER="openai",
        OPENAI_API_KEY=secret_val,
        OPENAI_MODEL="gpt-configured",
        OPENAI_EMBEDDING_MODEL="text-embed-configured",
    )
    app = create_app(settings=settings, registry=ProviderRegistry.from_single_provider(provider))
    client = TestClient(app)
    health_resp = client.get("/health")
    assert health_resp.status_code == 200
    assert secret_val not in health_resp.text


# ---------------------------------------------------------------------------
# 3. Unsupported capabilities rejected explicitly (never silently substituted)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_anthropic_explicitly_rejects_embeddings_and_reranking_both_direct_and_http() -> None:
    anthropic = AnthropicProvider(
        api_key=SecretStr("sk-ant-secret"),
        base_url="https://api.anthropic.com/v1",
        model="claude-configured",
    )
    assert anthropic.supports(ModelCapability.STRUCTURED_GENERATION) is True
    assert anthropic.supports(ModelCapability.EMBEDDINGS) is False
    assert anthropic.supports(ModelCapability.RERANKING) is False

    with pytest.raises(UnsupportedCapabilityError):
        await anthropic.embed_documents(["hello"])
    with pytest.raises(UnsupportedCapabilityError):
        await anthropic.embed_with_metadata(["hello"])
    with pytest.raises(UnsupportedCapabilityError):
        await anthropic.rerank("query", ["doc1", "doc2"])

    settings = EngineSettings(
        AI_ENGINE_ENABLED=True,
        AI_ENVIRONMENT="development",
        AI_ALLOW_CLOUD_PROVIDERS=True,
        AI_PROVIDER="anthropic",
        ANTHROPIC_API_KEY="sk-ant-secret",
        ANTHROPIC_MODEL="claude-configured",
    )
    app = create_app(settings=settings, registry=ProviderRegistry.from_single_provider(anthropic))
    client = TestClient(app)
    resp = client.post("/embeddings", json={"texts": ["test"]})
    assert resp.status_code == 400
    assert resp.json()["detail"]["code"] == "UNSUPPORTED_CAPABILITY"


@pytest.mark.asyncio
async def test_reranking_rejected_by_ollama_openai_and_gemini() -> None:
    ollama_settings = EngineSettings(
        AI_ENGINE_ENABLED=True,
        AI_ENVIRONMENT="development",
        AI_PROVIDER="ollama",
        OLLAMA_BASE_URL="http://localhost:11434",
        OLLAMA_MODEL="qwen-local",
        EMBEDDING_MODEL="embed-local",
    )
    providers: list[Provider] = [
        OllamaProvider(ollama_settings),
        OpenAIProvider(
            api_key=SecretStr("sk-test"),
            base_url="https://api.openai.com/v1",
            model="gpt-x",
            embedding_model="emb-x",
        ),
        GeminiProvider(
            api_key=SecretStr("gm-test"),
            base_url="https://generativelanguage.googleapis.com/v1beta",
            model="gemini-x",
            embedding_model="gemb-x",
        ),
    ]
    for provider in providers:
        assert provider.supports(ModelCapability.RERANKING) is False
        with pytest.raises(UnsupportedCapabilityError):
            await provider.rerank("query", ["doc a", "doc b"])


# ---------------------------------------------------------------------------
# 4. Provider failures, auth errors, timeouts & NO silent fallback to mock
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_provider_auth_failure_5xx_and_timeout_never_fall_back_to_mock() -> None:
    def auth_fail(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": "invalid api key"})

    def server_fail(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"error": "overloaded"})

    def timeout_fail(req: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=req)

    # OpenAI: 401 -> ProviderAuthenticationError, 503 -> ProviderUnavailableError, timeout -> ProviderTimeoutError
    async with httpx.AsyncClient(transport=httpx.MockTransport(auth_fail)) as c401:
        openai_401 = OpenAIProvider(
            api_key=SecretStr("sk-bad-secret"),
            base_url="https://api.openai.com/v1",
            model="gpt-x",
            client=c401,
        )
        with pytest.raises(ProviderAuthenticationError) as exc:
            await openai_401.generate_text("sys", [Message(role="user", content="hi")])
        assert "sk-bad-secret" not in str(exc.value)

    async with httpx.AsyncClient(transport=httpx.MockTransport(server_fail)) as c503:
        gemini_503 = GeminiProvider(
            api_key=SecretStr("gm-secret"),
            base_url="https://generativelanguage.googleapis.com/v1beta",
            model="gemini-x",
            client=c503,
        )
        with pytest.raises(ProviderUnavailableError):
            await gemini_503.generate_text("sys", [Message(role="user", content="hi")])

    async with httpx.AsyncClient(transport=httpx.MockTransport(timeout_fail)) as ctimeout:
        anthropic_timeout = AnthropicProvider(
            api_key=SecretStr("sk-ant-secret"),
            base_url="https://api.anthropic.com/v1",
            model="claude-x",
            client=ctimeout,
        )
        with pytest.raises(ProviderTimeoutError):
            await anthropic_timeout.generate_text("sys", [Message(role="user", content="hi")])


# ---------------------------------------------------------------------------
# 5. Embedding 5-tuple identity across providers (Ticket 07 invariant intact)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_embedding_five_tuple_identity_is_distinct_across_providers() -> None:
    observed_gemini_headers: dict[str, str] = {}
    observed_gemini_query = ""

    def openai_handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"data": [{"index": 0, "embedding": [0.1, 0.2, 0.3]}]},
        )

    def gemini_handler(req: httpx.Request) -> httpx.Response:
        nonlocal observed_gemini_query
        observed_gemini_headers.update(dict(req.headers))
        observed_gemini_query = str(req.url.query)
        return httpx.Response(
            200,
            json={"embeddings": [{"values": [0.4, 0.5, 0.6, 0.7]}]},
        )

    async with (
        httpx.AsyncClient(transport=httpx.MockTransport(openai_handler)) as oc,
        httpx.AsyncClient(transport=httpx.MockTransport(gemini_handler)) as gc,
    ):
        openai = OpenAIProvider(
            api_key=SecretStr("sk-openai-key"),
            base_url="https://api.openai.com/v1",
            embedding_model="openai-embed-v3",
            client=oc,
        )
        gemini = GeminiProvider(
            api_key=SecretStr("gm-secret-header-only"),
            base_url="https://generativelanguage.googleapis.com/v1beta",
            embedding_model="gemini-embed-004",
            client=gc,
        )
        mock = MockProvider()

        o_res = await openai.embed_with_metadata(["Module M04"])
        g_res = await gemini.embed_with_metadata(["Module M04"])
        m_res = await mock.embed_with_metadata(["Module M04"])

    # Gemini key is strictly in header, NEVER in URL query string.
    assert observed_gemini_headers.get("x-goog-api-key") == "gm-secret-header-only"
    assert "gm-secret-header-only" not in observed_gemini_query

    o_tuple = (o_res.provider, o_res.model, o_res.model_digest, o_res.dimensions, o_res.is_mock)
    g_tuple = (g_res.provider, g_res.model, g_res.model_digest, g_res.dimensions, g_res.is_mock)
    m_tuple = (m_res.provider, m_res.model, m_res.model_digest, m_res.dimensions, m_res.is_mock)

    assert o_tuple == ("openai", "openai-embed-v3", None, 3, False)
    assert g_tuple == ("gemini", "gemini-embed-004", None, 4, False)
    assert m_tuple == ("mock", "mock-feature-hash-128-v1", None, 128, True)
    assert len({o_tuple, g_tuple, m_tuple}) == 3


# ---------------------------------------------------------------------------
# 6. Ticket 08 provider-independence proof through ProviderRegistry
# ---------------------------------------------------------------------------


class _Ticket08PlanActivity(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=3)
    duration_minutes: int = Field(gt=0)
    source_chunk_id: str = Field(min_length=1)
    source_origin: Literal["official", "instructor_defined"]
    document_category: Literal["pdm", "guide_pedagogique", "guide_evaluation"] | None


class _Ticket08PedagogicalPlanDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: Literal["1.0"]
    seance_title: str = Field(min_length=3)
    total_duration_minutes: int = Field(gt=0)
    activities: list[_Ticket08PlanActivity] = Field(min_length=1)


async def _run_provider_agnostic_ticket08_plan_draft(
    registry: ProviderRegistry,
    *,
    curriculum_version_status: Literal["draft", "approved", "superseded"],
    expected_duration_minutes: int,
) -> dict[str, Any]:
    """Minimal provider-independent Ticket 08 contract harness (test-only; not Ticket 08 impl).

    Demonstrates that Ticket 08 can enforce unapproved-curriculum rejection, 1 bounded
    schema repair attempt, deterministic duration validation, draft-only review state,
    and full provider/model/source provenance without referencing any concrete vendor.
    """
    if curriculum_version_status != "approved":
        raise ValueError("CURRICULUM_NOT_APPROVED: unapproved curriculum cannot generate plans.")

    provider = registry.require(ModelCapability.STRUCTURED_GENERATION)
    system = "Rédige un plan pédagogique structuré conforme au schéma."
    msgs = [Message(role="user", content="Séance VLAN 90 min — sources PDM + GP + GE.")]

    repaired = False
    try:
        draft = await provider.generate_structured(_Ticket08PedagogicalPlanDraft, system, msgs)
    except StructuredOutputValidationError as exc:
        repaired = True
        draft = await provider.generate_structured(
            _Ticket08PedagogicalPlanDraft,
            "Corrige uniquement le JSON selon le schéma.",
            [Message(role="user", content=f"Erreur: {exc.validation_error}")],
        )

    activity_sum = sum(a.duration_minutes for a in draft.activities)
    duration_ok = activity_sum == expected_duration_minutes == draft.total_duration_minutes
    return {
        "approval_state": "draft_ai_assisted_unapproved",
        "repaired": repaired,
        "duration_valid": duration_ok,
        "provider": provider.provider_name,
        "model": provider.model_name,
        "is_mock": provider.is_mock,
        "prompt_version": "pedagogical_plan.v1",
        "schema_version": draft.schema_version,
        "sources": [
            {
                "chunk_id": a.source_chunk_id,
                "origin": a.source_origin,
                "document_category": a.document_category,
            }
            for a in draft.activities
        ],
    }


@pytest.mark.asyncio
async def test_ticket08_plan_harness_works_identically_across_all_five_providers_and_bounded_repair() -> None:
    valid_plan_dict: dict[str, Any] = {
        "schema_version": "1.0",
        "seance_title": "Configuration VLAN 802.1Q",
        "total_duration_minutes": 90,
        "activities": [
            {
                "title": "Exposé objectifs M04 / C1.2",
                "duration_minutes": 30,
                "source_chunk_id": "chunk-pdm-1",
                "source_origin": "official",
                "document_category": "pdm",
            },
            {
                "title": "Atelier guidé Packet Tracer",
                "duration_minutes": 60,
                "source_chunk_id": "chunk-gp-1",
                "source_origin": "official",
                "document_category": "guide_pedagogique",
            },
        ],
    }
    valid_plan_json = json.dumps(valid_plan_dict, ensure_ascii=False)
    valid_plan_model = _Ticket08PedagogicalPlanDraft.model_validate(valid_plan_dict)

    # 1. MockProvider via structured_fixtures
    mock = MockProvider(structured_fixtures={"_Ticket08PedagogicalPlanDraft": valid_plan_model})

    # Unapproved curriculum MUST be rejected before model invocation.
    with pytest.raises(ValueError, match="CURRICULUM_NOT_APPROVED"):
        await _run_provider_agnostic_ticket08_plan_draft(
            ProviderRegistry.from_single_provider(mock),
            curriculum_version_status="draft",
            expected_duration_minutes=90,
        )

    # 2. OllamaProvider (with 1 bounded repair: malformed on attempt 1, valid on repair attempt 2)
    ollama_calls = 0

    def ollama_handler(_req: httpx.Request) -> httpx.Response:
        nonlocal ollama_calls
        ollama_calls += 1
        content = '{"schema_version":"1.0"}' if ollama_calls == 1 else valid_plan_json
        return httpx.Response(200, json={"message": {"role": "assistant", "content": content}})

    # 3. OpenAIProvider
    def openai_handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"choices": [{"message": {"role": "assistant", "content": valid_plan_json}}]},
        )

    # 4. GeminiProvider
    def gemini_handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": valid_plan_json}]}}]},
        )

    # 5. AnthropicProvider (native forced tool_use response)
    def anthropic_handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "content": [
                    {
                        "type": "tool_use",
                        "id": "toolu_1",
                        "name": "emit_structured_output",
                        "input": valid_plan_dict,
                    }
                ]
            },
        )

    ollama_settings = EngineSettings(
        AI_ENGINE_ENABLED=True,
        AI_ENVIRONMENT="development",
        AI_PROVIDER="ollama",
        OLLAMA_BASE_URL="http://localhost:11434",
        OLLAMA_MODEL="qwen-local",
        EMBEDDING_MODEL="embed-local",
    )

    async with (
        httpx.AsyncClient(transport=httpx.MockTransport(ollama_handler)) as c_ol,
        httpx.AsyncClient(transport=httpx.MockTransport(openai_handler)) as c_oa,
        httpx.AsyncClient(transport=httpx.MockTransport(gemini_handler)) as c_gm,
        httpx.AsyncClient(transport=httpx.MockTransport(anthropic_handler)) as c_an,
    ):
        providers: list[Provider] = [
            mock,
            OllamaProvider(ollama_settings, client=c_ol),
            OpenAIProvider(
                api_key=SecretStr("sk-openai"),
                base_url="https://api.openai.com/v1",
                model="gpt-configured",
                client=c_oa,
            ),
            GeminiProvider(
                api_key=SecretStr("gm-key"),
                base_url="https://generativelanguage.googleapis.com/v1beta",
                model="gemini-configured",
                client=c_gm,
            ),
            AnthropicProvider(
                api_key=SecretStr("sk-ant"),
                base_url="https://api.anthropic.com/v1",
                model="claude-configured",
                client=c_an,
            ),
        ]

        for provider in providers:
            res = await _run_provider_agnostic_ticket08_plan_draft(
                ProviderRegistry.from_single_provider(provider),
                curriculum_version_status="approved",
                expected_duration_minutes=90,
            )
            assert res["approval_state"] == "draft_ai_assisted_unapproved"
            assert res["duration_valid"] is True
            assert res["provider"] == provider.provider_name
            assert res["model"] == provider.model_name
            assert res["is_mock"] is provider.is_mock
            assert res["schema_version"] == "1.0"
            assert res["sources"][0]["document_category"] == "pdm"
            assert res["sources"][1]["document_category"] == "guide_pedagogique"
            if provider.provider_name == "ollama":
                assert res["repaired"] is True
                assert ollama_calls == 2
