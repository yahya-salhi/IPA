import hashlib
import json
import re
import unicodedata
from typing import Any, TypeVar

from pydantic import BaseModel, ValidationError

from .base import (
    EmbeddingResult,
    GenerateOptions,
    Message,
    ProviderHealth,
    StructuredOutputValidationError,
)

ModelT = TypeVar("ModelT", bound=BaseModel)

MOCK_MODEL_ID = "mock-deterministic-v1"
MOCK_EMBEDDING_MODEL_ID = "mock-feature-hash-128-v1"
MOCK_EMBEDDING_DIMENSIONS = 128

_FRENCH_STOPWORDS: frozenset[str] = frozenset(
    {
        "le",
        "la",
        "les",
        "de",
        "du",
        "des",
        "un",
        "une",
        "et",
        "ou",
        "en",
        "au",
        "aux",
        "a",
        "pour",
        "par",
        "sur",
        "dans",
        "avec",
        "est",
        "sont",
        "ce",
        "cette",
        "ces",
        "qui",
        "que",
        "ne",
        "pas",
        "plus",
        "se",
        "sa",
        "son",
        "ses",
        "d",
        "l",
    }
)
_TOKEN_RE = re.compile(r"[a-z0-9]+(?:[._-][a-z0-9]+)*")
_CODE_TOKEN_RE = re.compile(r"^(?=.*[a-z])(?=.*\d)[a-z0-9._-]+$")


def _normalize_for_hashing(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return stripped.lower()


def _signed_feature_hash_vector(text: str, dimensions: int = MOCK_EMBEDDING_DIMENSIONS) -> list[float]:
    """Deterministic 128-dim signed feature-hashing vector (word + char-trigram).

    IMPORTANT: Intended exclusively for deterministic offline retrieval-mechanics
    testing — NEVER a substitute for real semantic embedding quality evaluation.
    """
    acc = [0.0] * dimensions
    normalized = _normalize_for_hashing(text)
    tokens = _TOKEN_RE.findall(normalized)

    for token in tokens:
        if len(token) < 2 or token in _FRENCH_STOPWORDS:
            continue
        weight = 2.0 if _CODE_TOKEN_RE.match(token) else 1.2
        _accumulate_feature(acc, f"w:{token}", weight, dimensions)
        if len(token) >= 3:
            padded = f"<{token}>"
            for idx in range(len(padded) - 2):
                _accumulate_feature(acc, f"g:{padded[idx : idx + 3]}", 0.35, dimensions)

    norm = sum(v * v for v in acc) ** 0.5
    if norm == 0.0:
        digest = hashlib.sha256(text.encode("utf-8")).digest()
        for idx in range(dimensions):
            byte_val = digest[idx % len(digest)]
            acc[idx] = 1.0 if (byte_val & 1) == 0 else -1.0
        norm = sum(v * v for v in acc) ** 0.5 or 1.0

    return [round(v / norm, 6) for v in acc]


def _accumulate_feature(acc: list[float], feature: str, weight: float, dimensions: int) -> None:
    digest = hashlib.sha256(feature.encode("utf-8")).digest()
    bucket = int.from_bytes(digest[:4], "big") % dimensions
    sign = 1.0 if (digest[4] & 1) == 0 else -1.0
    acc[bucket] += sign * weight


class MockProvider:
    """Deterministic offline provider for tests and non-production development.

    Always marks provenance with provider='mock' and is_mock=True so mock
    execution is never mistaken for genuine local-model output.
    """

    def __init__(self) -> None:
        self._repair_attempts: dict[str, int] = {}

    @property
    def provider_name(self) -> str:
        return "mock"

    @property
    def model_name(self) -> str:
        return MOCK_MODEL_ID

    @property
    def embedding_model_name(self) -> str:
        return MOCK_EMBEDDING_MODEL_ID

    @property
    def is_mock(self) -> bool:
        return True

    async def generate_text(
        self,
        system: str,
        messages: list[Message],
        options: GenerateOptions | None = None,
    ) -> str:
        _ = (system, options)
        last_user = next((m.content for m in reversed(messages) if m.role == "user"), "")
        return f"[MOCK] Réponse déterministe générée ({len(last_user)} caractères reçus)."

    async def generate_structured(
        self,
        output_model: type[ModelT],
        system: str,
        messages: list[Message],
        options: GenerateOptions | None = None,
    ) -> ModelT:
        _ = system
        opts = options or GenerateOptions()
        scenario = (opts.mock_scenario or "valid").strip().lower()
        hints = opts.context_hints
        call_key = str(hints.get("run_id") or "default")
        is_repair = bool(hints.get("is_repair", False))

        if scenario == "malformed_then_repaired" and not is_repair:
            count = self._repair_attempts.get(call_key, 0)
            self._repair_attempts[call_key] = count + 1
            raw = '{"schema_version": "1.0", "summary": "incomplet"}'
            raise StructuredOutputValidationError(
                raw_output=raw,
                validation_error="Missing required fields: checked_source_count, findings, source_references",
            )

        if scenario == "malformed_unrecoverable":
            raw = '{"invalid": true}'
            raise StructuredOutputValidationError(
                raw_output=raw,
                validation_error="Unrecoverable schema mismatch in deterministic mock scenario",
            )

        payload = self._build_diagnostic_payload(scenario, hints)
        raw_json = json.dumps(payload, ensure_ascii=False)
        try:
            return output_model.model_validate_json(raw_json)
        except ValidationError as exc:
            raise StructuredOutputValidationError(
                raw_output=raw_json,
                validation_error=str(exc),
            ) from exc

    async def embed_documents(self, texts: list[str]) -> list[list[float]]:
        """Deterministic 128-dim signed feature hashing (offline retrieval mechanics only)."""
        return [_signed_feature_hash_vector(text, MOCK_EMBEDDING_DIMENSIONS) for text in texts]

    async def embed_with_metadata(self, texts: list[str]) -> EmbeddingResult:
        vectors = await self.embed_documents(texts)
        return EmbeddingResult(
            provider=self.provider_name,
            model=self.embedding_model_name,
            model_digest=None,
            dimensions=MOCK_EMBEDDING_DIMENSIONS,
            is_mock=True,
            vectors=vectors,
        )

    async def health_check(self) -> ProviderHealth:
        return ProviderHealth(
            healthy=True,
            provider=self.provider_name,
            model=self.model_name,
            is_mock=True,
            runtime_version="mock-1.0",
            detail="Fournisseur déterministe simulé (développement/tests uniquement).",
        )

    def _build_diagnostic_payload(
        self,
        scenario: str,
        hints: dict[str, Any],
    ) -> dict[str, Any]:
        sources: list[dict[str, Any]] = hints.get("authorized_sources") or []
        first = sources[0] if sources else {}
        first_version_id = str(
            first.get("document_version_id") or "00000000-0000-4000-8000-000000000001"
        )
        first_mime = str(first.get("mime_type") or "application/pdf")
        first_known_locations: list[str] = list(first.get("known_locations") or [])

        valid_ref: dict[str, Any]
        if first_mime == "application/pdf":
            valid_ref = {
                "document_version_id": first_version_id,
                "chunk_id": None,
                "page_number": 1,
                "section": None,
                "claim": "Vérification d'ancrage diagnostique sur la source PDF sélectionnée.",
            }
        else:
            location = first_known_locations[0] if first_known_locations else "Section 1"
            valid_ref = {
                "document_version_id": first_version_id,
                "chunk_id": None,
                "page_number": None,
                "section": location,
                "claim": "Vérification d'ancrage diagnostique sur le repère documentaire sélectionné.",
            }

        missing_ref = {
            "document_version_id": "00000000-0000-4000-8000-000000000000",
            "chunk_id": None,
            "page_number": 1,
            "section": None,
            "claim": "Citation fabriquée vers une version de document inexistante.",
        }

        if scenario == "invalid_citation":
            refs = [missing_ref]
        elif scenario == "mixed_citations":
            refs = [valid_ref, missing_ref]
        elif scenario == "cross_subject_citation":
            foreign_id = str(
                hints.get("foreign_document_version_id")
                or "00000000-0000-4000-8000-000000000099"
            )
            refs = [
                {
                    "document_version_id": foreign_id,
                    "chunk_id": None,
                    "page_number": 1,
                    "section": None,
                    "claim": "Citation hors périmètre pointant vers une autre matière.",
                }
            ]
        elif scenario == "invalid_page_citation":
            refs = [
                {
                    "document_version_id": first_version_id,
                    "chunk_id": None,
                    "page_number": 99999,
                    "section": None,
                    "claim": "Citation avec un numéro de page hors limites.",
                }
            ]
        else:
            refs = [valid_ref]

        return {
            "schema_version": "1.0",
            "summary": (
                "Diagnostic d'infrastructure exécuté via MockProvider "
                "(sortie simulée, non générée par un modèle réel)."
            ),
            "checked_source_count": len(sources),
            "findings": [
                f"{len(sources)} version(s) de document source fournie(s) dans le contexte autorisé."
            ],
            "source_references": refs,
        }
