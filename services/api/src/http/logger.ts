import pino, { type DestinationStream, type Logger, type LoggerOptions } from "pino";
import { scrubSecretsInString } from "../domain/secret-scanner.js";

const MAX_ERROR_MESSAGE_LENGTH = 500;
const MAX_CAUSE_MESSAGE_LENGTH = 200;
const MAX_STACK_LINES = 8;

const REDACTED_LEAF_KEYS: readonly string[] = [
  // Generic credential & header fields
  "password",
  "passwordHash",
  "token",
  "apiKey",
  "api_key",
  "secret",
  "authorization",
  "Authorization",
  "cookie",
  "Cookie",
  "setCookie",
  "databaseUrl",
  "redisUrl",
  // Database, Redis, session & seed secrets (env.ts / .env.example)
  "DATABASE_URL",
  "MIGRATION_DATABASE_URL",
  "API_DATABASE_URL",
  "WORKER_DATABASE_URL",
  "POSTGRES_PASSWORD",
  "POSTGRES_API_PASSWORD",
  "POSTGRES_WORKER_PASSWORD",
  "SEED_FORMATEUR_PASSWORD",
  "SESSION_SECRET",
  "REDIS_URL",
  "REDIS_PASSWORD",
  // AI provider API keys (.env.example)
  "OPENROUTER_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "VLLM_API_KEY",
];

function expandDepthRedactionPaths(keys: readonly string[]): string[] {
  const paths: string[] = [];
  for (const key of keys) {
    paths.push(key, `*.${key}`, `*.*.${key}`);
  }
  return paths;
}

/**
 * Expanded Pino redaction paths (ADR-09 Decision 3 §3.7, Post-Ticket-08 H1).
 * Covers cookies (including response `set-cookie`), auth headers, credentials,
 * tokens, API keys, secrets, DB/Redis URLs, and C2 runtime passwords across
 * top-level objects and nested objects up to depth 2.
 */
export const PINO_REDACT_PATHS: string[] = [
  ...expandDepthRedactionPaths(REDACTED_LEAF_KEYS),
  // Response/request cookie header keys containing hyphens (fast-redact bracket syntax)
  '["set-cookie"]',
  '*.["set-cookie"]',
  '*.*.["set-cookie"]',
  '["Set-Cookie"]',
  '*.["Set-Cookie"]',
  '*.*.["Set-Cookie"]',
  // Structured HTTP request/response header paths
  "req.headers.cookie",
  "req.headers.Cookie",
  "req.headers.authorization",
  "req.headers.Authorization",
  'res.headers["set-cookie"]',
  'res.headers["Set-Cookie"]',
  "*.headers.cookie",
  "*.headers.Cookie",
  "*.headers.authorization",
  "*.headers.Authorization",
  '*.headers["set-cookie"]',
  '*.headers["Set-Cookie"]',
  "*.*.headers.cookie",
  "*.*.headers.Cookie",
  "*.*.headers.authorization",
  "*.*.headers.Authorization",
  '*.*.headers["set-cookie"]',
  '*.*.headers["Set-Cookie"]',
];

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, maxLength)}…[truncated]`;
}

function boundAndScrub(value: string, maxLength: number): string {
  return truncateText(scrubSecretsInString(value), maxLength);
}

function scrubStack(stack: string | undefined): string | undefined {
  if (!stack) {
    return undefined;
  }
  // Scrub full stack before splitting lines so multi-line secrets (e.g. PEM keys) never leak across lines.
  const scrubbed = scrubSecretsInString(stack);
  const lines = scrubbed.split(/\r?\n/).slice(0, MAX_STACK_LINES);
  return lines.map((line) => truncateText(line, MAX_ERROR_MESSAGE_LENGTH)).join("\n");
}

export interface SafeSerializedError {
  type: string;
  name: string;
  message: string;
  code?: string;
  status?: number;
  stack?: string;
  cause?: {
    name: string;
    message: string;
    code?: string;
  };
}

/**
 * Safe Pino `err` serializer (ADR-09 Decision 3 §3.7).
 *
 * Strictly extracts bounded, scrubbed error metadata and NEVER recursively dumps
 * arbitrary provider/network `Error.cause` objects, HTTP headers, cookies, API keys,
 * request/response payloads, or `AppError.logContext`.
 */
export function safeErrSerializer(err: unknown): SafeSerializedError {
  if (err instanceof Error) {
    const rawRecord = err as unknown as Record<string, unknown>;
    const serialized: SafeSerializedError = {
      type: err.constructor?.name || "Error",
      name: boundAndScrub(err.name || "Error", 120),
      message: boundAndScrub(err.message || "", MAX_ERROR_MESSAGE_LENGTH),
    };

    if (typeof rawRecord.code === "string" || typeof rawRecord.code === "number") {
      serialized.code = boundAndScrub(String(rawRecord.code), 80);
    }

    if (typeof rawRecord.status === "number" && Number.isInteger(rawRecord.status)) {
      serialized.status = rawRecord.status;
    }

    const cleanedStack = scrubStack(err.stack);
    if (cleanedStack) {
      serialized.stack = cleanedStack;
    }

    // Bounded depth-1 cause summary only — never serialize raw HTTP/provider objects
    const cause = rawRecord.cause;
    if (cause instanceof Error) {
      const causeRecord = cause as unknown as Record<string, unknown>;
      const safeCause: SafeSerializedError["cause"] = {
        name: boundAndScrub(cause.name || "Error", 120),
        message: boundAndScrub(cause.message || "", MAX_CAUSE_MESSAGE_LENGTH),
      };
      if (typeof causeRecord.code === "string" || typeof causeRecord.code === "number") {
        safeCause.code = boundAndScrub(String(causeRecord.code), 80);
      }
      serialized.cause = safeCause;
    } else if (typeof cause === "string" && cause.trim().length > 0) {
      serialized.cause = {
        name: "CauseString",
        message: boundAndScrub(cause, MAX_CAUSE_MESSAGE_LENGTH),
      };
    }

    return serialized;
  }

  if (typeof err === "string") {
    return {
      type: "string",
      name: "NonErrorThrown",
      message: boundAndScrub(err, MAX_ERROR_MESSAGE_LENGTH),
    };
  }

  return {
    type: typeof err,
    name: "NonErrorThrown",
    message: "[REDACTED_NON_ERROR_VALUE]",
  };
}

export function buildAppLoggerOptions(level: string): LoggerOptions {
  return {
    level,
    redact: {
      paths: PINO_REDACT_PATHS,
      censor: "[REDACTED]",
    },
    serializers: {
      err: safeErrSerializer,
      error: safeErrSerializer,
    },
  };
}

export function createAppLogger(level: string, destination?: DestinationStream): Logger {
  const options = buildAppLoggerOptions(level);
  return destination ? pino(options, destination) : pino(options);
}
