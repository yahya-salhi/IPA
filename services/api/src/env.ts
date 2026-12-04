import { z } from "zod";

function booleanEnv(defaultValue: boolean) {
  return z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((raw, ctx): boolean => {
      if (raw === undefined || raw === "") {
        return defaultValue;
      }
      if (typeof raw === "boolean") {
        return raw;
      }
      const normalized = raw.trim().toLowerCase();
      if (normalized === "true" || normalized === "1") {
        return true;
      }
      if (normalized === "false" || normalized === "0") {
        return false;
      }
      ctx.addIssue({
        code: "custom",
        message: "doit être un booléen ('true' ou 'false')",
      });
      return z.NEVER;
    });
}

const maxPagesSchema = z
  .string()
  .regex(/^[1-9]\d*$/, "doit être un entier positif (ex. 200)")
  .transform(Number)
  .refine((value) => Number.isSafeInteger(value), "doit être un entier positif valide (ex. 200)");

const sharedRuntimeFields = {
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(52_428_800),
  STORAGE_ROOT: z.string().min(1).default("storage"),
  // No product default: the centre must choose a page limit (ticket 04 AC19).
  MAX_PAGES: maxPagesSchema,
  AI_ENGINE_URL: z.url().default("http://127.0.0.1:8000"),
  AI_ENGINE_TIMEOUT_MS: z.coerce.number().int().positive().default(180_000),
  // Ticket 06: Redis transport + API-side AI kill switch + bounded worker settings.
  REDIS_URL: z.string().min(1).default("redis://127.0.0.1:6379"),
  AI_ENABLED: booleanEnv(true),
  AI_RUN_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  AI_RUN_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  AI_WORKER_LEASE_MS: z.coerce.number().int().min(1_000).default(60_000),
  AI_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  AI_OUTBOX_POLL_MS: z.coerce.number().int().min(100).default(2_000),
  AI_REAPER_POLL_MS: z.coerce.number().int().min(100).default(5_000),
};

/** Legacy combined schema kept strictly for untouched Ticket 03–07 integration tests. */
const envSchema = z.object({
  ...sharedRuntimeFields,
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.url(),
  SESSION_SECRET: z.string().min(32),
});

/** Strict API runtime env contract (ADR-10 Decision 10 Part 2): API_DATABASE_URL only, zero fallback. */
const apiRuntimeEnvSchema = z.object({
  ...sharedRuntimeFields,
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  API_DATABASE_URL: z.url(),
  SESSION_SECRET: z.string().min(32),
});

/** Strict Worker runtime env contract (ADR-10 Decision 10 Part 2): WORKER_DATABASE_URL only, zero fallback. */
const workerRuntimeEnvSchema = z.object({
  ...sharedRuntimeFields,
  WORKER_DATABASE_URL: z.url(),
});

/** Strict Migration/Seed/Provisioning env contract (ADR-10 Decision 10 Part 2): MIGRATION_DATABASE_URL only. */
const PG_TARGET_DB_REGEX = /^[a-zA-Z_][a-zA-Z0-9_-]{0,62}$/;
const migrationEnvSchema = z.object({
  MIGRATION_DATABASE_URL: z.url(),
  MIGRATION_TARGET_DB: z
    .string()
    .trim()
    .regex(PG_TARGET_DB_REGEX, "nom de base PostgreSQL cible invalide")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  POSTGRES_API_PASSWORD: z.string().optional(),
  POSTGRES_WORKER_PASSWORD: z.string().optional(),
  SEED_FORMATEUR_NAME: z.string().optional(),
  SEED_FORMATEUR_USERNAME: z.string().optional(),
  SEED_FORMATEUR_PASSWORD: z.string().optional(),
});

export type ApiEnv = z.infer<typeof envSchema>;
export type ApiRuntimeEnv = z.infer<typeof apiRuntimeEnvSchema>;
export type WorkerRuntimeEnv = z.infer<typeof workerRuntimeEnvSchema>;
export type MigrationEnv = z.infer<typeof migrationEnvSchema>;

/** Database-URL-free config shape accepted by Express app & routes. */
export type AppConfigEnv = Omit<ApiEnv, "DATABASE_URL">;
/** Database-URL-free config shape accepted by worker services (no SESSION_SECRET or PORT required). */
export type WorkerConfigEnv = Omit<WorkerRuntimeEnv, "WORKER_DATABASE_URL">;

function parseOrThrow<T>(schema: z.ZodType<T>, source: NodeJS.ProcessEnv, label: string): T {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    // Never include raw env values in error messages (ADR-10 Decision 10 Condition 3).
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid ${label} configuration - fix and restart: ${issues}`);
  }
  return parsed.data;
}

/**
 * Legacy loader retained strictly for untouched Ticket 03–07 tests.
 * Production entrypoints MUST use loadApiEnv / loadWorkerEnv / loadMigrationEnv.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): ApiEnv {
  return parseOrThrow(envSchema, source, "environment");
}

export function loadApiEnv(source: NodeJS.ProcessEnv = process.env): ApiRuntimeEnv {
  return parseOrThrow(apiRuntimeEnvSchema, source, "API runtime environment");
}

export function loadWorkerEnv(source: NodeJS.ProcessEnv = process.env): WorkerRuntimeEnv {
  return parseOrThrow(workerRuntimeEnvSchema, source, "Worker runtime environment");
}

export function loadMigrationEnv(source: NodeJS.ProcessEnv = process.env): MigrationEnv {
  return parseOrThrow(migrationEnvSchema, source, "Migration environment");
}
