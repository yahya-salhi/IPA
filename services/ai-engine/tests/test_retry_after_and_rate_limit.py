from datetime import UTC, datetime, timedelta, timezone
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from ai_engine.api import create_app
from ai_engine.config import EngineSettings
from ai_engine.providers import (
    AnthropicProvider,
    GeminiProvider,
    MockProvider,
    OllamaProvider,
    OpenAIProvider,
    OpenRouterProvider,
    ProviderError,
    ProviderRateLimitError,
    ProviderUnavailableError,
    parse_retry_after_header,
)

REF_NOW = datetime(2026, 6, 1, 12, 0, 0, tzinfo=UTC)


class TestParseRetryAfterHeader:
    """Strict RFC 9110 §10.2.3 & §5.6.7 Retry-After parser contract tests."""

    @pytest.mark.parametrize(
        ("header", "expected"),
        [
            ("15", 15),
            ("0", 0),
            ("00", 0),
            (" \t15\t ", 15),
            ("\t 0 \t", 0),
            (None, None),
            ("", None),
            ("   \t  ", None),
            # Non-OWS / Unicode whitespace must be rejected
            ("\u00a015", None),
            ("15\u00a0", None),
            ("15\r\n", None),
            ("15\n", None),
            ("\v15", None),
            ("\f15", None),
            ("Mon, 01 Jun 2026 12:00:15 GMT\n", None),
            # Non-1*DIGIT forms must be rejected
            ("+5", None),
            ("-5", None),
            ("1.5", None),
            ("5s", None),
            ("15 20", None),
            ("١٥", None),  # Arabic-Indic digits
            # Valid future HTTP-dates (all 3 RFC 9110 §5.6.7 productions)
            ("Mon, 01 Jun 2026 12:00:15 GMT", 15),
            (" \tMon, 01 Jun 2026 12:00:15 GMT\t ", 15),
            ("Monday, 01-Jun-26 12:00:15 GMT", 15),
            ("Mon Jun  1 12:00:15 2026", 15),
            ("Mon Jun 15 12:00:00 2026", 14 * 86400),
            # Equal or past HTTP-dates return None (never negative)
            ("Mon, 01 Jun 2026 12:00:00 GMT", None),
            ("Mon, 01 Jun 2026 11:59:59 GMT", None),
            ("Monday, 01-Jun-26 12:00:00 GMT", None),
            ("Monday, 01-Jun-26 11:59:59 GMT", None),
            ("Mon Jun  1 12:00:00 2026", None),
            ("Mon Jun  1 11:59:59 2026", None),
            # Non-HTTP-date RFC 5322 extensions must be rejected
            ("Mon, 01 Jun 2026 14:00:15 +0200", None),
            ("Mon, 01 Jun 2026 07:00:15 EST", None),
            ("Mon, 01 Jun 2026 12:00:15 UTC", None),
            ("01 Jun 2026 12:00:15 GMT", None),
            ("Mon, 6 Jun 2026 12:00:15 GMT", None),
            ("Mon, 01 Jun 2026 12:00:15 GMT (comment)", None),
            # Calendar & clock validation
            ("Sat, 31 Feb 2026 12:00:15 GMT", None),
            ("Mon, 01 Jun 2026 25:00:00 GMT", None),
            ("Mon, 01 Jun 2026 12:60:00 GMT", None),
            ("Mon, 01 Jun 2026 12:00:60 GMT", None),
            # RFC 850 post-resolution weekday mismatch on valid future date (2026-06-01 is Monday)
            ("Tuesday, 01-Jun-26 12:00:15 GMT", None),
        ],
    )
    def test_contract_cases(self, header: str | None, expected: int | None) -> None:
        result = parse_retry_after_header(header, now=REF_NOW)
        assert result == expected
        if expected == 0:
            assert result is not None and type(result) is int

    def test_rfc850_century_resolution_and_weekday_rules(self) -> None:
        # > 50 years in future -> pull back 100 years to 1994 (past -> None)
        assert parse_retry_after_header("Sunday, 06-Nov-94 08:49:37 GMT", now=REF_NOW) is None

        # Exact 50-year boundary (2076-06-01T12:00:00Z) is NOT > 50 years -> stays 2076 (Monday)
        exact_50y = parse_retry_after_header("Monday, 01-Jun-76 12:00:00 GMT", now=REF_NOW)
        assert exact_50y is not None and exact_50y > 0

        # +1 second past 50 years -> pulls back to 1976-06-01T12:00:01Z (Tuesday, past -> None)
        assert parse_retry_after_header("Tuesday, 01-Jun-76 12:00:01 GMT", now=REF_NOW) is None

        # > 50 years in past -> NO symmetric +100 adjustment (2001-06-01 Friday, past -> None)
        ref_2099 = datetime(2099, 6, 1, 12, 0, 0, tzinfo=UTC)
        assert parse_retry_after_header("Friday, 01-Jun-01 12:00:15 GMT", now=ref_2099) is None

        # Leap-day now (2024-02-29T12:00:00Z) deterministic cutoff convention
        ref_leap = datetime(2024, 2, 29, 12, 0, 0, tzinfo=UTC)
        below_leap_cutoff = parse_retry_after_header(
            "Wednesday, 28-Feb-74 23:59:59 GMT", now=ref_leap
        )
        assert below_leap_cutoff is not None and below_leap_cutoff > 0
        assert parse_retry_after_header("Friday, 01-Mar-74 00:00:00 GMT", now=ref_leap) is None

    def test_subsecond_ceiling_and_timezone_normalization(self) -> None:
        # 0.3 seconds in the future -> ceil -> 1
        now_subsec = datetime(2026, 6, 1, 12, 0, 14, 700_000, tzinfo=UTC)
        assert parse_retry_after_header("Mon, 01 Jun 2026 12:00:15 GMT", now=now_subsec) == 1

        # Non-UTC tz-aware now normalized to UTC
        now_plus2 = datetime(2026, 6, 1, 14, 0, 0, tzinfo=timezone(timedelta(hours=2)))
        assert parse_retry_after_header("Mon, 01 Jun 2026 12:00:15 GMT", now=now_plus2) == 15

        # Naive now treated as UTC
        now_naive = datetime(2026, 6, 1, 12, 0, 0)
        assert parse_retry_after_header("Mon, 01 Jun 2026 12:00:15 GMT", now=now_naive) == 15


class TestProviderRateLimitErrorAndAdapters:
    """Verifies ProviderRateLimitError hierarchy and HTTP 429 handling across all 5 HTTP adapters."""

    def test_exception_hierarchy_and_zero_preservation(self) -> None:
        err_zero = ProviderRateLimitError(retry_after_seconds=0)
        assert isinstance(err_zero, ProviderUnavailableError)
        assert isinstance(err_zero, ProviderError)
        assert err_zero.code == "AI_PROVIDER_RATE_LIMITED"
        assert err_zero.retry_after_seconds == 0
        assert err_zero.retry_after_seconds is not None

        err_none = ProviderRateLimitError(retry_after_seconds=None)
        assert err_none.retry_after_seconds is None

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("retry_header", "expected_retry_after"),
        [("15", 15), ("0", 0), ("invalid-value", None), (None, None)],
    )
    async def test_all_five_http_adapters_map_429_to_rate_limit_error(
        self,
        retry_header: str | None,
        expected_retry_after: int | None,
    ) -> None:
        def make_client() -> httpx.AsyncClient:
            headers = {"Retry-After": retry_header} if retry_header is not None else {}

            def handler(_request: httpx.Request) -> httpx.Response:
                return httpx.Response(429, headers=headers, json={"error": "rate_limited"})

            return httpx.AsyncClient(transport=httpx.MockTransport(handler))

        ollama_settings = EngineSettings(
            ai_environment="development",
            ai_provider="ollama",
            ollama_base_url="http://127.0.0.1:11434",
            ollama_model="local-test-model",
            embedding_model="local-embed-model",
        )
        adapters: list[Any] = [
            OpenAIProvider(
                api_key=SecretStr("sk-test-openai-placeholder"),
                base_url="https://api.openai.com/v1",
                model="test-openai-model",
                client=make_client(),
            ),
            OpenRouterProvider(
                api_key=SecretStr("sk-or-test-placeholder"),
                base_url="https://openrouter.ai/api/v1",
                model="test/model",
                client=make_client(),
            ),
            AnthropicProvider(
                api_key=SecretStr("sk-ant-test-placeholder"),
                base_url="https://api.anthropic.com",
                model="test-anthropic-model",
                client=make_client(),
            ),
            GeminiProvider(
                api_key=SecretStr("AIza-test-placeholder"),
                base_url="https://generativelanguage.googleapis.com/v1beta",
                model="test-gemini-model",
                client=make_client(),
            ),
            OllamaProvider(
                ollama_settings,
                client=make_client(),
            ),
        ]

        for adapter in adapters:
            with pytest.raises(ProviderRateLimitError) as exc_info:
                await adapter.generate_text("sys", [])
            assert exc_info.value.code == "AI_PROVIDER_RATE_LIMITED"
            assert isinstance(exc_info.value, ProviderUnavailableError)
            assert exc_info.value.retry_after_seconds == expected_retry_after

    @pytest.mark.asyncio
    async def test_ollama_400_still_maps_to_generic_request_failed(self) -> None:
        def handler(_request: httpx.Request) -> httpx.Response:
            return httpx.Response(400, json={"error": "bad request"})

        ollama_settings = EngineSettings(
            ai_environment="development",
            ai_provider="ollama",
            ollama_base_url="http://127.0.0.1:11434",
            ollama_model="local-test-model",
            embedding_model="local-embed-model",
        )
        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        provider = OllamaProvider(ollama_settings, client=client)
        with pytest.raises(ProviderError) as exc_info:
            await provider.generate_text("sys", [])
        assert exc_info.value.code == "AI_PROVIDER_REQUEST_FAILED"
        assert not isinstance(exc_info.value, ProviderRateLimitError)


class _RateLimitEmbeddingsProvider(MockProvider):
    def __init__(self, *, retry_after_seconds: int | None, raise_unavailable: bool = False) -> None:
        super().__init__()
        self._retry_after_seconds = retry_after_seconds
        self._raise_unavailable = raise_unavailable

    async def embed_with_metadata(self, texts: list[str]) -> Any:
        _ = texts
        if self._raise_unavailable:
            raise ProviderUnavailableError()
        raise ProviderRateLimitError(retry_after_seconds=self._retry_after_seconds)


class TestEmbeddingsHttp429:
    """Verifies non-streaming POST /embeddings HTTP 429 and Retry-After zero preservation."""

    def _make_client(self, provider: MockProvider) -> TestClient:
        settings = EngineSettings(ai_environment="development", ai_provider="mock")
        app = create_app(settings=settings, provider=provider)
        return TestClient(app)

    def test_embeddings_429_with_positive_retry_after(self) -> None:
        client = self._make_client(_RateLimitEmbeddingsProvider(retry_after_seconds=15))
        resp = client.post("/embeddings", json={"texts": ["compétence professionnelle"]})
        assert resp.status_code == 429
        assert resp.headers.get("Retry-After") == "15"
        detail = resp.json()["detail"]
        assert detail["code"] == "AI_PROVIDER_RATE_LIMITED"
        assert detail["retry_after_seconds"] == 15

    def test_embeddings_429_preserves_zero_retry_after(self) -> None:
        client = self._make_client(_RateLimitEmbeddingsProvider(retry_after_seconds=0))
        resp = client.post("/embeddings", json={"texts": ["compétence professionnelle"]})
        assert resp.status_code == 429
        assert resp.headers.get("Retry-After") == "0"
        detail = resp.json()["detail"]
        assert detail["code"] == "AI_PROVIDER_RATE_LIMITED"
        assert detail["retry_after_seconds"] == 0

    def test_embeddings_429_without_retry_after_omits_header_and_field(self) -> None:
        client = self._make_client(_RateLimitEmbeddingsProvider(retry_after_seconds=None))
        resp = client.post("/embeddings", json={"texts": ["compétence professionnelle"]})
        assert resp.status_code == 429
        assert "Retry-After" not in resp.headers
        detail = resp.json()["detail"]
        assert detail["code"] == "AI_PROVIDER_RATE_LIMITED"
        assert "retry_after_seconds" not in detail

    def test_embeddings_unavailable_still_returns_503(self) -> None:
        client = self._make_client(
            _RateLimitEmbeddingsProvider(retry_after_seconds=None, raise_unavailable=True)
        )
        resp = client.post("/embeddings", json={"texts": ["compétence professionnelle"]})
        assert resp.status_code == 503
        assert resp.json()["detail"]["code"] == "AI_PROVIDER_UNAVAILABLE"
