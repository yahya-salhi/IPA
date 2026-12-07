from typing import Any, TypeVar

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..config import EngineSettings
from .base import (
    ClassificationResult,
    EmbeddingResult,
    GenerateOptions,
    Message,
    ModelCapability,
    ModelDescriptor,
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


class _OllamaClassificationEnvelope(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(min_length=1)
    rationale: str | None = None


class OllamaProvider:
    """Local Ollama inference runtime adapter implementing the Provider protocol.

    Note: Ollama is a local inference runtime (serving open-weight models such as
    Qwen, Gemma, Llama, or Mistral) — never a model family. Model IDs come strictly
    from configuration, never hardcoded defaults, and never silently fall back to MockProvider.
    """

    def __init__(
        self,
        settings: EngineSettings,
        *,
        model_override: str | None = None,
        embedding_model_override: str | None = None,
        declared_capabilities: frozenset[ModelCapability] | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        base_url = (settings.ollama_base_url or "").strip()
        model = (model_override if model_override is not None else settings.ollama_model or "").strip()
        embed_model = (
            embedding_model_override
            if embedding_model_override is not None
            else settings.embedding_model or ""
        ).strip()

        if not base_url:
            raise ValueError("OllamaProvider requires OLLAMA_BASE_URL.")
        if not model and not embed_model:
            raise ValueError(
                "OllamaProvider requires at least one configured model (OLLAMA_MODEL or EMBEDDING_MODEL)."
            )

        self._base_url = base_url.rstrip("/")
        self._model = model
        self._embed_model = embed_model
        self._timeout = settings.provider_timeout_seconds
        self._health_timeout = settings.provider_health_timeout_seconds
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

    @property
    def provider_name(self) -> str:
        return "ollama"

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
        return ProviderLocality.LOCAL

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
            license_note="Local Ollama runtime; model license follows the configured open-weight model.",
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

    async def generate_text(
        self,
        system: str,
        messages: list[Message],
        options: GenerateOptions | None = None,
    ) -> str:
        self._assert_capability(ModelCapability.TEXT_GENERATION)
        payload = self._build_chat_payload(system=system, messages=messages, options=options)
        body = await self._post_json("/api/chat", payload, timeout=self._timeout)
        return self._extract_message_content(body)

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
            json_schema=output_model.model_json_schema(),
        )
        body = await self._post_json("/api/chat", payload, timeout=self._timeout)
        raw_content = self._extract_message_content(body)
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
        body = await self._post_json("/api/embed", payload, timeout=self._timeout)
        embeddings = body.get("embeddings")
        if not isinstance(embeddings, list) or len(embeddings) != len(texts):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse d'embeddings invalide du fournisseur local.",
            )
        result: list[list[float]] = []
        for vector in embeddings:
            if not isinstance(vector, list) or not all(
                isinstance(v, (int, float)) and not isinstance(v, bool) for v in vector
            ):
                raise ProviderError(
                    "AI_PROVIDER_INVALID_RESPONSE",
                    "Vecteur d'embedding invalide retourné par le fournisseur local.",
                )
            result.append([float(v) for v in vector])
        return result

    async def embed_with_metadata(self, texts: list[str]) -> EmbeddingResult:
        self._assert_capability(ModelCapability.EMBEDDINGS, model=self._embed_model or self.model_name)
        if not texts:
            raise ProviderError(
                "AI_PROVIDER_INVALID_REQUEST",
                "Au moins un texte est requis pour le calcul d'embeddings.",
            )
        vectors = await self.embed_documents(texts)
        dimensions = len(vectors[0]) if vectors else 0
        if dimensions <= 0 or any(len(vec) != dimensions for vec in vectors):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Dimensions de vecteurs d'embedding incohérentes retournées par Ollama.",
            )
        digest = await self._resolve_embedding_digest()
        return EmbeddingResult(
            provider=self.provider_name,
            model=self._embed_model,
            model_digest=digest,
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
        user_msg = f"Étiquettes autorisées : {', '.join(labels)}\n\nTexte :\n{text}"
        parsed = await self.generate_structured(
            _OllamaClassificationEnvelope,
            sys_prompt,
            [Message(role="user", content=user_msg)],
        )
        if parsed.label not in labels:
            raise StructuredOutputValidationError(
                raw_output=parsed.model_dump_json(),
                validation_error=f"Classification label '{parsed.label}' not in allowed labels {labels}.",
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

    async def _resolve_embedding_digest(self) -> str | None:
        try:
            body = await self._get_json("/api/tags", timeout=self._health_timeout)
        except (ProviderTimeoutError, ProviderUnavailableError, ProviderError):
            return None
        models_raw = body.get("models")
        if not isinstance(models_raw, list):
            return None
        candidates = {self._embed_model}
        if ":" not in self._embed_model:
            candidates.add(f"{self._embed_model}:latest")
        for entry in models_raw:
            if not isinstance(entry, dict):
                continue
            name = entry.get("name")
            digest = entry.get("digest")
            if isinstance(name, str) and name in candidates and isinstance(digest, str) and digest:
                return digest
        return None

    async def health_check(self) -> ProviderHealth:
        try:
            body = await self._get_json("/api/tags", timeout=self._health_timeout)
        except (ProviderTimeoutError, ProviderUnavailableError, ProviderError):
            return ProviderHealth(
                healthy=False,
                provider=self.provider_name,
                model=self.model_name,
                is_mock=False,
                locality=self.locality,
                capabilities=sorted(self._capabilities, key=lambda c: c.value),
                detail="Runtime local Ollama inaccessible.",
            )

        models_raw = body.get("models")
        installed: set[str] = set()
        if isinstance(models_raw, list):
            for entry in models_raw:
                if isinstance(entry, dict) and isinstance(entry.get("name"), str):
                    installed.add(entry["name"])

        missing: list[str] = []
        if self._model and not self._model_present(self._model, installed):
            missing.append("generation_model")
        if self._embed_model and not self._model_present(self._embed_model, installed):
            missing.append("embedding_model")

        if missing:
            return ProviderHealth(
                healthy=False,
                provider=self.provider_name,
                model=self.model_name,
                is_mock=False,
                locality=self.locality,
                capabilities=sorted(self._capabilities, key=lambda c: c.value),
                detail="Un ou plusieurs modèles configurés sont absents du runtime local.",
            )

        return ProviderHealth(
            healthy=True,
            provider=self.provider_name,
            model=self.model_name,
            is_mock=False,
            locality=self.locality,
            capabilities=sorted(self._capabilities, key=lambda c: c.value),
            detail="Runtime local Ollama opérationnel.",
        )

    def _build_chat_payload(
        self,
        *,
        system: str,
        messages: list[Message],
        options: GenerateOptions | None,
        json_schema: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        opts = options or GenerateOptions()
        chat_messages = [{"role": "system", "content": system}] + [
            {"role": m.role, "content": m.content} for m in messages
        ]
        runtime_options: dict[str, Any] = {"temperature": opts.temperature}
        if opts.max_tokens is not None:
            runtime_options["num_predict"] = opts.max_tokens
        payload: dict[str, Any] = {
            "model": self._model,
            "stream": False,
            "messages": chat_messages,
            "options": runtime_options,
        }
        if json_schema is not None:
            payload["format"] = json_schema
        return payload

    def _extract_message_content(self, body: dict[str, Any]) -> str:
        message = body.get("message")
        if not isinstance(message, dict):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse de génération invalide du fournisseur local.",
            )
        content = message.get("content")
        if not isinstance(content, str):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse de génération invalide du fournisseur local.",
            )
        return content

    def _model_present(self, configured: str, installed: set[str]) -> bool:
        if configured in installed:
            return True
        return ":" not in configured and f"{configured}:latest" in installed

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
                    json=payload,
                    timeout=timeout,
                )
            else:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    response = await client.post(f"{self._base_url}{path}", json=payload)
        except httpx.TimeoutException as exc:
            raise ProviderTimeoutError() from exc
        except httpx.HTTPError as exc:
            raise ProviderUnavailableError() from exc

        if response.status_code == 429:
            raise ProviderRateLimitError(
                retry_after_seconds=parse_retry_after_header(response.headers.get("Retry-After"))
            )
        if response.status_code >= 500:
            raise ProviderUnavailableError()
        if response.status_code >= 400:
            raise ProviderError(
                "AI_PROVIDER_REQUEST_FAILED",
                f"Le fournisseur local a refusé la requête (HTTP {response.status_code}).",
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse JSON invalide ou malformée du fournisseur local.",
            ) from exc
        if not isinstance(data, dict):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse JSON inattendue du fournisseur local.",
            )
        return data

    async def _get_json(self, path: str, *, timeout: float) -> dict[str, Any]:
        try:
            if self._client is not None:
                response = await self._client.get(f"{self._base_url}{path}", timeout=timeout)
            else:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    response = await client.get(f"{self._base_url}{path}")
        except httpx.TimeoutException as exc:
            raise ProviderTimeoutError() from exc
        except httpx.HTTPError as exc:
            raise ProviderUnavailableError() from exc

        if response.status_code == 429:
            raise ProviderRateLimitError(
                retry_after_seconds=parse_retry_after_header(response.headers.get("Retry-After"))
            )
        if response.status_code >= 400:
            raise ProviderUnavailableError()
        try:
            data = response.json()
        except ValueError as exc:
            raise ProviderUnavailableError() from exc
        if not isinstance(data, dict):
            raise ProviderUnavailableError()
        return data
