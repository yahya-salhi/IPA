export { cleanRawModuleNumber, normalizeModuleNumber } from "@ipa/contracts";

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
