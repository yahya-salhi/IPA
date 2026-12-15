from typing import Any, TypeVar

import httpx
from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationError

from .base import (
    ClassificationResult,
    EmbeddingResult,
    GenerateOptions,
    Message,
    ModelCapability,
    ModelDescriptor,
    ProviderAuthenticationError,
    ProviderError,
    ProviderHealth,
    ProviderLocality,
    ProviderRateLimitError,
    ProviderTimeoutError,
    ProviderUnavailableError,
    RerankResult,
    StructuredOutputValidationError,
    UnsupportedCapabilityError,
    parse_retry_after_header,
)

ModelT = TypeVar("ModelT", bound=BaseModel)


class _GeminiClassificationEnvelope(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(min_length=1)
    rationale: str | None = None


class GeminiProvider:
    """Native Google Gemini REST API adapter via httpx.

    Passes API key strictly via `x-goog-api-key` header (never query string) so keys
    never appear in request URLs, logs, or tracebacks. Never falls back to MockProvider.
    """

    def __init__(
        self,
        *,
        api_key: SecretStr | None,
        base_url: str,
        model: str | None = None,
        embedding_model: str | None = None,
        timeout_seconds: float = 60.0,
        health_timeout_seconds: float = 5.0,
        declared_capabilities: frozenset[ModelCapability] | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        clean_base = base_url.strip().rstrip("/")
        clean_model = (model or "").strip()
        clean_embed = (embedding_model or "").strip()

        if not clean_base:
            raise ValueError("GeminiProvider requires a valid base_url.")
        if api_key is None or not api_key.get_secret_value().strip():
            raise ValueError("GeminiProvider requires GEMINI_API_KEY.")
        if not clean_model and not clean_embed:
            raise ValueError("GeminiProvider requires at least one configured model ID.")

        self._api_key = api_key
        self._base_url = clean_base
        self._model = clean_model
        self._embed_model = clean_embed
        self._timeout = timeout_seconds
        self._health_timeout = health_timeout_seconds
        self._client = client

        if declared_capabilities is not None:
            self._capabilities = declared_capabilities
        else:
            caps: set[ModelCapability] = set()
            if self._model:
                caps.update(
                    {
                        ModelCapability.TEXT_GENERATION,
                        ModelCapability.STRUCTURED_GENERATION,
                        ModelCapability.CLASSIFICATION,
                    }
                )
            if self._embed_model:
                caps.add(ModelCapability.EMBEDDINGS)
            self._capabilities = frozenset(caps)

    def __repr__(self) -> str:
        return f"GeminiProvider(model={self.model_name!r}, locality='cloud')"

    @property
    def provider_name(self) -> str:
        return "gemini"

    @property
    def model_name(self) -> str:
        return self._model or self._embed_model

    @property
    def embedding_model_name(self) -> str:
        return self._embed_model

    @property
    def is_mock(self) -> bool:
        return False

    @property
    def locality(self) -> ProviderLocality:
        return ProviderLocality.CLOUD

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return self._capabilities

    @property
    def descriptor(self) -> ModelDescriptor:
        return ModelDescriptor(
            provider=self.provider_name,
            model=self.model_name,
            locality=self.locality,
            capabilities=self._capabilities,
            is_mock=False,
        )

    def supports(self, capability: ModelCapability) -> bool:
        return capability in self._capabilities

    def _assert_capability(self, capability: ModelCapability, model: str | None = None) -> None:
        if not self.supports(capability):
            raise UnsupportedCapabilityError(
                provider=self.provider_name,
                model=model or self.model_name,
                capability=capability,
            )

    def _headers(self) -> dict[str, str]:
        return {
            "content-type": "application/json",
            "x-goog-api-key": self._api_key.get_secret_value().strip(),
        }

    async def generate_text(
        self,
        system: str,
        messages: list[Message],
        options: GenerateOptions | None = None,
    ) -> str:
        self._assert_capability(ModelCapability.TEXT_GENERATION)
        payload = self._build_generate_payload(system=system, messages=messages, options=options)
        body = await self._post_json(
            f"/models/{self._model}:generateContent",
            payload,
            timeout=self._timeout,
        )
        return self._extract_candidate_text(body)

    async def generate_structured(
        self,
        output_model: type[ModelT],
        system: str,
        messages: list[Message],
        options: GenerateOptions | None = None,
    ) -> ModelT:
        self._assert_capability(ModelCapability.STRUCTURED_GENERATION)
        payload = self._build_generate_payload(
            system=system,
            messages=messages,
            options=options,
            json_schema=output_model.model_json_schema(),
        )
        body = await self._post_json(
            f"/models/{self._model}:generateContent",
            payload,
            timeout=self._timeout,
        )
        raw_content = self._extract_candidate_text(body)
        try:
            return output_model.model_validate_json(raw_content)
        except ValidationError as exc:
            raise StructuredOutputValidationError(
                raw_output=raw_content,
                validation_error=str(exc),
            ) from exc

    async def embed_documents(self, texts: list[str]) -> list[list[float]]:
        self._assert_capability(ModelCapability.EMBEDDINGS, model=self._embed_model or self.model_name)
        if not texts:
            return []
        payload: dict[str, Any] = {
            "requests": [
                {
                    "model": f"models/{self._embed_model}",
                    "content": {"parts": [{"text": text}]},
                }
                for text in texts
            ]
        }
        body = await self._post_json(
            f"/models/{self._embed_model}:batchEmbedContents",
            payload,
            timeout=self._timeout,
        )
        raw_embeddings = body.get("embeddings")
        if not isinstance(raw_embeddings, list) or len(raw_embeddings) != len(texts):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse d'embeddings invalide retournée par Gemini.",
            )
        vectors: list[list[float]] = []
        for entry in raw_embeddings:
            values = entry.get("values") if isinstance(entry, dict) else None
            if not isinstance(values, list) or not all(
                isinstance(v, (int, float)) and not isinstance(v, bool) for v in values
            ):
                raise ProviderError(
                    "AI_PROVIDER_INVALID_RESPONSE",
                    "Vecteur d'embedding invalide retourné par Gemini.",
                )
            vectors.append([float(v) for v in values])
        return vectors

    async def embed_with_metadata(self, texts: list[str]) -> EmbeddingResult:
        self._assert_capability(ModelCapability.EMBEDDINGS, model=self._embed_model or self.model_name)
        if not texts:
            raise ProviderError(
                "AI_PROVIDER_INVALID_REQUEST",
                "Au moins un texte est requis pour le calcul d'embeddings.",
            )
        vectors = await self.embed_documents(texts)
        dimensions = len(vectors[0]) if vectors else 0
        if dimensions <= 0 or any(len(v) != dimensions for v in vectors):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Dimensions d'embeddings incohérentes retournées par Gemini.",
            )
        return EmbeddingResult(
            provider=self.provider_name,
            model=self._embed_model,
            model_digest=None,
            dimensions=dimensions,
            is_mock=False,
            vectors=vectors,
        )

    async def classify(
        self,
        text: str,
        labels: list[str],
        *,
        system: str | None = None,
    ) -> ClassificationResult:
        self._assert_capability(ModelCapability.CLASSIFICATION)
        if not labels:
            raise ValueError("labels must be non-empty for classification.")
        sys_prompt = (
            system
            or "Classe strictement le texte fourni dans l'une des étiquettes autorisées et retourne un JSON conforme."
        )
        parsed = await self.generate_structured(
            _GeminiClassificationEnvelope,
            sys_prompt,
            [Message(role="user", content=f"Étiquettes : {', '.join(labels)}\n\nTexte :\n{text}")],
        )
        if parsed.label not in labels:
            raise StructuredOutputValidationError(
                raw_output=parsed.model_dump_json(),
                validation_error=f"Label '{parsed.label}' not in allowed labels {labels}.",
            )
        return ClassificationResult(
            label=parsed.label,
            rationale=parsed.rationale,
            provider=self.provider_name,
            model=self.model_name,
            is_mock=False,
        )

    async def rerank(
        self,
        query: str,
        documents: list[str],
        *,
        top_n: int | None = None,
    ) -> RerankResult:
        _ = (query, documents, top_n)
        raise UnsupportedCapabilityError(
            provider=self.provider_name,
            model=self.model_name,
            capability=ModelCapability.RERANKING,
        )

    async def health_check(self) -> ProviderHealth:
        probe_model = self.model_name
        caps_sorted = sorted(self._capabilities, key=lambda c: c.value)
        required_models = list(dict.fromkeys(m for m in (self._model, self._embed_model) if m))
        try:
            for model_id in required_models:
                normalized = model_id.removeprefix("models/")
                await self._get_json(f"/models/{normalized}", timeout=self._health_timeout)
        except ProviderAuthenticationError:
            return ProviderHealth(
                healthy=False,
                provider=self.provider_name,
                model=probe_model,
                is_mock=False,
                locality=self.locality,
                capabilities=caps_sorted,
                detail="Clé API refusée par Google Gemini.",
            )
        except (ProviderTimeoutError, ProviderUnavailableError, ProviderError):
            return ProviderHealth(
                healthy=False,
                provider=self.provider_name,
                model=probe_model,
                is_mock=False,
                locality=self.locality,
                capabilities=caps_sorted,
                detail="Google Gemini inaccessible ou modèle introuvable.",
            )

        return ProviderHealth(
            healthy=True,
            provider=self.provider_name,
            model=probe_model,
            is_mock=False,
            locality=self.locality,
            capabilities=caps_sorted,
            detail="Fournisseur Google Gemini opérationnel.",
        )

    def _build_generate_payload(
        self,
        *,
        system: str,
        messages: list[Message],
        options: GenerateOptions | None,
        json_schema: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        opts = options or GenerateOptions()
        contents = [
            {
                "role": "model" if m.role == "assistant" else "user",
                "parts": [{"text": m.content}],
            }
            for m in messages
        ]
        gen_config: dict[str, Any] = {"temperature": opts.temperature}
        if opts.max_tokens is not None:
            gen_config["maxOutputTokens"] = opts.max_tokens
        if json_schema is not None:
            gen_config["responseMimeType"] = "application/json"
            gen_config["responseJsonSchema"] = json_schema

        return {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": contents,
            "generationConfig": gen_config,
        }

    def _extract_candidate_text(self, body: dict[str, Any]) -> str:
        candidates = body.get("candidates")
        if not isinstance(candidates, list) or not candidates:
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse vide retournée par Gemini.",
            )
        first = candidates[0]
        content = first.get("content") if isinstance(first, dict) else None
        parts = content.get("parts") if isinstance(content, dict) else None
        if not isinstance(parts, list) or not parts:
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Contenu de réponse invalide retourné par Gemini.",
            )
        texts = [p["text"] for p in parts if isinstance(p, dict) and isinstance(p.get("text"), str)]
        if not texts:
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Aucun texte exploitable retourné par Gemini.",
            )
        return "".join(texts)

    async def _post_json(
        self,
        path: str,
        payload: dict[str, Any],
        *,
        timeout: float,
    ) -> dict[str, Any]:
        try:
            if self._client is not None:
                response = await self._client.post(
                    f"{self._base_url}{path}",
                    headers=self._headers(),
                    json=payload,
                    timeout=timeout,
                )
            else:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    response = await client.post(
                        f"{self._base_url}{path}",
                        headers=self._headers(),
                        json=payload,
                    )
        except httpx.TimeoutException as exc:
            raise ProviderTimeoutError() from exc
        except httpx.HTTPError as exc:
            raise ProviderUnavailableError() from exc

        return self._handle_response(response)

    async def _get_json(self, path: str, *, timeout: float) -> dict[str, Any]:
        try:
            if self._client is not None:
                response = await self._client.get(
                    f"{self._base_url}{path}",
                    headers=self._headers(),
                    timeout=timeout,
                )
            else:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    response = await client.get(
                        f"{self._base_url}{path}",
                        headers=self._headers(),
                    )
        except httpx.TimeoutException as exc:
            raise ProviderTimeoutError() from exc
        except httpx.HTTPError as exc:
            raise ProviderUnavailableError() from exc

        return self._handle_response(response)

    def _handle_response(self, response: httpx.Response) -> dict[str, Any]:
        if response.status_code in (401, 403):
            raise ProviderAuthenticationError()
        if response.status_code == 429:
            raise ProviderRateLimitError(
                retry_after_seconds=parse_retry_after_header(response.headers.get("Retry-After"))
            )
        if response.status_code >= 500:
            raise ProviderUnavailableError()
        if response.status_code >= 400:
            raise ProviderError(
                "AI_PROVIDER_REQUEST_FAILED",
                f"Gemini a refusé la requête (HTTP {response.status_code}).",
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse JSON invalide ou malformée de Gemini.",
            ) from exc
        if not isinstance(data, dict):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse JSON inattendue de Gemini.",
            )
        return data
