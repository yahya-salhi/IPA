import type { ErrorDetail } from "@ipa/contracts";
import type { RequestHandler } from "express";
import type { ZodType } from "zod";
import { validationError } from "./errors.js";

export interface ValidationSchemas {
  body?: ZodType;
  params?: ZodType;
  query?: ZodType;
}

/**
 * Validation at the boundary (code-standards §5): every body, query and param
 * passes a Zod schema before any logic runs; parsed values replace the raw
 * request fields, failures return the standard envelope with field details.
 */
export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req, _res, next) => {
    const details: ErrorDetail[] = [];
    const parsed: Partial<Record<"body" | "params" | "query", unknown>> = {};

    for (const key of ["body", "params", "query"] as const) {
      const schema = schemas[key];
      if (!schema) {
        continue;
      }
      const result = schema.safeParse(req[key]);
      if (result.success) {
        parsed[key] = result.data;
      } else {
        for (const issue of result.error.issues) {
          details.push({
            field: issue.path.map(String).join(".") || "(root)",
            message: issue.message,
          });
        }
      }
    }

    if (details.length > 0) {
      next(validationError(details));
      return;
    }

    // Express 5 exposes req.query through a read-only getter — parsed values go
    // to req.validated instead of overwriting the raw request fields.
    req.validated = parsed;
    next();
  };
}
