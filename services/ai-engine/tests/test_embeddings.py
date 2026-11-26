from __future__ import annotations

import math
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from ai_engine.api import create_app
from ai_engine.config import EngineSettings
from ai_engine.providers import MockProvider, OllamaProvider
from ai_engine.providers.mock_provider import (
    MOCK_EMBEDDING_DIMENSIONS,
    MOCK_EMBEDDING_MODEL_ID,
)


def _cosine(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b, strict=True))


@pytest.mark.asyncio
async def test_mock_provider_feature_hashing_dimensions_determinism_and_separation() -> None:
    provider = MockProvider()
    docs = [
        "Module M04 : Architecture réseaux locaux TCP/IP et adressage IPv4 sous-réseaux.",
        "Critère d'évaluation CE2.1 : Validation pratique du routage statique et DHCP.",
        "Module M09 : Bases de données relationnelles SQL normalisation 3FN et indexation.",
    ]
    res1 = await provider.embed_with_metadata(docs)
    res2 = await provider.embed_with_metadata(docs)

    assert res1.provider == "mock"
    assert res1.model == MOCK_EMBEDDING_MODEL_ID
    assert res1.model_digest is None
    assert res1.dimensions == MOCK_EMBEDDING_DIMENSIONS == 128
    assert res1.is_mock is True
    assert res1.vectors == res2.vectors

    for vec in res1.vectors:
        assert len(vec) == 128
        norm = math.sqrt(sum(v * v for v in vec))
        assert abs(norm - 1.0) < 1e-3

    # Diacritic-insensitive French matching & positive vs negative separation
    q_vec = (await provider.embed_documents(["module m04 reseaux locaux adressage ipv4"]))[0]
    sim_pos = _cosine(q_vec, res1.vectors[0])
    sim_neg = _cosine(q_vec, res1.vectors[2])
    assert sim_pos > 0.4
    assert sim_pos > sim_neg + 0.2


@pytest.mark.asyncio
async def test_ollama_provider_embed_with_metadata_resolves_digest() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/embed":
            return httpx.Response(
                200,
                json={"embeddings": [[0.1, 0.2, 0.3, 0.4], [0.4, 0.3, 0.2, 0.1]]},
            )
        if request.url.path == "/api/tags":
            return httpx.Response(
                200,
                json={
                    "models": [
                        {"name": "local-embed:latest", "digest": "sha256:abcdef123456"},
                    ]
                },
            )
        return httpx.Response(404)

    settings = EngineSettings(
        AI_ENGINE_ENABLED=True,
        AI_ENVIRONMENT="development",
        AI_PROVIDER="ollama",
        OLLAMA_BASE_URL="http://localhost:11434",
        OLLAMA_MODEL="local-gen",
        EMBEDDING_MODEL="local-embed",
    )
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = OllamaProvider(settings, client=client)
        res = await provider.embed_with_metadata(["premier texte", "second texte"])

    assert res.provider == "ollama"
    assert res.model == "local-embed"
    assert res.model_digest == "sha256:abcdef123456"
    assert res.dimensions == 4
    assert res.is_mock is False
    assert len(res.vectors) == 2


def test_embeddings_endpoint_contract_and_kill_switch() -> None:
    enabled_settings = EngineSettings(
        AI_ENGINE_ENABLED=True,
        AI_ENVIRONMENT="test",
        AI_PROVIDER="mock",
    )
    app = create_app(settings=enabled_settings)
    client = TestClient(app)

    ok_resp = client.post(
        "/embeddings",
        json={"texts": ["Compétence C1.2 : Configurer un commutateur VLAN"]},
    )
    assert ok_resp.status_code == 200
    body: dict[str, Any] = ok_resp.json()
    assert body["provider"] == "mock"
    assert body["model"] == MOCK_EMBEDDING_MODEL_ID
    assert body["model_digest"] is None
    assert body["dimensions"] == 128
    assert body["is_mock"] is True
    assert len(body["vectors"]) == 1
    assert len(body["vectors"][0]) == 128

    # Whitespace-only or extra fields rejected strictly
    bad_resp = client.post("/embeddings", json={"texts": ["   "]})
    assert bad_resp.status_code == 422

    extra_resp = client.post("/embeddings", json={"texts": ["ok"], "unexpected": True})
    assert extra_resp.status_code == 422

    # Engine-side kill switch returns 503 AI_DISABLED
    disabled_settings = EngineSettings(AI_ENGINE_ENABLED=False)
    disabled_client = TestClient(create_app(settings=disabled_settings))
    disabled_resp = disabled_client.post("/embeddings", json={"texts": ["test"]})
    assert disabled_resp.status_code == 503
    assert disabled_resp.json()["detail"]["code"] == "AI_DISABLED"
