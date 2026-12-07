import pino, { type DestinationStream, type Logger, type LoggerOptions } from "pino";
import { scrubSecretsInString } from "../domain/secret-scanner.js";

const MAX_ERROR_MESSAGE_LENGTH = 500;
const MAX_CAUSE_MESSAGE_LENGTH = 200;
const MAX_STACK_LINES = 8;

/**
 * Expanded Pino redaction paths (ADR-09 Decision 3 §3.7).
 * Covers cookies, auth headers, credentials, tokens, API keys, secrets, DB URLs,
 * and raw provider HTTP payloads across top-level and nested objects.
 */
export const PINO_REDACT_PATHS: string[] = [
  "password",
  "passwordHash",
  "token",
  "apiKey",
  "api_key",
  "secret",
  "authorization",
  "cookie",
  "databaseUrl",
  "DATABASE_URL",
  "API_DATABASE_URL",
  "WORKER_DATABASE_URL",
  "MIGRATE_DATABASE_URL",
  "SESSION_SECRET",
  "req.headers.cookie",
  "req.headers.authorization",
  "*.password",
  "*.passwordHash",
  "*.token",
  "*.apiKey",
  "*.api_key",
  "*.secret",
  "*.authorization",
  "*.cookie",
  "*.databaseUrl",
  "*.headers.authorization",
  "*.headers.cookie",
  "*.*.password",
  "*.*.token",
  "*.*.apiKey",
  "*.*.api_key",
  "*.*.secret",
  "*.*.authorization",
  "*.*.cookie",
];

function boundAndScrub(value: string, maxLength: number): string {
  const scrubbed = scrubSecretsInString(value);
  if (scrubbed.length <= maxLength) {
    return scrubbed;
  }
  return `${scrubbed.slice(0, maxLength)}…[truncated]`;
}

function scrubStack(stack: string | undefined): string | undefined {
  if (!stack) {
    return undefined;
  }
  const lines = stack.split(/\r?\n/).slice(0, MAX_STACK_LINES);
  return lines.map((line) => boundAndScrub(line, MAX_ERROR_MESSAGE_LENGTH)).join("\n");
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
