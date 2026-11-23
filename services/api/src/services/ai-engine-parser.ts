import { parsedDocumentSchema, type ParsedDocument } from "@ipa/contracts";
import { AppError } from "../http/errors.js";
import type { SourceParser } from "../ports/source-parser.js";

/** HTTP adapter to the Python engine — synchronous call with a hard timeout. */
export function createHttpSourceParser(baseUrl: string, timeoutMs: number): SourceParser {
  return {
    async parse({ filename, bytes, maxPages }): Promise<ParsedDocument> {
      try {
        const params = new URLSearchParams({ filename });
        if (maxPages !== undefined) {
          params.set("max_pages", String(maxPages));
        }
        const response = await fetch(`${baseUrl}/parse?${params.toString()}`, {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: bytes,
          signal: AbortSignal.timeout(timeoutMs),
        });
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
          throw new AppError(502, "INTERNAL_ERROR", "Le moteur d'extraction a refusé le document.");
        }
        return parsedDocumentSchema.parse(await response.json());
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError(502, "INTERNAL_ERROR", "Le moteur d'extraction est indisponible.");
      }
    },
  };
}
