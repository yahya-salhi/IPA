import { defineConfig } from "vitest/config";

/**
 * Ticket 08 — C3 Layer 2 (ADR-10 Decisions 3, 9, 11 & 12):
 * Real PostgreSQL 17 (`pgvector/pgvector:0.8.0-pg17`) migrations, schema,
 * triggers, privilege/ownership boundaries, concurrency, 4-connection harness,
 * and Hardening Pillars 1–4. Zero Redis, zero external LLM/API calls.
 */
export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    include: [
      "test/curriculum-service.test.ts",
      "test/migration-0009-constraints.test.ts",
      "test/retrieval-pg17-security-concurrency.test.ts",
      "test/migration-0013-constraints.test.ts",
      "test/c2-runtime-privileges.test.ts",
      "test/pillar1-security-posture-audit.test.ts",
      "test/pillar2-arrangement-ab.test.ts",
      "test/pillar3-restore-option-a.test.ts",
      "test/pillar4-gates-1-to-6.test.ts",
      "test/pillar4-gate-7-stage5-rls-learner.test.ts",
      "test/pillar4-populated-upgrade.test.ts",
      "test/plan-stage1-retrieval.test.ts",
    ],
  },
});
