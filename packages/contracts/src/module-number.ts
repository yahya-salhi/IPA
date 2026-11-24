const PROGRAMME_CODE_PATTERN = /^[A-Z]{2,4}[-.\s]\d{2}[-.\s]\d{4}$/i;
const VALID_IDENTIFIER_PATTERN = /^[A-Z0-9]+(?:[-./][A-Z0-9]+)*$/;
const SINGLE_SEGMENT_PATTERN = /^([A-Z]*)(\d+)([A-Z]*)$/;

function stripModuleLabelWrapper(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:module|comp[ée]tence)\s+/i, "")
    .replace(/^mod(?:\.\s*|\s+)/i, "")
    .replace(/^(?:n[°ºo]\.?|num[ée]ro|#)\s*/i, "")
    .replace(/^[:.\-–—;\s]+/, "")
    .replace(/[:.\-–—;,\s]+$/, "")
    .trim();
}

/**
 * Normalizes an official module number into a canonical cross-document matching key.
 * - Single-segment identifiers strip leading zeros on the single numeric run
 *   ("01" -> "1", "017" -> "17", "M01" -> "M1", "A02" -> "A2", "01A" -> "1A"),
 *   while preserving prefixes/suffixes so distinct identifiers never collide
 *   ("M1" !== "1", "M1" !== "A1", "1A" !== "1B", "1" !== "10").
 * - Multi-segment identifiers containing separators ("-", ".", "/") keep every
 *   segment verbatim after uppercasing and separator-space cleanup so internal or
 *   hierarchical zero-padding is never assumed insignificant
 *   ("1.01" !== "1.1", "A-01" !== "A-1", "A-01" !== "A01", "01-B" !== "1-B").
 * - Rejects missing/unreadable values and programme-level codes (e.g. "EL-02-2001").
 */
export function normalizeModuleNumber(raw: string): string | null {
  const cleaned = stripModuleLabelWrapper(raw);
  if (!cleaned || cleaned.length > 16) return null;
  if (PROGRAMME_CODE_PATTERN.test(cleaned)) return null;

  const compact = cleaned
    .toUpperCase()
    .replace(/\s*([-./])\s*/g, "$1")
    .replace(/^([A-Z]{1,4})\s+(\d)/, "$1$2");

  if (!/\d/.test(compact) || !VALID_IDENTIFIER_PATTERN.test(compact)) {
    return null;
  }

  const singleSegment = SINGLE_SEGMENT_PATTERN.exec(compact);
  if (singleSegment) {
    const [, prefix = "", digits = "", suffix = ""] = singleSegment;
    return `${prefix}${digits.replace(/^0+(?=\d)/, "")}${suffix}`;
  }

  return compact;
}

/** Extracts a clean display form of a raw official module number without altering original digits. */
export function cleanRawModuleNumber(raw: string): string | null {
  const cleaned = stripModuleLabelWrapper(raw).replace(/\s+/g, " ").trim();
  if (!cleaned || normalizeModuleNumber(cleaned) === null) return null;
  return cleaned;
}
