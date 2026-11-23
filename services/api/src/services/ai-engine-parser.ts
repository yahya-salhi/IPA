import { parsedDocumentSchema, type ParsedDocument } from "@ipa/contracts";
import { AppError } from "../http/errors.js";
import type { SourceParser } from "../ports/source-parser.js";

export type ParserFailureCategory =
  "connection_error" | "timeout" | "upstream_rejected" | "invalid_response";

function safeEngineOrigin(baseUrl: string): string {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return "invalid-url";
  }
}

function classifyFetchFailure(error: unknown): "timeout" | "connection_error" {
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return "timeout";
  }
  return "connection_error";
}

/** HTTP adapter to the Python engine — synchronous call with a hard timeout. */
export function createHttpSourceParser(baseUrl: string, timeoutMs: number): SourceParser {
  const engineOrigin = safeEngineOrigin(baseUrl);

  return {
    async parse({ filename, bytes, maxPages }): Promise<ParsedDocument> {
      const params = new URLSearchParams({ filename });
      if (maxPages !== undefined) {
        params.set("max_pages", String(maxPages));
      }

      let response: Response;
      try {
        response = await fetch(`${baseUrl}/parse?${params.toString()}`, {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: bytes,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new AppError(502, "INTERNAL_ERROR", "Le moteur d'extraction est indisponible.", [], {
          cause: error,
          logContext: {
            parserErrorCategory: classifyFetchFailure(error),
            filename,
            timeoutMs,
            engineOrigin,
          },
        });
      }

      if (response.status === 413) {
        throw new AppError(
          413,
          "PAGE_COUNT_EXCEEDED",
          maxPages !== undefined
            ? `Le document dépasse la limite de ${maxPages} pages.`
            : "Le document dépasse la limite de pages autorisée.",
          [],
        );
      }

      if (!response.ok) {
        throw new AppError(
          502,
          "INTERNAL_ERROR",
          "Le moteur d'extraction a refusé le document.",
          [],
          {
            logContext: {
              parserErrorCategory: "upstream_rejected" satisfies ParserFailureCategory,
              upstreamStatus: response.status,
              filename,
              engineOrigin,
            },
          },
        );
      }

      try {
        const raw: unknown = await response.json();
        return parsedDocumentSchema.parse(raw);
      } catch (error) {
        throw new AppError(502, "INTERNAL_ERROR", "Le moteur d'extraction est indisponible.", [], {
          cause: error,
          logContext: {
            parserErrorCategory: "invalid_response" satisfies ParserFailureCategory,
            filename,
            engineOrigin,
          },
        });
      }
    },
  };
}
