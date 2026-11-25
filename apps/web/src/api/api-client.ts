import { errorEnvelopeSchema, type ErrorDetail, type ErrorCode } from "@ipa/contracts";

/**
 * Base URL of the Express API. Empty string = same origin: the Vite dev proxy
 * serves /api in development, the compose nginx proxy in production — the
 * session cookie therefore stays first-party and httpOnly.
 */
const API_BASE: string = import.meta.env.VITE_API_URL ?? "";

/**
 * Typed failure for every non-2xx response and network error. The message and
 * details come from the API's standard error envelope — French, actionable,
 * and free of internal paths or credentials.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly requestId: string;
  readonly details: ErrorDetail[];

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    requestId: string,
    details: ErrorDetail[] = [],
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

async function toApiError(response: Response): Promise<ApiError> {
  try {
    const raw: unknown = await response.json();
    const envelope = errorEnvelopeSchema.parse(raw);
    return new ApiError(
      response.status,
      envelope.error.code,
      envelope.error.message,
      envelope.error.request_id,
      envelope.error.details,
    );
  } catch {
    // Envelope missing or malformed — keep the answer generic, never leak internals.
    return new ApiError(
      response.status,
      "INTERNAL_ERROR",
      "Une erreur inattendue est survenue. Réessayez.",
      "unknown",
    );
  }
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
}

async function executeFetch(path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(
      0,
      "INTERNAL_ERROR",
      "Impossible de joindre le serveur. Vérifiez votre connexion au réseau local puis réessayez.",
      "unknown",
    );
  }

  if (!response.ok) {
    throw await toApiError(response);
  }
  return response;
}

/**
 * Single fetch wrapper for every API call. Returns the parsed JSON body as
 * `unknown`; call sites validate it with the shared contracts schemas, which
 * keeps types honest end to end. `204` resolves to `undefined`.
 */
export async function apiFetch(path: string, options: ApiRequestOptions = {}): Promise<unknown> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const response = await executeFetch(path, {
    method: options.method ?? "GET",
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (response.status === 204) {
    return undefined;
  }
  return response.json();
}

/** Uploads a raw file payload for binary source endpoints (PDF/DOCX/XLSX). */
export async function apiUpload(path: string, file: Blob, contentType: string): Promise<unknown> {
  const response = await executeFetch(path, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body: file,
  });
  return response.json();
}
