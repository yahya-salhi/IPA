const PROGRAMME_CODE_PATTERN = /^[A-Z]{2,4}[-.\s]\d{2}[-.\s]\d{4}$/i;
const VALID_IDENTIFIER_PATTERN = /^[A-Z0-9]+(?:[-./][A-Z0-9]+)*$/;

/**
 * Normalizes an official module number into a canonical cross-document matching key.
 * - Pure numeric identifiers strip leading zeros ("01" -> "1", "001" -> "1").
 * - Alphanumeric identifiers uppercase letters, strip spaces around separators,
 *   and normalize leading zeros inside numeric segments ("M01" -> "M1", "A02" -> "A2"),
 *   while preserving prefixes, suffixes, and separators so distinct identifiers never collide
 *   ("M1" !== "1", "M1" !== "A1", "1A" !== "1B", "1.1" !== "1.2", "1" !== "10").
 * - Rejects missing/unreadable values and programme-level codes (e.g. "EL-02-2001").
 */
export function normalizeModuleNumber(raw: string): string | null {
  let cleaned = raw.trim();
  if (!cleaned) return null;

  cleaned = cleaned
    .replace(/^(?:module|mod\.?|comp[ée]tence)\s*/i, "")
    .replace(/^(?:n[°ºo]\.?|num[ée]ro|#)\s*/i, "")
    .replace(/^[:.\-–—;\s]+/, "")
    .replace(/[:.\-–—;,\s]+$/, "")
    .trim();

  if (!cleaned || cleaned.length > 16) return null;
  if (PROGRAMME_CODE_PATTERN.test(cleaned)) return null;

  const compact = cleaned
    .toUpperCase()
    .replace(/\s*([-./])\s*/g, "$1")
    .replace(/^([A-Z]{1,4})\s+(\d)/, "$1$2");

  if (!/\d/.test(compact) || !VALID_IDENTIFIER_PATTERN.test(compact)) {
    return null;
  }

  return compact.replace(/\d+/g, (digits) => digits.replace(/^0+(?=\d)/, ""));
}

/** Extracts a clean display form of a raw official module number without inventing prefixes. */
export function cleanRawModuleNumber(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^(?:module|mod\.?|comp[ée]tence)\s*/i, "")
    .replace(/^(?:n[°ºo]\.?|num[ée]ro|#)\s*/i, "")
    .replace(/^[:.\-–—;\s]+/, "")
    .replace(/[:.\-–—;,\s]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || normalizeModuleNumber(cleaned) === null) return null;
  return cleaned;
}

/** Natural deterministic sort order for normalized module numbers ("1" < "2" < "10" < "A1" < "M1"). */
export function compareNormalizedModuleNumbers(a: string, b: string): number {
  const aNumeric = /^\d+$/.test(a);
  const bNumeric = /^\d+$/.test(b);
  if (aNumeric && bNumeric) {
    return Number(a) - Number(b);
  }
  if (aNumeric) return -1;
  if (bNumeric) return 1;
  return a.localeCompare(b, "fr", { numeric: true, sensitivity: "base" });
}

/**
 * Normalizes a title solely for equality/collision checks (case, accents, punctuation).
 * Never used to rewrite stored official display titles.
 */
export function normalizeTitleForComparison(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’'`"«»()[\]{}.,;:!?/\\\-–—]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses an explicit French duration expression (e.g. "30 h", "90h heures", "4,5 h", "5 h 30'").
 * Returns null when no explicit numeric duration is present (never treats missing as 0).
 */
export function parseFrenchHours(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const hoursMinutes =
    /^(\d+(?:[.,]\d+)?)\s*(?:h|heures?)\s*(\d{1,2})\s*(?:['’′]|min(?:utes?)?\b)?/i.exec(trimmed);
  if (hoursMinutes) {
    const hours = Number(hoursMinutes[1]!.replace(",", "."));
    const minutes = Number(hoursMinutes[2]!);
    if (Number.isFinite(hours) && Number.isFinite(minutes) && hours >= 0 && minutes >= 0) {
      return Math.round((hours + minutes / 60) * 100) / 100;
    }
    return null;
  }

  const plainHours = /^(\d+(?:[.,]\d+)?)\s*(?:h\s+heures?|heures?|h)(?!\w)/i.exec(trimmed);
  if (plainHours) {
    const value = Number(plainHours[1]!.replace(",", "."));
    if (Number.isFinite(value) && value >= 0) {
      return value;
    }
    return null;
  }

  return null;
}

/** Removes PDF glyph noise (e.g. "(cid:190)") and cleans whitespace in extracted text. */
export function cleanExtractedText(raw: string): string {
  return raw
    .replace(/\(cid:\d+\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
