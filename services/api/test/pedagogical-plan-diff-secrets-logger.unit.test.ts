import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { PedagogicalPlanContent } from "@ipa/contracts";
import {
  assembleCanonicalPlanFromAiOutput,
  type AuthoritativeBaselineObjectiveEntry,
} from "../src/domain/pedagogical-plan-mapper.js";
import {
  AUDIT_DIFF_METADATA_MAX_BYTES,
  AUDIT_STANDARD_METADATA_MAX_BYTES,
  CANONICAL_PLAN_EDITABLE_FIELDS,
  computeCanonicalPlanDiff,
  computeSessionTemplateMetadataDiff,
} from "../src/domain/pedagogical-plan-diff.js";
import {
  scanForHighConfidenceSecrets,
  scrubSecretsInString,
} from "../src/domain/secret-scanner.js";
import { createAppLogger, safeErrSerializer } from "../src/http/logger.js";
import { AppError } from "../src/http/errors.js";
import {
  assertValidAuditEventInput,
  type AuditEventAction,
  type AuditTargetType,
} from "../src/services/audit-service.js";
import type { Stage3PlanCitationVerificationResult } from "../src/domain/citation-verifier.js";

const CURRICULUM_VERSION_ID = "11111111-1111-4111-8111-111111111111";

function makeCanonicalPlan(overrides: Partial<PedagogicalPlanContent> = {}): PedagogicalPlanContent {
  return {
    schemaVersion: "1.0",
    title: "Maintenance préventive d'un poste informatique",
    description: "Plan pédagogique pour les opérations de maintenance préventive en atelier.",
    learnerLevel: "Débutant",
    plannedMinutes: 90,
    deliveryType: "mixed",
    prerequisites: ["Notions de sécurité électrique"],
    learningObjectives: [
      {
        objectiveId: "obj-1",
        statement: "Appliquer la procédure de dépoussiérage sécurisé.",
        classification: "instructor_defined",
        competencyCodes: ["C1"],
        verifiedSourceRefs: [],
      },
    ],
    competencyCodes: ["C1"],
    pedagogicalMethods: [
      {
        methodId: "m-1",
        name: "Démonstration guidée",
        rationale: "Permet de montrer les gestes sécuritaires avant pratique.",
      },
    ],
    activities: [
      {
        order: 1,
        title: "Démonstration sécurité et ouverture boîtier",
        phase: "demonstration",
        durationMinutes: 90,
        description: "Démonstration pas à pas du protocole ESD et nettoyage interne.",
        methodId: "m-1",
        instructorRole: "Démontrer les gestes et contrôler les EPI.",
        learnerActivity: "Observer puis reproduire sous supervision.",
        competencyCodes: ["C1"],
        resourceIds: [],
      },
    ],
    resources: [],
    safetyInstructions: ["Débrancher l'alimentation secteur avant toute intervention."],
    assessmentApproach: {
      summary: "Observation directe des gestes de sécurité.",
      methods: ["practical_observation"],
      evaluationCriteriaCodes: ["CE1"],
      observableEvidence: ["Respect intégral de la procédure de mise hors tension."],
      requiresEvaluationGuideReview: false,
    },
    ...overrides,
  };
}

describe("AI Wire Mapper — assembleCanonicalPlanFromAiOutput (ADR-04 §7.2 & ADR-06 D3)", () => {
  const baselineObjectives = new Map<string, AuthoritativeBaselineObjectiveEntry>([
    [
      "baseline:objective:0",
      {
        baselineRef: "baseline:objective:0",
        baselineKind: "objective",
        origin: "official",
        officialText: "Identifier les pannes matérielles courantes.",
      },
    ],
  ]);

  const validStage3: Stage3PlanCitationVerificationResult = {
    citationCoverage: "cited",
    verifiedChunkCitations: [],
    verifiedBaselineCitations: [
      {
        citationId: "cit-1",
        refKind: "structured_baseline",
        baselineRef: "baseline:objective:0",
        baselineKind: "objective",
        origin: "official",
        curriculumVersionId: CURRICULUM_VERSION_ID,
        entityId: "obj-0",
        sourceReferences: [],
        claimType: "official_requirement",
        targetSection: "objectives",
        claim: "Objectif officiel du programme.",
      },
    ],
    uniqueChunkSourcesToPersist: [],
    rejected: [],
    warnings: [],
  };

  function makeWirePayload(overrides: Record<string, unknown> = {}) {
    return {
      schema_version: "1.0",
      title: "Diagnostic matériel",
      description: "Séance dédiée au diagnostic matériel sur poste informatique.",
      learner_level: "Débutant",
      delivery_type: "theoretical",
      prerequisites: ["Notions de base"],
      learning_objectives: [
        {
          objective_id: "obj-1",
          statement: "Identifier les pannes matérielles courantes.",
          proposed_classification: "official_requirement",
          competency_codes: ["C1"],
          supporting_citation_ids: ["cit-1"],
        },
      ],
      competency_codes: ["C1"],
      pedagogical_methods: [
        {
          method_id: "m-1",
          name: "Exposé",
          rationale: "Structure claire pour introduire le vocabulaire technique.",
        },
      ],
      activities: [
        {
          order: 1,
          title: "Introduction au diagnostic",
          phase: "introduction",
          duration_minutes: 60,
          description: "Présentation des symptômes matériels et méthode d'isolement.",
          method_id: "m-1",
          instructor_role: "Animer la présentation.",
          learner_activity: "Prendre des notes et questionner.",
          competency_codes: ["C1"],
          resource_ids: [],
        },
      ],
      resources: [],
      safety_instructions: [],
      assessment_approach: {
        summary: "Questionnement formatif oral en fin de séance.",
        methods: ["oral_questioning"],
        evaluation_criteria_codes: ["CE1"],
        observable_evidence: ["Réponses exactes au diagnostic rapide."],
      },
      source_references: [
        {
          citation_id: "cit-1",
          ref_kind: "structured_baseline",
          chunk_id: null,
          baseline_ref: "baseline:objective:0",
          claim_type: "official_requirement",
          target_section: "objectives",
          claim: "Objectif officiel du programme.",
        },
      ],
      uncertainties_or_gaps: [],
      ...overrides,
    };
  }

  it("maps valid snake_case AI output into canonical camelCase PedagogicalPlanContent and injects plannedMinutes", () => {
    const res = assembleCanonicalPlanFromAiOutput({
      wireOutput: makeWirePayload(),
      authoritativePlannedMinutes: 60,
      stage3Result: validStage3,
      baselineObjectives,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.content.plannedMinutes).toBe(60);
      expect(res.content.learningObjectives[0]?.classification).toBe("official_requirement");
      expect(res.downgradedObjectives).toEqual([]);
      expect(res.citationLinkedObjectives.get("cit-1")).toEqual(["obj-1"]);
    }
  });

  it("rejects server-owned fields in wire output and catches dangling supporting_citation_ids", () => {
    const forbiddenField = assembleCanonicalPlanFromAiOutput({
      wireOutput: makeWirePayload({ planned_minutes: 120 }),
      authoritativePlannedMinutes: 60,
      stage3Result: validStage3,
      baselineObjectives,
    });
    expect(forbiddenField.ok).toBe(false);
    if (!forbiddenField.ok) {
      expect(forbiddenField.tier1Issues[0]?.code).toBe("CANONICAL_ASSEMBLY_FAILED");
    }

    const danglingCit = assembleCanonicalPlanFromAiOutput({
      wireOutput: makeWirePayload({
        learning_objectives: [
          {
            objective_id: "obj-1",
            statement: "Identifier les pannes matérielles courantes.",
            proposed_classification: "official_requirement",
            competency_codes: ["C1"],
            supporting_citation_ids: ["cit-nonexistent"],
          },
        ],
      }),
      authoritativePlannedMinutes: 60,
      stage3Result: validStage3,
      baselineObjectives,
    });
    expect(danglingCit.ok).toBe(false);
    if (!danglingCit.ok) {
      expect(danglingCit.tier1Issues.map((i) => i.code)).toContain(
        "DANGLING_SUPPORTING_CITATION_ID",
      );
    }
  });
});

describe("Canonical 13-Field Diff & Audit Service Guards (ADR-09 D1)", () => {
  it("computes lexicographically ordered reconstructable diffs and ignores no-op edits", () => {
    expect(CANONICAL_PLAN_EDITABLE_FIELDS).toHaveLength(13);
    expect([...CANONICAL_PLAN_EDITABLE_FIELDS].sort()).toEqual([...CANONICAL_PLAN_EDITABLE_FIELDS]);

    const before = makeCanonicalPlan();
    const noop = computeCanonicalPlanDiff(before, makeCanonicalPlan());
    expect(noop.changedFields).toEqual([]);
    expect(noop.changes).toEqual([]);

    const after = makeCanonicalPlan({
      title: "Maintenance préventive avancée",
      plannedMinutes: 120,
      prerequisites: ["Notions de sécurité électrique", "Lecture schéma carte mère"],
    });
    const diff = computeCanonicalPlanDiff(before, after);
    expect(diff.changedFields).toEqual(["planned_minutes", "prerequisites", "title"]);
    expect(diff.changes.map((c) => c.field)).toEqual(diff.changedFields);
    expect(diff.changes[0]).toEqual({ field: "planned_minutes", before: 90, after: 120 });
    expect(diff.changes[2]).toEqual({
      field: "title",
      before: "Maintenance préventive d'un poste informatique",
      after: "Maintenance préventive avancée",
    });

    const tmplDiff = computeSessionTemplateMetadataDiff(
      {
        code: "S01",
        title: "Séance 1",
        description: null,
        plannedMinutes: 90,
        deliveryType: "mixed",
      },
      {
        code: "S01",
        title: "Séance 1 modifiée",
        description: "Nouvelle description",
        plannedMinutes: 90,
        deliveryType: "practical",
      },
    );
    expect(tmplDiff.changedFields).toEqual(["deliveryType", "description", "title"]);
  });

  it("enforces audit action/target allowlists and 256 KiB / 16 KiB byte ceilings without truncation", () => {
    expect(() =>
      assertValidAuditEventInput({
        actorId: null,
        action: "plan_draft_edited",
        targetType: "session_template_version",
        metadata: { changedFields: ["title"], changes: [{ field: "title", before: "a", after: "b" }] },
      }),
    ).not.toThrow();

    // Unapproved action rejected
    expect(() =>
      assertValidAuditEventInput({
        actorId: null,
        action: "unapproved_custom_action" as AuditEventAction,
        targetType: "session_template_version",
      }),
    ).toThrow(AppError);

    // Unapproved targetType rejected
    expect(() =>
      assertValidAuditEventInput({
        actorId: null,
        action: "plan_approved",
        targetType: "unknown_target" as AuditTargetType,
      }),
    ).toThrow(AppError);

    // 256 KiB ceiling for plan_draft_edited -> 422 AUDIT_METADATA_SIZE_EXCEEDED
    try {
      assertValidAuditEventInput({
        actorId: null,
        action: "plan_draft_edited",
        targetType: "session_template_version",
        metadata: { blob: "x".repeat(AUDIT_DIFF_METADATA_MAX_BYTES + 100) },
      });
      expect.fail("Expected AUDIT_METADATA_SIZE_EXCEEDED");
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      const appErr = err as AppError;
      expect(appErr.status).toBe(422);
      expect(appErr.code).toBe("VALIDATION_FAILED");
      expect(appErr.details[0]?.message).toContain("AUDIT_METADATA_SIZE_EXCEEDED");
    }

    // 16 KiB ceiling for other Ticket 08 events -> 422 AUDIT_METADATA_SIZE_EXCEEDED
    try {
      assertValidAuditEventInput({
        actorId: null,
        action: "plan_approved",
        targetType: "session_template_version",
        metadata: { blob: "y".repeat(AUDIT_STANDARD_METADATA_MAX_BYTES + 100) },
      });
      expect.fail("Expected AUDIT_METADATA_SIZE_EXCEEDED");
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).status).toBe(422);
    }
  });
});

describe("Secret Scanner & Pino Safe Error Serializer (ADR-09 D3 §3.6–§3.7)", () => {
  it("detects high-confidence secrets without echoing secret text and passes clean French pedagogical inputs", () => {
    const clean = scanForHighConfidenceSecrets({
      targetLearnerLevel: "1ère année Maintenance Informatique — niveau débutant",
      localConstraints: "Atelier équipé de 12 postes PC et 6 multimètres numériques.",
      planningNotes: "Insister sur la sécurité ESD et le contrôle visuel des condensateurs.",
    });
    expect(clean.detected).toBe(false);
    expect(clean.findings).toEqual([]);

    const fakeKey = "sk-or-v1-1234567890abcdef1234567890abcdef";
    const fakeDbUrl = "postgresql://ipa_api:superSecretPass99@postgres:5432/ipa";
    const fakeJwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.signatureTokenPayload12345";
    const fakePem = "-----BEGIN PRIVATE KEY-----\nMIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQC";

    const dirty = scanForHighConfidenceSecrets({
      planningNotes: `Ne jamais coller ${fakeKey} ou ${fakeDbUrl}`,
      localConstraints: `Cookie ipa_session=abcdef1234567890 et ${fakeJwt}`,
      extra: fakePem,
    });
    expect(dirty.detected).toBe(true);
    const categories = new Set(dirty.findings.map((f) => f.category));
    expect(categories).toContain("provider_api_key");
    expect(categories).toContain("connection_string_credentials");
    expect(categories).toContain("session_cookie_or_jwt");
    expect(categories).toContain("pem_private_key");

    // NEVER echoes secret values anywhere in findings JSON
    const findingsJson = JSON.stringify(dirty);
    expect(findingsJson).not.toContain(fakeKey);
    expect(findingsJson).not.toContain("superSecretPass99");
    expect(findingsJson).not.toContain(fakeJwt);
    expect(findingsJson).not.toContain("MIIEvAIBADANBgkqhkiG9w0");

    // Scrubbing replaces secret strings cleanly
    const scrubbed = scrubSecretsInString(`Erreur connexion ${fakeDbUrl} avec Authorization: Bearer ${fakeKey}`);
    expect(scrubbed).not.toContain("superSecretPass99");
    expect(scrubbed).not.toContain(fakeKey);
    expect(scrubbed).toContain("[REDACTED_SECRET]");
  });

  it("redacts nested secrets, headers, tokens, and arbitrary Error.cause payloads via createAppLogger + safeErrSerializer", () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(chunk.toString("utf8"));
        cb();
      },
    });

    const logger = createAppLogger("debug", stream);
    const secretApiKey = "sk-ant-secretvalue1234567890abcdef";
    const secretDb = "postgres://ipa_worker:WorkerPass42@db:5432/ipa";

    const nestedProviderCause = Object.assign(new Error(`Upstream 401 with ${secretApiKey}`), {
      code: "ECONNREFUSED",
      config: { headers: { Authorization: `Bearer ${secretApiKey}` } },
      response: { data: { rawPrompt: "CONFIDENTIAL_PROMPT_BODY", apiKey: secretApiKey } },
    });

    const appErr = new AppError(
      502,
      "AI_PROVIDER_UNAVAILABLE",
      `Provider failure while connecting ${secretDb}`,
      [],
      {
        cause: nestedProviderCause,
        logContext: {
          apiKey: secretApiKey,
          token: "tok-secret-9999",
          headers: { cookie: "ipa_session=secretcookievalue123456" },
        },
      },
    );

    const directSerialized = safeErrSerializer(appErr);
    expect(directSerialized.message).not.toContain("WorkerPass42");
    expect(directSerialized.cause?.message).not.toContain(secretApiKey);
    expect("logContext" in directSerialized).toBe(false);
    expect("config" in (directSerialized.cause ?? {})).toBe(false);

    logger.error(
      {
        err: appErr,
        apiKey: secretApiKey,
        nested: { token: "my-secret-token", authorization: `Bearer ${secretApiKey}` },
        req: { headers: { cookie: "ipa_session=abc1234567890", authorization: `Bearer ${secretApiKey}` } },
      },
      "Provider call failed",
    );

    const output = lines.join("\n");
    expect(output).not.toContain(secretApiKey);
    expect(output).not.toContain("WorkerPass42");
    expect(output).not.toContain("my-secret-token");
    expect(output).not.toContain("secretcookievalue123456");
    expect(output).not.toContain("CONFIDENTIAL_PROMPT_BODY");
    expect(output).toContain("[REDACTED]");
    expect(output).toContain("[REDACTED_SECRET]");
  });

  it("H1: redacts top-level, depth-1, depth-2 C2/DB/Redis/provider secrets and response set-cookie headers while preserving non-secret diagnostics", () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(chunk.toString("utf8"));
        cb();
      },
    });

    const logger = createAppLogger("info", stream);
    const syntheticSecrets = {
      DATABASE_URL: "postgresql://ipa_fake:SyntheticDbOwnerPass001@pg-test:5432/ipa_test",
      MIGRATION_DATABASE_URL:
        "postgresql://ipa_fake:SyntheticMigrationPass002@pg-test:5432/ipa_test",
      API_DATABASE_URL: "postgresql://ipa_api_fake:SyntheticApiDbPass003@pg-test:5432/ipa_test",
      WORKER_DATABASE_URL:
        "postgresql://ipa_worker_fake:SyntheticWorkerDbPass004@pg-test:5432/ipa_test",
      POSTGRES_PASSWORD: "SyntheticPgOwnerPassword005!",
      POSTGRES_API_PASSWORD: "SyntheticPgApiPassword006!",
      POSTGRES_WORKER_PASSWORD: "SyntheticPgWorkerPassword007!",
      SEED_FORMATEUR_PASSWORD: "SyntheticSeedFormateurPass008!",
      SESSION_SECRET: "SyntheticSessionSecret009_1234567890abcdef",
      REDIS_URL: "redis://:SyntheticRedisUrlPass010@redis-test:6379",
      REDIS_PASSWORD: "SyntheticRedisPassword011!",
      OPENROUTER_API_KEY: "sk-or-v1-synthetic012abcdef1234567890abcdef",
      OPENAI_API_KEY: "sk-proj-synthetic013abcdef1234567890abcdef",
      ANTHROPIC_API_KEY: "sk-ant-synthetic014abcdef1234567890abcdef",
      GEMINI_API_KEY: "AIzaSySynthetic015GeminiKey1234567890abcd",
      VLLM_API_KEY: "vllm-synthetic016-token-1234567890",
      setCookie: "ipa_session=SyntheticSetCookieToken017; HttpOnly; SameSite=Lax",
    };

    logger.info(
      {
        requestId: "req-h1-diag-001",
        statusCode: 200,
        route: "/api/session-templates",
        ...syntheticSecrets,
        "set-cookie": syntheticSecrets.setCookie,
        env: {
          MIGRATION_DATABASE_URL: syntheticSecrets.MIGRATION_DATABASE_URL,
          API_DATABASE_URL: syntheticSecrets.API_DATABASE_URL,
          WORKER_DATABASE_URL: syntheticSecrets.WORKER_DATABASE_URL,
          POSTGRES_API_PASSWORD: syntheticSecrets.POSTGRES_API_PASSWORD,
          POSTGRES_WORKER_PASSWORD: syntheticSecrets.POSTGRES_WORKER_PASSWORD,
          POSTGRES_PASSWORD: syntheticSecrets.POSTGRES_PASSWORD,
          SEED_FORMATEUR_PASSWORD: syntheticSecrets.SEED_FORMATEUR_PASSWORD,
          SESSION_SECRET: syntheticSecrets.SESSION_SECRET,
          REDIS_URL: syntheticSecrets.REDIS_URL,
          OPENROUTER_API_KEY: syntheticSecrets.OPENROUTER_API_KEY,
          OPENAI_API_KEY: syntheticSecrets.OPENAI_API_KEY,
          ANTHROPIC_API_KEY: syntheticSecrets.ANTHROPIC_API_KEY,
          GEMINI_API_KEY: syntheticSecrets.GEMINI_API_KEY,
          VLLM_API_KEY: syntheticSecrets.VLLM_API_KEY,
          nodeEnv: "test",
        },
        nested: {
          inner: {
            MIGRATION_DATABASE_URL: syntheticSecrets.MIGRATION_DATABASE_URL,
            POSTGRES_API_PASSWORD: syntheticSecrets.POSTGRES_API_PASSWORD,
            POSTGRES_WORKER_PASSWORD: syntheticSecrets.POSTGRES_WORKER_PASSWORD,
            REDIS_URL: syntheticSecrets.REDIS_URL,
            VLLM_API_KEY: syntheticSecrets.VLLM_API_KEY,
            databaseUrl: syntheticSecrets.API_DATABASE_URL,
            diagLabel: "depth2-visible-ok",
          },
          proxy: {
            headers: {
              "set-cookie": [syntheticSecrets.setCookie],
              "Set-Cookie": syntheticSecrets.setCookie,
              authorization: "Bearer SyntheticNestedAuthToken018",
              Authorization: "Bearer SyntheticNestedAuthToken019",
              cookie: "ipa_session=SyntheticNestedCookie020",
              "content-type": "application/json",
            },
          },
        },
        res: {
          statusCode: 201,
          headers: {
            "set-cookie": [syntheticSecrets.setCookie],
            "Set-Cookie": syntheticSecrets.setCookie,
            "content-type": "application/json; charset=utf-8",
          },
        },
      },
      "H1 structured redaction check",
    );

    expect(lines).toHaveLength(1);
    const rawLine = lines[0]!;
    const h1LogSchema = z.object({
      requestId: z.string(),
      statusCode: z.number(),
      route: z.string(),
      DATABASE_URL: z.string(),
      MIGRATION_DATABASE_URL: z.string(),
      API_DATABASE_URL: z.string(),
      WORKER_DATABASE_URL: z.string(),
      POSTGRES_PASSWORD: z.string(),
      POSTGRES_API_PASSWORD: z.string(),
      POSTGRES_WORKER_PASSWORD: z.string(),
      SEED_FORMATEUR_PASSWORD: z.string(),
      SESSION_SECRET: z.string(),
      REDIS_URL: z.string(),
      REDIS_PASSWORD: z.string(),
      OPENROUTER_API_KEY: z.string(),
      OPENAI_API_KEY: z.string(),
      ANTHROPIC_API_KEY: z.string(),
      GEMINI_API_KEY: z.string(),
      VLLM_API_KEY: z.string(),
      setCookie: z.string(),
      "set-cookie": z.string(),
      env: z.object({
        MIGRATION_DATABASE_URL: z.string(),
        API_DATABASE_URL: z.string(),
        WORKER_DATABASE_URL: z.string(),
        POSTGRES_API_PASSWORD: z.string(),
        POSTGRES_WORKER_PASSWORD: z.string(),
        POSTGRES_PASSWORD: z.string(),
        SEED_FORMATEUR_PASSWORD: z.string(),
        SESSION_SECRET: z.string(),
        REDIS_URL: z.string(),
        OPENROUTER_API_KEY: z.string(),
        OPENAI_API_KEY: z.string(),
        ANTHROPIC_API_KEY: z.string(),
        GEMINI_API_KEY: z.string(),
        VLLM_API_KEY: z.string(),
        nodeEnv: z.string(),
      }),
      nested: z.object({
        inner: z.object({
          MIGRATION_DATABASE_URL: z.string(),
          POSTGRES_API_PASSWORD: z.string(),
          POSTGRES_WORKER_PASSWORD: z.string(),
          REDIS_URL: z.string(),
          VLLM_API_KEY: z.string(),
          databaseUrl: z.string(),
          diagLabel: z.string(),
        }),
        proxy: z.object({
          headers: z.object({
            "set-cookie": z.string(),
            "Set-Cookie": z.string(),
            authorization: z.string(),
            Authorization: z.string(),
            cookie: z.string(),
            "content-type": z.string(),
          }),
        }),
      }),
      res: z.object({
        statusCode: z.number(),
        headers: z.object({
          "set-cookie": z.string(),
          "Set-Cookie": z.string(),
          "content-type": z.string(),
        }),
      }),
    });
    const parsed = h1LogSchema.parse(JSON.parse(rawLine));

    // Top-level secret keys redacted
    expect(parsed.DATABASE_URL).toBe("[REDACTED]");
    expect(parsed.MIGRATION_DATABASE_URL).toBe("[REDACTED]");
    expect(parsed.API_DATABASE_URL).toBe("[REDACTED]");
    expect(parsed.WORKER_DATABASE_URL).toBe("[REDACTED]");
    expect(parsed.POSTGRES_PASSWORD).toBe("[REDACTED]");
    expect(parsed.POSTGRES_API_PASSWORD).toBe("[REDACTED]");
    expect(parsed.POSTGRES_WORKER_PASSWORD).toBe("[REDACTED]");
    expect(parsed.SEED_FORMATEUR_PASSWORD).toBe("[REDACTED]");
    expect(parsed.SESSION_SECRET).toBe("[REDACTED]");
    expect(parsed.REDIS_URL).toBe("[REDACTED]");
    expect(parsed.REDIS_PASSWORD).toBe("[REDACTED]");
    expect(parsed.OPENROUTER_API_KEY).toBe("[REDACTED]");
    expect(parsed.OPENAI_API_KEY).toBe("[REDACTED]");
    expect(parsed.ANTHROPIC_API_KEY).toBe("[REDACTED]");
    expect(parsed.GEMINI_API_KEY).toBe("[REDACTED]");
    expect(parsed.VLLM_API_KEY).toBe("[REDACTED]");
    expect(parsed.setCookie).toBe("[REDACTED]");
    expect(parsed["set-cookie"]).toBe("[REDACTED]");

    // Depth-1 & depth-2 nested secret keys redacted
    expect(parsed.env.MIGRATION_DATABASE_URL).toBe("[REDACTED]");
    expect(parsed.env.API_DATABASE_URL).toBe("[REDACTED]");
    expect(parsed.env.WORKER_DATABASE_URL).toBe("[REDACTED]");
    expect(parsed.env.POSTGRES_API_PASSWORD).toBe("[REDACTED]");
    expect(parsed.env.POSTGRES_WORKER_PASSWORD).toBe("[REDACTED]");
    expect(parsed.env.POSTGRES_PASSWORD).toBe("[REDACTED]");
    expect(parsed.env.SEED_FORMATEUR_PASSWORD).toBe("[REDACTED]");
    expect(parsed.env.SESSION_SECRET).toBe("[REDACTED]");
    expect(parsed.env.REDIS_URL).toBe("[REDACTED]");
    expect(parsed.env.OPENROUTER_API_KEY).toBe("[REDACTED]");
    expect(parsed.env.OPENAI_API_KEY).toBe("[REDACTED]");
    expect(parsed.env.ANTHROPIC_API_KEY).toBe("[REDACTED]");
    expect(parsed.env.GEMINI_API_KEY).toBe("[REDACTED]");
    expect(parsed.env.VLLM_API_KEY).toBe("[REDACTED]");

    expect(parsed.nested.inner.MIGRATION_DATABASE_URL).toBe("[REDACTED]");
    expect(parsed.nested.inner.POSTGRES_API_PASSWORD).toBe("[REDACTED]");
    expect(parsed.nested.inner.POSTGRES_WORKER_PASSWORD).toBe("[REDACTED]");
    expect(parsed.nested.inner.REDIS_URL).toBe("[REDACTED]");
    expect(parsed.nested.inner.VLLM_API_KEY).toBe("[REDACTED]");
    expect(parsed.nested.inner.databaseUrl).toBe("[REDACTED]");
    expect(parsed.nested.proxy.headers["set-cookie"]).toBe("[REDACTED]");
    expect(parsed.nested.proxy.headers["Set-Cookie"]).toBe("[REDACTED]");
    expect(parsed.nested.proxy.headers.authorization).toBe("[REDACTED]");
    expect(parsed.nested.proxy.headers.Authorization).toBe("[REDACTED]");
    expect(parsed.nested.proxy.headers.cookie).toBe("[REDACTED]");

    expect(parsed.res.headers["set-cookie"]).toBe("[REDACTED]");
    expect(parsed.res.headers["Set-Cookie"]).toBe("[REDACTED]");

    // Negative assertions: ordinary non-secret diagnostic fields remain intact
    expect(parsed.requestId).toBe("req-h1-diag-001");
    expect(parsed.statusCode).toBe(200);
    expect(parsed.route).toBe("/api/session-templates");
    expect(parsed.env.nodeEnv).toBe("test");
    expect(parsed.nested.inner.diagLabel).toBe("depth2-visible-ok");
    expect(parsed.nested.proxy.headers["content-type"]).toBe("application/json");
    expect(parsed.res.statusCode).toBe(201);
    expect(parsed.res.headers["content-type"]).toBe("application/json; charset=utf-8");

    // Zero raw secret substrings anywhere in serialized output
    for (const secretFragment of [
      "SyntheticDbOwnerPass001",
      "SyntheticMigrationPass002",
      "SyntheticApiDbPass003",
      "SyntheticWorkerDbPass004",
      "SyntheticPgOwnerPassword005!",
      "SyntheticPgApiPassword006!",
      "SyntheticPgWorkerPassword007!",
      "SyntheticSeedFormateurPass008!",
      "SyntheticSessionSecret009",
      "SyntheticRedisUrlPass010",
      "SyntheticRedisPassword011!",
      "sk-or-v1-synthetic012",
      "sk-proj-synthetic013",
      "sk-ant-synthetic014",
      "AIzaSySynthetic015",
      "vllm-synthetic016",
      "SyntheticSetCookieToken017",
      "SyntheticNestedAuthToken018",
      "SyntheticNestedAuthToken019",
      "SyntheticNestedCookie020",
    ]) {
      expect(rawLine).not.toContain(secretFragment);
    }
  });

  it("H1: scanner and safeErrSerializer detect & scrub MIGRATION_DATABASE_URL, C2 passwords, password-only Redis URLs, quoted secrets, and full multi-line PEM keys without false positives", () => {
    const fakeMigrationAssign =
      "MIGRATION_DATABASE_URL=postgresql://ipa_fake:FakeMigPass111@pg-test:5432/ipa";
    const fakeApiPassAssign = 'POSTGRES_API_PASSWORD="Fake Api Pass 222 With Spaces"';
    const fakeWorkerPassAssign = "POSTGRES_WORKER_PASSWORD=FakeWorkerPass333!";
    const fakeSeedPassAssign = "SEED_FORMATEUR_PASSWORD=FakeSeedPass444!";
    const fakeVllmAssign = "VLLM_API_KEY=vllm_fake_key_555666777";
    const fakeRedisPassOnlyUrl = "redis://:FakeRedisOnlyPass666@redis-test:6379/0";
    const fakeFullPem = [
      "-----BEGIN PRIVATE KEY-----",
      "MIIEvFakePemBodyLineOne777777777777777777777777",
      "MIIEvFakePemBodyLineTwo888888888888888888888888",
      "-----END PRIVATE KEY-----",
    ].join("\n");

    const scanRes = scanForHighConfidenceSecrets({
      a: fakeMigrationAssign,
      b: fakeApiPassAssign,
      c: fakeWorkerPassAssign,
      d: fakeSeedPassAssign,
      e: fakeVllmAssign,
      f: fakeRedisPassOnlyUrl,
      g: fakeFullPem,
    });
    expect(scanRes.detected).toBe(true);
    const fields = new Set(scanRes.findings.map((f) => f.fieldPath));
    expect(fields).toEqual(new Set(["a", "b", "c", "d", "e", "f", "g"]));
    expect(JSON.stringify(scanRes)).not.toContain("FakeMigPass111");
    expect(JSON.stringify(scanRes)).not.toContain("Fake Api Pass 222");
    expect(JSON.stringify(scanRes)).not.toContain("FakeWorkerPass333");
    expect(JSON.stringify(scanRes)).not.toContain("FakeRedisOnlyPass666");
    expect(JSON.stringify(scanRes)).not.toContain("MIIEvFakePemBodyLineOne777");

    // Negative assertion: credential-free Redis URL and normal French text produce zero findings
    const cleanRes = scanForHighConfidenceSecrets({
      redisHint: "Service local joignable sur redis://redis:6379 en mode hors ligne.",
      note: "Prévoir 6 postes PC et un contrôle des câbles réseau.",
    });
    expect(cleanRes.detected).toBe(false);
    expect(cleanRes.findings).toEqual([]);

    // Error + cause + stack scrubbing covers all newly added patterns and multi-line PEM bodies
    const causeErr = new Error(
      `Cause detail ${fakeWorkerPassAssign} and ${fakeRedisPassOnlyUrl} and ${fakeVllmAssign}`,
    );
    const outerErr = new Error(
      `Bootstrap failed: ${fakeMigrationAssign} ${fakeApiPassAssign} ${fakeSeedPassAssign}\n${fakeFullPem}`,
      { cause: causeErr },
    );

    const serialized = safeErrSerializer(outerErr);
    const serializedJson = JSON.stringify(serialized);
    for (const secretFragment of [
      "FakeMigPass111",
      "Fake Api Pass 222",
      "With Spaces",
      "FakeWorkerPass333",
      "FakeSeedPass444",
      "vllm_fake_key_555666777",
      "FakeRedisOnlyPass666",
      "MIIEvFakePemBodyLineOne777",
      "MIIEvFakePemBodyLineTwo888",
    ]) {
      expect(serializedJson).not.toContain(secretFragment);
    }
    expect(serialized.message).toContain("Bootstrap failed:");
    expect(serialized.cause?.message).toContain("Cause detail");
    expect(scrubSecretsInString(fakeFullPem)).toBe("[REDACTED_SECRET]");
  });
});
