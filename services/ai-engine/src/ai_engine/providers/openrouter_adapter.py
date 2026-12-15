import logging
from contextvars import ContextVar
from typing import Any, Literal, TypeVar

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

logger = logging.getLogger("ipa.ai_engine.openrouter")


class _OpenRouterClassificationEnvelope(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(min_length=1)
    rationale: str | None = None


class OpenRouterProvider:
    """First-class OpenRouter API gateway/aggregator adapter via httpx.

    IMPORTANT DISTINCTION:
    OpenRouter is a cloud API gateway/aggregator — NOT a model family. Upstream
    models behind OpenRouter differ in capabilities, structured-output behavior,
    context limits, pricing, rate limits, and data handling.

    Safety invariants:
    - Keeps provider identity distinct (`provider_name == 'openrouter'`).
    - Requires explicit model ID configuration and validates per-model declared
      capabilities rather than assuming all OpenRouter models support every task.
    - Sends `provider.allow_fallbacks = False` by default for chat/structured
      generation (never silently routes to another upstream model unless
      explicitly enabled and recorded).
    - Always forces `provider.allow_fallbacks = False` on `/embeddings` and
      rejects any served embedding model mismatch so incompatible vector spaces
      can never mix inside a Ticket 07 index.
    - Sends `provider.data_collection = 'deny'` by default as an OpenRouter
      routing preference (requesting upstream providers that do not retain or
      train on prompts). This is a gateway routing directive — NOT an absolute
      privacy guarantee, because prompts still traverse OpenRouter and the
      selected cloud upstream provider.
    - Keeps configured (requested) model IDs strictly distinct from task-local
      served model IDs (`configured_model_name` vs `model_name` / `last_served_model`).
    - Emits structured operational logs (rate limits, token usage, cost, routing
      policy) without ever logging API keys or prompt/response content.
    """

    def __init__(
        self,
        *,
        api_key: SecretStr | None,
        base_url: str,
        model: str | None = None,
        embedding_model: str | None = None,
        declared_capabilities: frozenset[ModelCapability] | None = None,
        allow_fallbacks: bool = False,
        data_collection: Literal["deny", "allow"] = "deny",
        http_referer: str | None = None,
        app_title: str = "IPA Pedagogical Assistant",
        timeout_seconds: float = 60.0,
        health_timeout_seconds: float = 5.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        clean_base = base_url.strip().rstrip("/")
        clean_model = (model or "").strip()
        clean_embed = (embedding_model or "").strip()

        if not clean_base:
            raise ValueError("OpenRouterProvider requires a valid OPENROUTER_BASE_URL.")
        if api_key is None or not api_key.get_secret_value().strip():
            raise ValueError("OpenRouterProvider requires OPENROUTER_API_KEY.")
        if not clean_model and not clean_embed:
            raise ValueError(
                "OpenRouterProvider requires an explicit model ID (OPENROUTER_MODEL or OPENROUTER_EMBEDDING_MODEL)."
            )

        self._api_key = api_key
        self._base_url = clean_base
        self._model = clean_model
        self._embed_model = clean_embed
        self._allow_fallbacks = allow_fallbacks
        self._data_collection: Literal["deny", "allow"] = data_collection
        self._http_referer = (http_referer or "").strip() or None
        self._app_title = app_title.strip() or "IPA Pedagogical Assistant"
        self._timeout = timeout_seconds
        self._health_timeout = health_timeout_seconds
        self._client = client
        self._last_served_model: str | None = None
        self._last_served_embedding_model: str | None = None
        self._served_model_var: ContextVar[str | None] = ContextVar(
            f"openrouter_served_model_{id(self)}",
            default=None,
        )
        self._served_embed_model_var: ContextVar[str | None] = ContextVar(
            f"openrouter_served_embed_model_{id(self)}",
            default=None,
        )

        if declared_capabilities is not None:
            if ModelCapability.RERANKING in declared_capabilities:
                raise ValueError(
                    "OpenRouterProvider does not support native reranking."
                )
            if ModelCapability.EMBEDDINGS in declared_capabilities and not self._embed_model:
                raise ValueError(
                    "OpenRouter embeddings capability requires OPENROUTER_EMBEDDING_MODEL."
                )
            if (
                ModelCapability.CLASSIFICATION in declared_capabilities
                and ModelCapability.STRUCTURED_GENERATION not in declared_capabilities
            ):
                raise ValueError(
                    "OpenRouter classification capability requires structured_generation."
                )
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
            f"OpenRouterProvider(model={self.model_name!r}, locality='cloud', "
            f"allow_fallbacks={self._allow_fallbacks}, data_collection={self._data_collection!r})"
        )

    @property
    def provider_name(self) -> str:
        return "openrouter"

    @property
    def configured_model_name(self) -> str:
        """Configured (requested) generation model ID (or embedding model if embedding-only)."""
        return self._model or self._embed_model

    @property
    def configured_embedding_model_name(self) -> str:
        """Configured (requested) embedding model ID, strictly distinct from served model."""
        return self._embed_model

    @property
    def last_served_model(self) -> str | None:
        """Most recently served generation model ID (task-local if observed in this task, else last seen)."""
        return self._served_model_var.get() or self._last_served_model

    @property
    def last_served_embedding_model(self) -> str | None:
        return self._served_embed_model_var.get() or self._last_served_embedding_model

    @property
    def model_name(self) -> str:
        """Task-local served model ID when observed in the current async task, else configured model ID.

        Never leaks a fallback model served by a different concurrent or prior request.
        """
        return self._served_model_var.get() or self.configured_model_name

    @property
    def embedding_model_name(self) -> str:
        return self._served_embed_model_var.get() or self._embed_model

    @property
    def allow_fallbacks(self) -> bool:
        return self._allow_fallbacks

    @property
    def data_collection(self) -> Literal["deny", "allow"]:
        return self._data_collection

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
            license_note=(
                f"OpenRouter gateway/aggregator (allow_fallbacks={self._allow_fallbacks}, "
                f"data_collection={self._data_collection} routing preference — not an absolute "
                "privacy guarantee); upstream model terms apply."
            ),
        )

    def supports(self, capability: ModelCapability) -> bool:
        return capability in self._capabilities

    def _assert_capability(self, capability: ModelCapability, model: str | None = None) -> None:
        if not self.supports(capability):
            raise UnsupportedCapabilityError(
                provider=self.provider_name,
                model=model or self.configured_model_name,
                capability=capability,
            )

    def _headers(self) -> dict[str, str]:
        headers = {
            "content-type": "application/json",
            "authorization": f"Bearer {self._api_key.get_secret_value().strip()}",
            "x-title": self._app_title,
        }
        if self._http_referer is not None:
            headers["http-referer"] = self._http_referer
        return headers

    def _routing_policy(self) -> dict[str, Any]:
        return {
            "allow_fallbacks": self._allow_fallbacks,
            "data_collection": self._data_collection,
        }

    def _embedding_routing_policy(self) -> dict[str, Any]:
        """Embeddings always disable fallback routing so vector spaces can never mix."""
        return {
            "allow_fallbacks": False,
            "data_collection": self._data_collection,
        }

    def _verify_and_record_served_model(
        self,
        *,
        requested_model: str,
        body: dict[str, Any],
        is_embedding: bool = False,
    ) -> str:
        raw_served = body.get("model")
        if not isinstance(raw_served, str) or not raw_served.strip():
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "La réponse OpenRouter ne précise pas l'identifiant du modèle servi.",
            )
        served_model = raw_served.strip()
        effective_allow_fallbacks = False if is_embedding else self._allow_fallbacks
        if not effective_allow_fallbacks and served_model != requested_model:
            raise ProviderError(
                "AI_PROVIDER_UNEXPECTED_MODEL_ROUTE",
                (
                    f"OpenRouter a routé la requête vers '{served_model}' au lieu du modèle configuré "
                    f"'{requested_model}' alors que la politique de repli (allow_fallbacks) est désactivée."
                ),
            )
        if is_embedding:
            self._last_served_embedding_model = served_model
            self._served_embed_model_var.set(served_model)
        else:
            self._last_served_model = served_model
            self._served_model_var.set(served_model)
        return served_model

    def _log_operational_telemetry(
        self,
        *,
        operation: str,
        requested_model: str,
        served_model: str,
        response: httpx.Response,
        body: dict[str, Any],
    ) -> None:
        """Logs secret-free, prompt-free gateway telemetry (rate limits, usage, routing policy)."""
        raw_usage = body.get("usage")
        usage: dict[str, Any] = raw_usage if isinstance(raw_usage, dict) else {}
        logger.info(
            "openrouter_call_completed",
            extra={
                "provider": "openrouter",
                "operation": operation,
                "requested_model": requested_model,
                "served_model": served_model,
                "fallback_routed": served_model != requested_model,
                "allow_fallbacks": False if operation == "embeddings" else self._allow_fallbacks,
                "data_collection": self._data_collection,
                "status_code": response.status_code,
                "rate_limit_remaining": response.headers.get("x-ratelimit-remaining"),
                "rate_limit_limit": response.headers.get("x-ratelimit-limit"),
                "prompt_tokens": usage.get("prompt_tokens"),
                "completion_tokens": usage.get("completion_tokens"),
                "total_tokens": usage.get("total_tokens"),
                "cost_usd": usage.get("cost"),
            },
        )

    async def generate_text(
        self,
        system: str,
        messages: list[Message],
        options: GenerateOptions | None = None,
    ) -> str:
        self._assert_capability(ModelCapability.TEXT_GENERATION)
        payload = self._build_chat_payload(system=system, messages=messages, options=options)
        body, response = await self._post_json("/chat/completions", payload, timeout=self._timeout)
        served = self._verify_and_record_served_model(requested_model=self._model, body=body)
        self._log_operational_telemetry(
            operation="generate_text",
            requested_model=self._model,
            served_model=served,
            response=response,
            body=body,
        )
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
        body, response = await self._post_json("/chat/completions", payload, timeout=self._timeout)
        served = self._verify_and_record_served_model(requested_model=self._model, body=body)
        self._log_operational_telemetry(
            operation="generate_structured",
            requested_model=self._model,
            served_model=served,
            response=response,
            body=body,
        )
        raw_content = self._extract_choice_content(body)
        try:
            return output_model.model_validate_json(raw_content)
        except ValidationError as exc:
            raise StructuredOutputValidationError(
                raw_output=raw_content,
                validation_error=str(exc),
            ) from exc

    async def embed_documents(self, texts: list[str]) -> list[list[float]]:
        self._assert_capability(
            ModelCapability.EMBEDDINGS,
            model=self._embed_model or self.configured_model_name,
        )
        if not texts:
            return []
        result = await self.embed_with_metadata(texts)
        return result.vectors

    async def embed_with_metadata(self, texts: list[str]) -> EmbeddingResult:
        self._assert_capability(
            ModelCapability.EMBEDDINGS,
            model=self._embed_model or self.configured_model_name,
        )
        if not texts:
            raise ProviderError(
                "AI_PROVIDER_INVALID_REQUEST",
                "Au moins un texte est requis pour le calcul d'embeddings.",
            )
        payload: dict[str, Any] = {
            "model": self._embed_model,
            "input": texts,
            "provider": self._embedding_routing_policy(),
        }
        body, response = await self._post_json("/embeddings", payload, timeout=self._timeout)
        served = self._verify_and_record_served_model(
            requested_model=self._embed_model,
            body=body,
            is_embedding=True,
        )
        self._log_operational_telemetry(
            operation="embeddings",
            requested_model=self._embed_model,
            served_model=served,
            response=response,
            body=body,
        )
        data = body.get("data")
        if not isinstance(data, list) or len(data) != len(texts):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse d'embeddings invalide retournée par OpenRouter.",
            )
        expected_count = len(texts)
        seen_indices: set[int] = set()
        indexed_entries: list[tuple[int, dict[str, Any]]] = []
        for pos, entry in enumerate(data):
            if not isinstance(entry, dict):
                raise ProviderError(
                    "AI_PROVIDER_INVALID_RESPONSE",
                    "Structure d'embeddings invalide retournée par OpenRouter.",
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
                    "Indice d'embedding invalide, dupliqué ou hors limites retourné par OpenRouter.",
                )
            seen_indices.add(raw_idx)
            indexed_entries.append((raw_idx, entry))
        if seen_indices != set(range(expected_count)):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Séquence d'indices d'embeddings incomplète retournée par OpenRouter.",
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
                    "Vecteur d'embedding invalide retourné par OpenRouter.",
                )
            vectors.append([float(v) for v in vec])
        dimensions = len(vectors[0]) if vectors else 0
        if dimensions <= 0 or any(len(v) != dimensions for v in vectors):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Dimensions d'embeddings incohérentes retournées par OpenRouter.",
            )
        return EmbeddingResult(
            provider=self.provider_name,
            model=served,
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
            _OpenRouterClassificationEnvelope,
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
            model=self.configured_model_name,
            capability=ModelCapability.RERANKING,
        )

    async def health_check(self) -> ProviderHealth:
        probe_model = self.configured_model_name
        caps_sorted = sorted(self._capabilities, key=lambda c: c.value)

        def _unhealthy(detail: str) -> ProviderHealth:
            return ProviderHealth(
                healthy=False,
                provider=self.provider_name,
                model=probe_model,
                is_mock=False,
                locality=self.locality,
                capabilities=caps_sorted,
                detail=detail,
            )

        if self._model:
            try:
                body, _resp = await self._get_json("/models", timeout=self._health_timeout)
            except ProviderAuthenticationError:
                return _unhealthy("Clé API refusée par OpenRouter.")
            except (ProviderTimeoutError, ProviderUnavailableError, ProviderError):
                return _unhealthy("Passerelle OpenRouter inaccessible.")

            models_raw = body.get("data")
            if not isinstance(models_raw, list):
                return _unhealthy("Catalogue de modèles OpenRouter invalide (champ data absent).")
            matching = next(
                (
                    entry
                    for entry in models_raw
                    if isinstance(entry, dict) and entry.get("id") == self._model
                ),
                None,
            )
            if matching is None:
                return _unhealthy(
                    f"Le modèle configuré '{self._model}' est absent du catalogue OpenRouter."
                )
            if ModelCapability.STRUCTURED_GENERATION in self._capabilities:
                supported_params = matching.get("supported_parameters")
                if not isinstance(supported_params, list) or "structured_outputs" not in supported_params:
                    return _unhealthy(
                        f"Le modèle OpenRouter '{self._model}' ne déclare pas la prise en charge "
                        "des sorties structurées JSON Schema (structured_outputs)."
                    )

        if ModelCapability.EMBEDDINGS in self._capabilities and self._embed_model:
            try:
                emb_body, _emb_resp = await self._get_json(
                    "/embeddings/models",
                    timeout=self._health_timeout,
                )
            except ProviderAuthenticationError:
                return _unhealthy("Clé API refusée par OpenRouter.")
            except (ProviderTimeoutError, ProviderUnavailableError, ProviderError):
                return _unhealthy("Catalogue d'embeddings OpenRouter inaccessible.")

            emb_models_raw = emb_body.get("data")
            if not isinstance(emb_models_raw, list):
                return _unhealthy(
                    "Catalogue d'embeddings OpenRouter invalide (champ data absent)."
                )
            emb_match = next(
                (
                    entry
                    for entry in emb_models_raw
                    if isinstance(entry, dict) and entry.get("id") == self._embed_model
                ),
                None,
            )
            if emb_match is None:
                return _unhealthy(
                    f"Le modèle d'embeddings configuré '{self._embed_model}' est absent "
                    "du catalogue d'embeddings OpenRouter."
                )

        return ProviderHealth(
            healthy=True,
            provider=self.provider_name,
            model=probe_model,
            is_mock=False,
            locality=self.locality,
            capabilities=caps_sorted,
            detail=(
                f"Passerelle OpenRouter opérationnelle (allow_fallbacks={self._allow_fallbacks}, "
                f"data_collection={self._data_collection} [préférence de routage])."
            ),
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
            "provider": self._routing_policy(),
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
                "Réponse vide retournée par OpenRouter.",
            )
        first = choices[0]
        message = first.get("message") if isinstance(first, dict) else None
        content = message.get("content") if isinstance(message, dict) else None
        if not isinstance(content, str):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Contenu de réponse invalide retourné par OpenRouter.",
            )
        return content

    async def _post_json(
        self,
        path: str,
        payload: dict[str, Any],
        *,
        timeout: float,
    ) -> tuple[dict[str, Any], httpx.Response]:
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

        return self._handle_response(response), response

    async def _get_json(
        self,
        path: str,
        *,
        timeout: float,
    ) -> tuple[dict[str, Any], httpx.Response]:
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

        return self._handle_response(response), response

    def _handle_response(self, response: httpx.Response) -> dict[str, Any]:
        if response.status_code in (401, 403):
            raise ProviderAuthenticationError()
        if response.status_code == 402:
            raise ProviderError(
                "AI_PROVIDER_QUOTA_OR_BILLING",
                "Crédits ou quota OpenRouter insuffisants pour exécuter cette requête.",
            )
        if response.status_code == 429:
            raise ProviderRateLimitError(
                "Limite de débit OpenRouter atteinte ; nouvelle tentative ultérieure requise.",
                retry_after_seconds=parse_retry_after_header(response.headers.get("Retry-After")),
            )
        if response.status_code >= 500:
            raise ProviderUnavailableError()
        if response.status_code >= 400:
            raise ProviderError(
                "AI_PROVIDER_REQUEST_FAILED",
                f"OpenRouter a refusé la requête (HTTP {response.status_code}).",
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse JSON invalide ou malformée retournée par OpenRouter.",
            ) from exc
        if not isinstance(data, dict):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse JSON inattendue d'OpenRouter.",
            )
        return data
