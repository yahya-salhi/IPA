import type { ErrorCode, ErrorDetail, ErrorEnvelope } from "@ipa/contracts";
import type { NextFunction, Request, Response } from "express";

export interface AppErrorOptions {
  cause?: unknown;
  logContext?: Record<string, unknown>;
}

/**
 * Application error carrying everything the central error middleware needs —
 * nothing internal (paths, credentials, stack) ever reaches the envelope.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details: ErrorDetail[];
  readonly logContext?: Record<string, unknown>;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    details: ErrorDetail[] = [],
    options?: AppErrorOptions,
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.logContext = options?.logContext;
  }
}

export const unauthenticatedError = (
  message = "Authentification requise. Connectez-vous puis réessayez.",
): AppError => new AppError(401, "UNAUTHENTICATED", message);

/** 403 never differs between "missing" and "not yours" — no existence leak. */
export const forbiddenError = (): AppError =>
  new AppError(403, "RESOURCE_NOT_ACCESSIBLE", "Accès non autorisé à cette ressource.");

export const notFoundError = (): AppError =>
  new AppError(404, "NOT_FOUND", "Ressource introuvable.");

export const conflictError = (message: string): AppError => new AppError(409, "CONFLICT", message);

export const validationError = (details: ErrorDetail[]): AppError =>
  new AppError(
    400,
    "VALIDATION_FAILED",
    "Données invalides - vérifiez les champs indiqués.",
    details,
  );

export function errorEnvelope(
  code: ErrorCode,
  requestId: string,
  message: string,
  details: ErrorDetail[],
): ErrorEnvelope {
  return { error: { code, message, request_id: requestId, details } };
}

export function errorMiddleware(): (
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
) => void {
  return (err, req, res, _next) => {
    const requestId = req.id ?? "unknown";
    if (err instanceof AppError) {
      const logPayload = err.logContext ? { err, ...err.logContext } : { err };
      if (err.status >= 500) {
        req.log?.error(logPayload, `request failed: ${err.code}`);
      } else {
        req.log?.warn(logPayload, `request rejected: ${err.code}`);
      }
      res.status(err.status).json(errorEnvelope(err.code, requestId, err.message, err.details));
      return;
    }
    if (
      typeof err === "object" &&
      err !== null &&
      "type" in err &&
      (err as { type?: unknown }).type === "entity.too.large"
    ) {
      res
        .status(413)
        .json(
          errorEnvelope(
            "UPLOAD_TOO_LARGE",
            requestId,
            "Le fichier dépasse la taille autorisée.",
            [],
          ),
        );
      return;
    }
    if (
      typeof err === "object" &&
      err !== null &&
      "type" in err &&
      (err as { type?: unknown }).type === "entity.parse.failed"
    ) {
      res
        .status(400)
        .json(
          errorEnvelope("VALIDATION_FAILED", requestId, "Corps de requête invalide (JSON).", []),
        );
      return;
    }
    req.log?.error({ err }, "unhandled error");
    res
      .status(500)
      .json(errorEnvelope("INTERNAL_ERROR", requestId, "Une erreur interne est survenue.", []));
  };
}
