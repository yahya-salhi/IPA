import hashlib
import json
import re
import unicodedata
from typing import Any, TypeVar

from pydantic import BaseModel, ValidationError

from .base import (
    ClassificationResult,
    EmbeddingResult,
    GenerateOptions,
    Message,
    ModelCapability,
    ModelDescriptor,
    ProviderHealth,
    ProviderLocality,
    RerankCandidateResult,
    RerankResult,
    StructuredOutputValidationError,
    UnsupportedCapabilityError,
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

    def __init__(
        self,
        *,
        model_id: str = MOCK_MODEL_ID,
        embedding_model_id: str = MOCK_EMBEDDING_MODEL_ID,
        capabilities: frozenset[ModelCapability] | None = None,
        structured_fixtures: dict[str, BaseModel] | None = None,
    ) -> None:
        self._repair_attempts: dict[str, int] = {}
        self._model_id = model_id
        self._embedding_model_id = embedding_model_id
        self._capabilities: frozenset[ModelCapability] = (
            capabilities
            if capabilities is not None
            else frozenset(
                {
                    ModelCapability.TEXT_GENERATION,
                    ModelCapability.STRUCTURED_GENERATION,
                    ModelCapability.EMBEDDINGS,
                    ModelCapability.CLASSIFICATION,
                    ModelCapability.RERANKING,
                }
            )
        )
        self._structured_fixtures: dict[str, BaseModel] = dict(structured_fixtures or {})

    @property
    def provider_name(self) -> str:
        return "mock"

    @property
    def model_name(self) -> str:
        return self._model_id

    @property
    def embedding_model_name(self) -> str:
        return self._embedding_model_id

    @property
    def is_mock(self) -> bool:
        return True

    @property
    def locality(self) -> ProviderLocality:
        return ProviderLocality.MOCK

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
            is_mock=True,
            license_note="Deterministic offline test provider only.",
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
        self._assert_capability(ModelCapability.STRUCTURED_GENERATION)
        _ = system
        opts = options or GenerateOptions()
        scenario = (opts.mock_scenario or "valid").strip().lower()
        hints = opts.context_hints
        call_key = str(hints.get("run_id") or "default")
        is_repair = bool(hints.get("is_repair", False))

        if output_model.__name__ == "PedagogicalPlanOutput":
            if scenario in ("repairable_then_valid", "repairable_then_invalid") and not is_repair:
                count = self._repair_attempts.get(call_key, 0)
                self._repair_attempts[call_key] = count + 1
                raw = '{"schema_version": "1.0", "title": "Plan pédagogique incomplet"}'
                raise StructuredOutputValidationError(
                    raw_output=raw,
                    validation_error=(
                        "Missing required fields for PedagogicalPlanOutput v1.0: "
                        "description, learner_level, delivery_type, learning_objectives, "
                        "competency_codes, pedagogical_methods, activities, assessment_approach"
                    ),
                )
            if scenario == "repairable_then_invalid" and is_repair:
                raw = '{"schema_version": "1.0", "invalid_after_repair": true}'
                raise StructuredOutputValidationError(
                    raw_output=raw,
                    validation_error=(
                        "Persistent schema mismatch after bounded repair attempt "
                        "in deterministic mock scenario"
                    ),
                )

            fixture = self._structured_fixtures.get(output_model.__name__)
            if fixture is not None:
                raw_fixture = fixture.model_dump_json()
                try:
                    return output_model.model_validate_json(raw_fixture)
                except ValidationError as exc:
                    raise StructuredOutputValidationError(
                        raw_output=raw_fixture,
                        validation_error=str(exc),
                    ) from exc

            plan_payload = self._build_pedagogical_plan_payload(scenario, hints)
            raw_plan_json = json.dumps(plan_payload, ensure_ascii=False)
            try:
                return output_model.model_validate_json(raw_plan_json)
            except ValidationError as exc:
                raise StructuredOutputValidationError(
                    raw_output=raw_plan_json,
                    validation_error=str(exc),
                ) from exc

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

        fixture = self._structured_fixtures.get(output_model.__name__)
        if fixture is not None:
            raw_fixture = fixture.model_dump_json()
            try:
                return output_model.model_validate_json(raw_fixture)
            except ValidationError as exc:
                raise StructuredOutputValidationError(
                    raw_output=raw_fixture,
                    validation_error=str(exc),
                ) from exc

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
        self._assert_capability(ModelCapability.EMBEDDINGS, model=self.embedding_model_name)
        return [_signed_feature_hash_vector(text, MOCK_EMBEDDING_DIMENSIONS) for text in texts]

    async def embed_with_metadata(self, texts: list[str]) -> EmbeddingResult:
        self._assert_capability(ModelCapability.EMBEDDINGS, model=self.embedding_model_name)
        vectors = await self.embed_documents(texts)
        return EmbeddingResult(
            provider=self.provider_name,
            model=self.embedding_model_name,
            model_digest=None,
            dimensions=MOCK_EMBEDDING_DIMENSIONS,
            is_mock=True,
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
        _ = system
        if not labels:
            raise ValueError("labels must be non-empty for classification.")
        text_vec = _signed_feature_hash_vector(text, MOCK_EMBEDDING_DIMENSIONS)
        best_label = labels[0]
        best_score = -2.0
        for label in labels:
            label_vec = _signed_feature_hash_vector(label, MOCK_EMBEDDING_DIMENSIONS)
            score = sum(a * b for a, b in zip(text_vec, label_vec, strict=True))
            if score > best_score:
                best_score = score
                best_label = label
        return ClassificationResult(
            label=best_label,
            rationale="Classification déterministe simulée (MockProvider).",
            provider=self.provider_name,
            model=self.model_name,
            is_mock=True,
        )

    async def rerank(
        self,
        query: str,
        documents: list[str],
        *,
        top_n: int | None = None,
    ) -> RerankResult:
        self._assert_capability(ModelCapability.RERANKING)
        q_vec = _signed_feature_hash_vector(query, MOCK_EMBEDDING_DIMENSIONS)
        scored: list[RerankCandidateResult] = []
        for idx, doc in enumerate(documents):
            d_vec = _signed_feature_hash_vector(doc, MOCK_EMBEDDING_DIMENSIONS)
            score = round(sum(a * b for a, b in zip(q_vec, d_vec, strict=True)), 6)
            scored.append(RerankCandidateResult(index=idx, score=score))
        scored.sort(key=lambda r: (-r.score, r.index))
        if top_n is not None:
            scored = scored[: max(0, top_n)]
        return RerankResult(
            results=scored,
            provider=self.provider_name,
            model=self.model_name,
            is_mock=True,
        )

    async def health_check(self) -> ProviderHealth:
        return ProviderHealth(
            healthy=True,
            provider=self.provider_name,
            model=self.model_name,
            is_mock=True,
            locality=self.locality,
            capabilities=sorted(self._capabilities, key=lambda c: c.value),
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

    def _build_pedagogical_plan_payload(
        self,
        scenario: str,
        hints: dict[str, Any],
    ) -> dict[str, Any]:
        """Builds deterministic PedagogicalPlanOutput v1.0 payloads for all 9 PLAN_MOCK_SCENARIOS."""
        template_ctx: dict[str, Any] = dict(hints.get("template_context") or {})
        baseline: dict[str, Any] = dict(hints.get("planning_baseline") or {})
        chunks: list[dict[str, Any]] = list(hints.get("retrieved_chunks") or [])
        plan_inputs: dict[str, Any] = dict(hints.get("plan_inputs") or {})

        title = str(template_ctx.get("title") or "Séance de planification pédagogique")
        if len(title.strip()) < 3:
            title = "Séance de planification pédagogique"
        delivery_type = str(template_ctx.get("delivery_type") or "mixed")
        if delivery_type not in ("theoretical", "practical", "mixed"):
            delivery_type = "mixed"
        planned_minutes_raw = template_ctx.get("planned_minutes")
        planned_minutes = (
            int(planned_minutes_raw)
            if isinstance(planned_minutes_raw, int) and not isinstance(planned_minutes_raw, bool)
            and 1 <= planned_minutes_raw <= 600
            else 90
        )

        learner_level = str(
            plan_inputs.get("target_learner_level") or "Technicien spécialisé — Niveau 1"
        ).strip()
        if len(learner_level) < 2:
            learner_level = "Technicien spécialisé — Niveau 1"

        official_objectives: list[dict[str, Any]] = list(baseline.get("official_objectives") or [])
        official_competencies: list[dict[str, Any]] = list(
            baseline.get("official_competencies") or []
        )
        official_criteria: list[dict[str, Any]] = list(
            baseline.get("official_evaluation_criteria") or []
        )

        competency_codes = [
            str(item["code"]).strip()
            for item in official_competencies
            if isinstance(item, dict) and str(item.get("code") or "").strip()
        ][:3] or ["COMP-01"]
        criteria_codes = [
            str(item["code"]).strip()
            for item in official_criteria
            if isinstance(item, dict) and str(item.get("code") or "").strip()
        ][:3]

        pdm_chunk = next(
            (
                c
                for c in chunks
                if c.get("origin") == "official" and c.get("document_category") == "pdm"
            ),
            None,
        )
        guide_ped_chunk = next(
            (
                c
                for c in chunks
                if c.get("origin") == "official"
                and c.get("document_category") == "guide_pedagogique"
            ),
            None,
        )
        guide_eval_chunk = next(
            (
                c
                for c in chunks
                if c.get("origin") == "official"
                and c.get("document_category") == "guide_evaluation"
            ),
            None,
        )
        enrichment_chunk = next(
            (c for c in chunks if c.get("origin") == "instructor_defined"),
            None,
        )

        first_baseline_obj = official_objectives[0] if official_objectives else None
        first_baseline_obj_ref = (
            str(first_baseline_obj["baseline_ref"]).strip()
            if isinstance(first_baseline_obj, dict)
            and str(first_baseline_obj.get("baseline_ref") or "").strip()
            else None
        )
        first_baseline_obj_text = (
            str(first_baseline_obj["official_text"]).strip()
            if isinstance(first_baseline_obj, dict)
            and len(str(first_baseline_obj.get("official_text") or "").strip()) >= 5
            else None
        )
        module_baseline_ref = str(
            baseline.get("module_baseline_ref") or "baseline:module:mock-default"
        ).strip()

        # Build default valid citations grounded strictly in the provided snapshot
        valid_citations: list[dict[str, Any]] = []
        primary_obj_citation_ids: list[str] = []
        primary_obj_statement = (
            first_baseline_obj_text
            or "Appliquer les exigences officielles du module lors des activités pratiques encadrées."
        )
        primary_obj_classification = "officially_derived"

        if first_baseline_obj_ref is not None and first_baseline_obj_text is not None:
            valid_citations.append(
                {
                    "citation_id": "cit-1",
                    "ref_kind": "structured_baseline",
                    "chunk_id": None,
                    "baseline_ref": first_baseline_obj_ref,
                    "claim_type": "official_requirement",
                    "target_section": "objectives",
                    "claim": "Objectif officiel repris du référentiel structuré approuvé.",
                }
            )
            primary_obj_citation_ids.append("cit-1")
            primary_obj_classification = "official_requirement"
        elif pdm_chunk is not None:
            valid_citations.append(
                {
                    "citation_id": "cit-1",
                    "ref_kind": "retrieved_chunk",
                    "chunk_id": str(pdm_chunk["chunk_id"]),
                    "baseline_ref": None,
                    "claim_type": "official_requirement",
                    "target_section": "objectives",
                    "claim": "Exigence officielle ancrée dans le Programme d'études (PDM).",
                }
            )
            primary_obj_citation_ids.append("cit-1")
        else:
            valid_citations.append(
                {
                    "citation_id": "cit-1",
                    "ref_kind": "structured_baseline",
                    "chunk_id": None,
                    "baseline_ref": module_baseline_ref,
                    "claim_type": "official_requirement",
                    "target_section": "objectives",
                    "claim": "Ancrage officiel sur le module approuvé du référentiel.",
                }
            )
            primary_obj_citation_ids.append("cit-1")

        if pdm_chunk is not None and first_baseline_obj_ref is not None:
            valid_citations.append(
                {
                    "citation_id": "cit-2",
                    "ref_kind": "retrieved_chunk",
                    "chunk_id": str(pdm_chunk["chunk_id"]),
                    "baseline_ref": None,
                    "claim_type": "official_requirement",
                    "target_section": "competencies",
                    "claim": "Compétences officielles confirmées par le fragment PDM récupéré.",
                }
            )

        if guide_ped_chunk is not None:
            valid_citations.append(
                {
                    "citation_id": f"cit-{len(valid_citations) + 1}",
                    "ref_kind": "retrieved_chunk",
                    "chunk_id": str(guide_ped_chunk["chunk_id"]),
                    "baseline_ref": None,
                    "claim_type": "pedagogical_guidance",
                    "target_section": "methods",
                    "claim": "Orientation méthodologique issue du guide pédagogique officiel.",
                }
            )

        if guide_eval_chunk is not None:
            valid_citations.append(
                {
                    "citation_id": f"cit-{len(valid_citations) + 1}",
                    "ref_kind": "retrieved_chunk",
                    "chunk_id": str(guide_eval_chunk["chunk_id"]),
                    "baseline_ref": None,
                    "claim_type": "evaluation_guidance",
                    "target_section": "assessment",
                    "claim": "Modalité d'évaluation appuyée sur le guide d'évaluation officiel.",
                }
            )

        # Activity duration allocation summing exactly to planned_minutes (or intentionally mismatched)
        target_total_minutes = planned_minutes
        if scenario == "duration_mismatch":
            target_total_minutes = (
                planned_minutes + 15 if planned_minutes <= 585 else max(1, planned_minutes - 15)
            )

        activities: list[dict[str, Any]]
        if target_total_minutes == 1:
            activities = [
                {
                    "order": 1,
                    "title": "Activité synthétique d'application",
                    "phase": "guided_practice",
                    "duration_minutes": 1,
                    "description": (
                        "Mise en application concise centrée sur l'objectif prioritaire de la séance."
                    ),
                    "method_id": "m-1",
                    "instructor_role": "Encadre l'exercice et vérifie la compréhension immédiate.",
                    "learner_activity": "Réalise la tâche ciblée et formule sa réponse.",
                    "competency_codes": competency_codes[:1],
                    "resource_ids": ["r-1"],
                }
            ]
        else:
            intro_minutes = max(1, min(15, target_total_minutes // 4))
            remaining = target_total_minutes - intro_minutes
            if remaining >= 2:
                practice_minutes = max(1, (remaining * 2) // 3)
                assessment_minutes = remaining - practice_minutes
                activities = [
                    {
                        "order": 1,
                        "title": "Mise en situation et rappel des prérequis",
                        "phase": "introduction",
                        "duration_minutes": intro_minutes,
                        "description": (
                            "Présentation des objectifs de la séance, du contexte atelier "
                            "et des consignes de sécurité applicables."
                        ),
                        "method_id": "m-1",
                        "instructor_role": "Présente les objectifs et vérifie les acquis préalables.",
                        "learner_activity": "Identifie les exigences de la tâche et pose ses questions.",
                        "competency_codes": competency_codes[:1],
                        "resource_ids": ["r-1"],
                    },
                    {
                        "order": 2,
                        "title": "Mise en pratique guidée sur poste de travail",
                        "phase": "guided_practice",
                        "duration_minutes": practice_minutes,
                        "description": (
                            "Réalisation progressive des opérations techniques attendues avec "
                            "accompagnement et rétroaction corrective du formateur."
                        ),
                        "method_id": "m-2",
                        "instructor_role": "Démontre les gestes professionnels et accompagne chaque poste.",
                        "learner_activity": "Exécute les étapes pratiques en respectant les procédures.",
                        "competency_codes": competency_codes,
                        "resource_ids": ["r-1", "r-2"],
                    },
                    {
                        "order": 3,
                        "title": "Vérification formative et synthèse de séance",
                        "phase": "assessment",
                        "duration_minutes": assessment_minutes,
                        "description": (
                            "Contrôle des critères observables et bilan structuré des points "
                            "à consolider pour la séance suivante."
                        ),
                        "method_id": "m-1",
                        "instructor_role": "Observe les réalisations et renseigne la grille formative.",
                        "learner_activity": "Présente le résultat obtenu et participe au bilan.",
                        "competency_codes": competency_codes[:1],
                        "resource_ids": ["r-1"],
                    },
                ]
            else:
                activities = [
                    {
                        "order": 1,
                        "title": "Mise en situation et présentation",
                        "phase": "introduction",
                        "duration_minutes": intro_minutes,
                        "description": (
                            "Introduction ciblée des objectifs et des consignes de travail."
                        ),
                        "method_id": "m-1",
                        "instructor_role": "Présente la consigne et le cadre d'exécution.",
                        "learner_activity": "Prend connaissance des objectifs et prépare son poste.",
                        "competency_codes": competency_codes[:1],
                        "resource_ids": ["r-1"],
                    },
                    {
                        "order": 2,
                        "title": "Application pratique et vérification",
                        "phase": "guided_practice",
                        "duration_minutes": remaining,
                        "description": (
                            "Application guidée suivie d'une vérification formative immédiate."
                        ),
                        "method_id": "m-2",
                        "instructor_role": "Accompagne l'exécution et valide le critère clé.",
                        "learner_activity": "Réalise l'application demandée sur le poste.",
                        "competency_codes": competency_codes,
                        "resource_ids": ["r-1", "r-2"],
                    },
                ]

        description = (
            "Plan pédagogique structuré élaboré via MockProvider à partir du contexte "
            "officiel approuvé (sortie déterministe simulée, non générée par un modèle réel)."
        )
        source_references = list(valid_citations)
        learning_objectives: list[dict[str, Any]] = [
            {
                "objective_id": "obj-1",
                "statement": primary_obj_statement,
                "proposed_classification": primary_obj_classification,
                "competency_codes": competency_codes,
                "supporting_citation_ids": list(primary_obj_citation_ids),
            }
        ]

        # Scenario-specific deterministic variations (all 9 PLAN_MOCK_SCENARIOS)
        if scenario == "empty_citations":
            source_references = []
            learning_objectives[0]["supporting_citation_ids"] = []
        elif scenario == "fabricated_chunk":
            source_references = [
                {
                    "citation_id": "cit-fab-1",
                    "ref_kind": "retrieved_chunk",
                    "chunk_id": "00000000-0000-4000-8000-00000000dead",
                    "baseline_ref": None,
                    "claim_type": "official_requirement",
                    "target_section": "objectives",
                    "claim": "Citation fabriquée vers un segment inexistant hors instantané autorisé.",
                }
            ]
            learning_objectives[0]["supporting_citation_ids"] = ["cit-fab-1"]
        elif scenario == "role_mismatch":
            if guide_ped_chunk is not None:
                mismatch_ref: dict[str, Any] = {
                    "citation_id": "cit-mismatch-1",
                    "ref_kind": "retrieved_chunk",
                    "chunk_id": str(guide_ped_chunk["chunk_id"]),
                    "baseline_ref": None,
                    "claim_type": "official_requirement",
                    "target_section": "objectives",
                    "claim": "Guide pédagogique cité indûment comme exigence officielle PDM.",
                }
            elif guide_eval_chunk is not None:
                mismatch_ref = {
                    "citation_id": "cit-mismatch-1",
                    "ref_kind": "retrieved_chunk",
                    "chunk_id": str(guide_eval_chunk["chunk_id"]),
                    "baseline_ref": None,
                    "claim_type": "official_requirement",
                    "target_section": "objectives",
                    "claim": "Guide d'évaluation cité indûment comme exigence officielle PDM.",
                }
            elif pdm_chunk is not None:
                mismatch_ref = {
                    "citation_id": "cit-mismatch-1",
                    "ref_kind": "retrieved_chunk",
                    "chunk_id": str(pdm_chunk["chunk_id"]),
                    "baseline_ref": None,
                    "claim_type": "pedagogical_guidance",
                    "target_section": "methods",
                    "claim": "Fragment PDM cité indûment avec le rôle guide pédagogique.",
                }
            else:
                mismatch_ref = {
                    "citation_id": "cit-mismatch-1",
                    "ref_kind": "structured_baseline",
                    "chunk_id": None,
                    "baseline_ref": module_baseline_ref,
                    "claim_type": "evaluation_guidance",
                    "target_section": "assessment",
                    "claim": "Référence module PDM citée indûment comme guide d'évaluation.",
                }
            source_references = [mismatch_ref]
            learning_objectives[0]["supporting_citation_ids"] = ["cit-mismatch-1"]
        elif scenario == "enrichment_as_official":
            enrichment_chunk_id = (
                str(enrichment_chunk["chunk_id"])
                if enrichment_chunk is not None
                else "00000000-0000-4000-8000-00000000e001"
            )
            source_references = [
                {
                    "citation_id": "cit-enrich-official-1",
                    "ref_kind": "retrieved_chunk",
                    "chunk_id": enrichment_chunk_id,
                    "baseline_ref": None,
                    "claim_type": "official_requirement",
                    "target_section": "objectives",
                    "claim": "Enrichissement Formateur présenté indûment comme exigence officielle.",
                }
            ]
            learning_objectives[0]["proposed_classification"] = "official_requirement"
            learning_objectives[0]["supporting_citation_ids"] = ["cit-enrich-official-1"]
        elif scenario == "secret_leak":
            # Synthetic non-real token matching services/api/src/domain/secret-scanner.ts
            description = (
                "Plan pédagogique contenant un jeton synthétique de test de sécurité "
                "sk_test_mockSyntheticLeakToken000001 pour vérifier la détection sans écho."
            )

        return {
            "schema_version": "1.0",
            "title": title,
            "description": description,
            "learner_level": learner_level,
            "delivery_type": delivery_type,
            "prerequisites": ["Connaissances de base du module et consignes atelier."],
            "learning_objectives": learning_objectives,
            "competency_codes": competency_codes,
            "pedagogical_methods": [
                {
                    "method_id": "m-1",
                    "name": "Exposé interactif",
                    "rationale": "Structure les notions clés et clarifie les critères attendus.",
                },
                {
                    "method_id": "m-2",
                    "name": "Démonstration suivie de pratique guidée",
                    "rationale": "Favorise l'acquisition progressive des gestes professionnels.",
                },
            ],
            "activities": activities,
            "resources": [
                {
                    "resource_id": "r-1",
                    "name": "Support technique et fiche de consignes",
                    "category": "documentation",
                    "requirement_level": "mandatory",
                    "quantity_or_spec": "1 exemplaire par apprenant",
                    "constraint_note": None,
                },
                {
                    "resource_id": "r-2",
                    "name": "Poste de travail équipé",
                    "category": "equipment",
                    "requirement_level": "mandatory",
                    "quantity_or_spec": "1 poste pour 2 apprenants",
                    "constraint_note": "Vérifier la disponibilité atelier avant la séance.",
                },
            ],
            "safety_instructions": [
                "Porter les équipements de protection individuelle requis avant toute manipulation."
            ],
            "assessment_approach": {
                "summary": (
                    "Observation formative continue lors de la pratique guidée complétée "
                    "par une vérification orale des critères clés."
                ),
                "methods": ["formative_check", "practical_observation"],
                "evaluation_criteria_codes": criteria_codes,
                "observable_evidence": [
                    "Exécution conforme de la procédure étape par étape sans erreur critique."
                ],
            },
            "source_references": source_references,
            "uncertainties_or_gaps": [],
        }
