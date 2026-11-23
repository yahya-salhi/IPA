import { z } from "zod";

/** Wire contract mirroring the Python engine's Pydantic ParsedDocument model. */
export const parsedElementSchema = z.object({
  kind: z.enum(["text", "table", "heading"]),
  text: z.string(),
  location: z.string().min(1),
  heading_path: z.array(z.string()),
  table: z.array(z.array(z.string())).nullable(),
});
export type ParsedElement = z.infer<typeof parsedElementSchema>;

export const extractionWarningSchema = z.object({
  code: z.enum(["empty_page", "empty_or_scanned_page", "malformed_page"]),
  severity: z.enum(["blocking", "warning"]),
  message: z.string(),
  location: z.string().nullable(),
});
export type ExtractionWarning = z.infer<typeof extractionWarningSchema>;

export const parsedDocumentSchema = z.object({
  kind: z.enum(["pdf", "docx", "xlsx"]),
  parser_version: z.string().min(1),
  elements: z.array(parsedElementSchema),
  warnings: z.array(extractionWarningSchema),
  page_count: z.number().int().nonnegative(),
});
export type ParsedDocument = z.infer<typeof parsedDocumentSchema>;
