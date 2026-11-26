import { createHash } from "node:crypto";
import type {
  AmendmentKind,
  ChunkElementKind,
  ChunkOrigin,
  ChunkSourceKind,
  ContentVisibility,
  ParsedDocument,
  ParsedElement,
  SourceCategory,
} from "@ipa/contracts";

export interface DraftSourceChunk {
  origin: ChunkOrigin;
  sourceKind: ChunkSourceKind;
  documentVersionId: string | null;
  documentCategory: SourceCategory | null;
  amendmentId: string | null;
  amendmentKind: AmendmentKind | null;
  pinnedCurriculumVersionId: string | null;
  visibility: ContentVisibility;
  chunkIndex: number;
  elementKind: ChunkElementKind;
  pageNumber: number | null;
  section: string | null;
  location: string;
  content: string;
  contentSha256: string;
  /** Strictly non-authoritative descriptive metadata — never used for authorization. */
  metadataJson: Record<string, unknown>;
}

export interface ChunkingOptions {
  maxChars?: number;
  overlapChars?: number;
}

const DEFAULT_MAX_CHARS = 900;
const DEFAULT_OVERLAP_CHARS = 120;
const PDF_PAGE_LOCATION_RE = /\bpage\s+(\d+)\b/i;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeWhitespace(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractPdfPageNumber(location: string, isPdf: boolean): number | null {
  if (!isPdf) return null;
  const match = PDF_PAGE_LOCATION_RE.exec(location);
  if (!match?.[1]) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
}

function formatHeadingPath(headingPath: readonly string[]): string | null {
  const cleaned = headingPath.map((h) => h.trim()).filter((h) => h.length > 0);
  return cleaned.length > 0 ? cleaned.join(" > ") : null;
}

function splitTextDeterministically(
  text: string,
  maxChars: number,
  overlapChars: number,
): string[] {
  const normalized = normalizeWhitespace(text);
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const segments: string[] = [];
  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  let current = "";
  const flushCurrent = (): void => {
    const trimmed = current.trim();
    if (trimmed.length > 0) {
      segments.push(trimmed);
    }
    current = "";
  };

  for (const para of paragraphs) {
    if (para.length <= maxChars) {
      const candidate = current ? `${current}\n\n${para}` : para;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        flushCurrent();
        current = para;
      }
      continue;
    }

    // Oversized paragraph: split cleanly on sentence boundaries, then words.
    flushCurrent();
    const sentences = para
      .split(/(?<=[.!?;:])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    let sentenceBuf = "";
    for (const sentence of sentences) {
      if (sentence.length <= maxChars) {
        const candidate = sentenceBuf ? `${sentenceBuf} ${sentence}` : sentence;
        if (candidate.length <= maxChars) {
          sentenceBuf = candidate;
        } else {
          if (sentenceBuf) segments.push(sentenceBuf);
          const tail =
            overlapChars > 0 && sentenceBuf.length > overlapChars
              ? sentenceBuf.slice(-overlapChars).trim()
              : "";
          sentenceBuf = tail && tail.length + 1 + sentence.length <= maxChars
            ? `${tail} ${sentence}`
            : sentence;
        }
        continue;
      }

      if (sentenceBuf) {
        segments.push(sentenceBuf);
        sentenceBuf = "";
      }

      // Hard fallback on word boundaries for very long run-on lines.
      const words = sentence.split(/\s+/);
      let wordBuf = "";
      for (const word of words) {
        if (word.length > maxChars) {
          if (wordBuf) {
            segments.push(wordBuf);
            wordBuf = "";
          }
          for (let offset = 0; offset < word.length; offset += maxChars) {
            segments.push(word.slice(offset, offset + maxChars));
          }
          continue;
        }
        const candidate = wordBuf ? `${wordBuf} ${word}` : word;
        if (candidate.length <= maxChars) {
          wordBuf = candidate;
        } else {
          if (wordBuf) segments.push(wordBuf);
          wordBuf = word;
        }
      }
      if (wordBuf) segments.push(wordBuf);
    }
    if (sentenceBuf) segments.push(sentenceBuf);
  }

  flushCurrent();
  return segments;
}

function serializeTableChunks(element: ParsedElement, maxChars: number): string[] {
  const rows = element.table;
  if (!rows || rows.length === 0) {
    return splitTextDeterministically(element.text, maxChars, 0);
  }
  const formattedRows = rows
    .map((row) =>
      row
        .map((cell) => cell.replace(/\s+/g, " ").trim())
        .join(" | ")
        .trim(),
    )
    .filter((line) => line.length > 0);
  if (formattedRows.length === 0) {
    return splitTextDeterministically(element.text, maxChars, 0);
  }

  const header = formattedRows[0] ?? "";
  const chunks: string[] = [];
  let buf = header;

  for (let i = 1; i < formattedRows.length; i += 1) {
    const line = formattedRows[i]!;
    const candidate = `${buf}\n${line}`;
    if (candidate.length <= maxChars) {
      buf = candidate;
    } else {
      if (buf.trim().length > 0) chunks.push(buf.trim());
      buf = header && header.length + 1 + line.length <= maxChars ? `${header}\n${line}` : line;
    }
  }
  if (buf.trim().length > 0) chunks.push(buf.trim());
  return chunks;
}

/**
 * Deterministic structural chunker for parsed official curriculum documents
 * (Programme d'études [pdm], Guide Pédagogique, Guide d'Évaluation).
 * Preserves exact provenance (documentVersionId, documentCategory, page/section/location)
 * and enforces official Formateur-only default visibility (Spec4 §3.1).
 */
export function chunkOfficialParsedDocument(
  input: {
    documentVersionId: string;
    documentCategory: SourceCategory;
    originalFilename: string;
    parsed: ParsedDocument;
  },
  options?: ChunkingOptions,
): DraftSourceChunk[] {
  const maxChars = Math.max(200, options?.maxChars ?? DEFAULT_MAX_CHARS);
  const overlapChars = Math.min(
    Math.floor(maxChars / 3),
    Math.max(0, options?.overlapChars ?? DEFAULT_OVERLAP_CHARS),
  );
  const isPdf = input.parsed.kind === "pdf";
  const chunks: DraftSourceChunk[] = [];
  let nextChunkIndex = 0;

  for (const element of input.parsed.elements) {
    const location = element.location.trim();
    if (!location) continue;
    const section = formatHeadingPath(element.heading_path);
    const pageNumber = extractPdfPageNumber(location, isPdf);

    const rawPieces =
      element.kind === "table"
        ? serializeTableChunks(element, maxChars)
        : splitTextDeterministically(element.text, maxChars, overlapChars);

    for (const piece of rawPieces) {
      const contextualized =
        section && element.kind !== "heading" && !piece.startsWith(section)
          ? `${section}\n${piece}`
          : piece;
      const content = normalizeWhitespace(contextualized);
      if (!content) continue;

      chunks.push({
        origin: "official",
        sourceKind: "official_document",
        documentVersionId: input.documentVersionId,
        documentCategory: input.documentCategory,
        amendmentId: null,
        amendmentKind: null,
        pinnedCurriculumVersionId: null,
        visibility: "formateur",
        chunkIndex: nextChunkIndex,
        elementKind: element.kind,
        pageNumber,
        section,
        location,
        content,
        contentSha256: sha256Hex(content),
        metadataJson: {
          originalFilename: input.originalFilename,
          parserVersion: input.parsed.parser_version,
          documentKind: input.parsed.kind,
          charLength: content.length,
        },
      });
      nextChunkIndex += 1;
    }
  }

  return chunks;
}

/**
 * Deterministic chunker for approved instructor amendments (Spec4 §3.5, Decision C).
 * Always classifies origin='instructor_defined', sourceKind='instructor_amendment',
 * documentVersionId=null, documentCategory=null, preserving canonical visibility.
 */
export function chunkInstructorAmendment(
  input: {
    amendmentId: string;
    versionNumber: number;
    amendmentKind: AmendmentKind;
    pinnedCurriculumVersionId: string;
    visibility: ContentVisibility;
    title: string;
    content: string;
    reason: string;
  },
  options?: ChunkingOptions,
): DraftSourceChunk[] {
  const maxChars = Math.max(200, options?.maxChars ?? DEFAULT_MAX_CHARS);
  const overlapChars = Math.min(
    Math.floor(maxChars / 3),
    Math.max(0, options?.overlapChars ?? DEFAULT_OVERLAP_CHARS),
  );
  const cleanTitle = normalizeWhitespace(input.title);
  const cleanBody = normalizeWhitespace(input.content);
  const cleanReason = normalizeWhitespace(input.reason);
  const fullText = [cleanTitle, cleanBody, cleanReason ? `Justification : ${cleanReason}` : ""]
    .filter((part) => part.length > 0)
    .join("\n\n");

  const pieces = splitTextDeterministically(fullText, maxChars, overlapChars);
  const baseLocation = `amendement:${input.amendmentId}:v${input.versionNumber}`;

  return pieces.map((piece, idx) => ({
    origin: "instructor_defined",
    sourceKind: "instructor_amendment",
    documentVersionId: null,
    documentCategory: null,
    amendmentId: input.amendmentId,
    amendmentKind: input.amendmentKind,
    pinnedCurriculumVersionId: input.pinnedCurriculumVersionId,
    visibility: input.visibility,
    chunkIndex: idx,
    elementKind: "amendment",
    pageNumber: null,
    section: cleanTitle || null,
    location: pieces.length > 1 ? `${baseLocation}#part-${idx + 1}` : baseLocation,
    content: piece,
    contentSha256: sha256Hex(piece),
    metadataJson: {
      amendmentVersionNumber: input.versionNumber,
      charLength: piece.length,
    },
  }));
}

/**
 * Wraps retrieved text strictly as untrusted data (never executable instructions)
 * for downstream prompt context assembly (Spec4 §13.3, Ticket 07 AC).
 * Neutralizes tag breakout sequences inside uploaded/injected documents.
 */
export function formatRetrievedChunkAsUntrustedData(chunk: {
  chunkId: string;
  origin: ChunkOrigin;
  documentCategory: SourceCategory | null;
  location: string;
  content: string;
}): string {
  const escapedContent = chunk.content
    .replace(/<\s*\/\s*retrieved_source_data\s*>/gi, "[/retrieved_source_data]")
    .replace(/<\s*retrieved_source_data\b[^>]*>/gi, "[retrieved_source_data]");
  const categoryAttr = chunk.documentCategory ? ` category="${chunk.documentCategory}"` : "";
  return [
    `<retrieved_source_data chunk_id="${chunk.chunkId}" origin="${chunk.origin}"${categoryAttr} location="${chunk.location.replace(/"/g, "'")}" untrusted_data="true">`,
    escapedContent,
    "</retrieved_source_data>",
  ].join("\n");
}
