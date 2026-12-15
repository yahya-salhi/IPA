import { defineConfig } from "vitest/config";

/**
 * Ticket 08 — C3 Layer 3 (ADR-10 Decisions 3, 9, 11 & 12):
 * Real PostgreSQL 17 (`pgvector/pgvector:0.8.0-pg17`) + real Redis 7 (`redis:7-alpine`),
 * MockProvider exclusively, covering API/Worker E2E workflows, auth/IDOR,
 * auth-before-JSON middleware, outbox/job recovery, and Pino redaction.
 * Zero external LLM/API calls and zero provider API keys.
 */
export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    include: [
      "test/auth.test.ts",
      "test/authorization.test.ts",
      "test/subjects.test.ts",
      "test/curriculum-upload.test.ts",
      "test/curriculum-extraction.test.ts",
      "test/amendments-version-progression.test.ts",
      "test/ai-run-infrastructure.test.ts",
      "test/bullmq-transport.test.ts",
      "test/grounded-retrieval-e2e.test.ts",
      "test/middleware-auth-before-json.test.ts",
      "test/curriculum-hierarchy.test.ts",
      "test/session-template-rereview-marker.test.ts",
      "test/session-templates-api.test.ts",
      "test/plan-worker-pipeline.test.ts",
      "test/plan-worker-killswitch-and-adversarial.test.ts",
      "test/pedagogical-plan-e2e-and-pino-redaction.test.ts",
    ],
  },
});
