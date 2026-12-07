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


class _OpenAIClassificationEnvelope(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(min_length=1)
    rationale: str | None = None


class OpenAIProvider:
    """Native OpenAI REST API adapter via httpx (also usable as OpenAI-compatible vLLM base).

    Never logs or exposes API keys; never hardcodes model IDs; never falls back to MockProvider.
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
        provider_id: str = "openai",
        locality: ProviderLocality = ProviderLocality.CLOUD,
        declared_capabilities: frozenset[ModelCapability] | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        clean_base = base_url.strip().rstrip("/")
        clean_model = (model or "").strip()
        clean_embed = (embedding_model or "").strip()

        if not clean_base:
            raise ValueError(f"{provider_id} requires a valid base_url.")
        if locality == ProviderLocality.CLOUD and (
            api_key is None or not api_key.get_secret_value().strip()
        ):
            raise ValueError(f"{provider_id} requires a non-empty API key.")
        if not clean_model and not clean_embed:
            raise ValueError(f"{provider_id} requires at least one configured model ID.")

        self._provider_id = provider_id
        self._locality = locality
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
        return (
            f"OpenAIProvider(provider={self._provider_id!r}, model={self.model_name!r}, "
            f"locality={self._locality.value!r})"
        )

    @property
    def provider_name(self) -> str:
        return self._provider_id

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
        return self._locality

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return self._capabilities

    @property
    def descriptor(self) -> ModelDescriptor:
        return ModelDescriptor(
            provider=self.provider_name,
            model=self.model_name,
            locality=self._locality,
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

    def _auth_headers(self) -> dict[str, str]:
        headers = {"content-type": "application/json"}
        if self._api_key is not None and self._api_key.get_secret_value().strip():
            headers["authorization"] = f"Bearer {self._api_key.get_secret_value().strip()}"
        return headers

    async def generate_text(
        self,
        system: str,
        messages: list[Message],
        options: GenerateOptions | None = None,
    ) -> str:
        self._assert_capability(ModelCapability.TEXT_GENERATION)
        payload = self._build_chat_payload(system=system, messages=messages, options=options)
        body = await self._post_json("/chat/completions", payload, timeout=self._timeout)
        return self._extract_choice_content(body)

    async def generate_structured(
        self,
        output_model: type[ModelT],
        system: str,
        messages: list[Message],
        options: GenerateOptions | None = None,
    ) -> ModelT:
        self._assert_capability(ModelCapability.STRUCTURED_GENERATION)
        payload = self._build_chat_payload(
            system=system,
            messages=messages,
            options=options,
            response_format={
                "type": "json_schema",
                "json_schema": {
                    "name": output_model.__name__,
                    "schema": output_model.model_json_schema(),
                    "strict": False,
                },
            },
        )
        body = await self._post_json("/chat/completions", payload, timeout=self._timeout)
        raw_content = self._extract_choice_content(body)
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
            "model": self._embed_model,
            "input": texts,
        }
        body = await self._post_json("/embeddings", payload, timeout=self._timeout)
        data = body.get("data")
        if not isinstance(data, list) or len(data) != len(texts):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse d'embeddings invalide du fournisseur OpenAI.",
            )
        expected_count = len(texts)
        seen_indices: set[int] = set()
        indexed_entries: list[tuple[int, dict[str, Any]]] = []
        for pos, entry in enumerate(data):
            if not isinstance(entry, dict):
                raise ProviderError(
                    "AI_PROVIDER_INVALID_RESPONSE",
                    f"Structure d'embeddings invalide retournée par '{self._provider_id}'.",
                )
            raw_idx = entry.get("index", pos)
            if (
                not isinstance(raw_idx, int)
                or isinstance(raw_idx, bool)
                or raw_idx < 0
                or raw_idx >= expected_count
                or raw_idx in seen_indices
            ):
                raise ProviderError(
                    "AI_PROVIDER_INVALID_RESPONSE",
                    f"Indice d'embedding invalide, dupliqué ou hors limites retourné par '{self._provider_id}'.",
                )
            seen_indices.add(raw_idx)
            indexed_entries.append((raw_idx, entry))
        if seen_indices != set(range(expected_count)):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                f"Séquence d'indices d'embeddings incomplète retournée par '{self._provider_id}'.",
            )
        ordered = [entry for _, entry in sorted(indexed_entries, key=lambda pair: pair[0])]
        vectors: list[list[float]] = []
        for entry in ordered:
            vec = entry.get("embedding")
            if not isinstance(vec, list) or not all(
                isinstance(v, (int, float)) and not isinstance(v, bool) for v in vec
            ):
                raise ProviderError(
                    "AI_PROVIDER_INVALID_RESPONSE",
                    f"Vecteur d'embedding invalide retourné par '{self._provider_id}'.",
                )
            vectors.append([float(v) for v in vec])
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
                "Dimensions d'embeddings incohérentes retournées par OpenAI.",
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
            _OpenAIClassificationEnvelope,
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
        required_models = [m for m in (self._model, self._embed_model) if m]
        # Preserve order while deduplicating if both point to the same ID.
        unique_models = list(dict.fromkeys(required_models))
        use_catalog_list = self._provider_id == "vllm" or any("/" in m for m in unique_models)

        def _unhealthy(detail: str) -> ProviderHealth:
            return ProviderHealth(
                healthy=False,
                provider=self.provider_name,
                model=probe_model,
                is_mock=False,
                locality=self._locality,
                capabilities=caps_sorted,
                detail=detail,
            )

        try:
            if use_catalog_list:
                body = await self._get_json("/models", timeout=self._health_timeout)
                models_raw = body.get("data")
                if not isinstance(models_raw, list):
                    return _unhealthy(
                        f"Catalogue de modèles '{self.provider_name}' invalide (champ data absent)."
                    )
                available = {
                    entry["id"]
                    for entry in models_raw
                    if isinstance(entry, dict) and isinstance(entry.get("id"), str)
                }
                missing = [m for m in unique_models if m not in available]
                if missing:
                    return _unhealthy(
                        f"Modèle(s) configuré(s) absent(s) du catalogue '{self.provider_name}' : {', '.join(missing)}."
                    )
            else:
                for model_id in unique_models:
                    await self._get_json(f"/models/{model_id}", timeout=self._health_timeout)
        except ProviderAuthenticationError:
            return _unhealthy("Clé API refusée par le fournisseur.")
        except (ProviderTimeoutError, ProviderUnavailableError, ProviderError):
            return _unhealthy(
                f"Fournisseur '{self.provider_name}' inaccessible ou modèle introuvable."
            )

        return ProviderHealth(
            healthy=True,
            provider=self.provider_name,
            model=probe_model,
            is_mock=False,
            locality=self._locality,
            capabilities=caps_sorted,
            detail=f"Fournisseur '{self.provider_name}' opérationnel.",
        )

    def _build_chat_payload(
        self,
        *,
        system: str,
        messages: list[Message],
        options: GenerateOptions | None,
        response_format: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        opts = options or GenerateOptions()
        chat_messages = [{"role": "system", "content": system}] + [
            {"role": m.role, "content": m.content} for m in messages
        ]
        payload: dict[str, Any] = {
            "model": self._model,
            "messages": chat_messages,
            "temperature": opts.temperature,
        }
        if opts.max_tokens is not None:
            payload["max_tokens"] = opts.max_tokens
        if response_format is not None:
            payload["response_format"] = response_format
        return payload

    def _extract_choice_content(self, body: dict[str, Any]) -> str:
        choices = body.get("choices")
        if not isinstance(choices, list) or not choices:
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse vide retournée par le fournisseur OpenAI.",
            )
        first = choices[0]
        message = first.get("message") if isinstance(first, dict) else None
        content = message.get("content") if isinstance(message, dict) else None
        if not isinstance(content, str):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Contenu de réponse invalide retourné par OpenAI.",
            )
        return content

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
                    headers=self._auth_headers(),
                    json=payload,
                    timeout=timeout,
                )
            else:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    response = await client.post(
                        f"{self._base_url}{path}",
                        headers=self._auth_headers(),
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
                    headers=self._auth_headers(),
                    timeout=timeout,
                )
            else:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    response = await client.get(
                        f"{self._base_url}{path}",
                        headers=self._auth_headers(),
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
                f"Le fournisseur '{self._provider_id}' a refusé la requête (HTTP {response.status_code}).",
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                f"Réponse JSON invalide ou malformée du fournisseur '{self._provider_id}'.",
            ) from exc
        if not isinstance(data, dict):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                f"Réponse JSON inattendue du fournisseur '{self._provider_id}'.",
            )
        return data
