import { parsedDocumentSchema, type ParsedDocument } from "@ipa/contracts";
import { AppError } from "../http/errors.js";
import type { SourceParser } from "../ports/source-parser.js";

/** HTTP adapter to the Python engine — synchronous call with a hard timeout. */
export function createHttpSourceParser(baseUrl: string, timeoutMs: number): SourceParser {
  return {
    async parse({ filename, bytes }): Promise<ParsedDocument> {
      try {
        const response = await fetch(`${baseUrl}/parse?filename=${encodeURIComponent(filename)}`, {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: bytes,
          signal: AbortSignal.timeout(timeoutMs),
        });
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
