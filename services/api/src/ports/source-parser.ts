import type { ParsedDocument } from "@ipa/contracts";

/** Port for the Python parsing engine — tests inject a deterministic fake. */
export interface SourceParser {
  parse(input: { filename: string; bytes: Buffer; maxPages?: number }): Promise<ParsedDocument>;
}
