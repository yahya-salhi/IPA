import type { EmbeddingIdentity } from "@ipa/contracts";

/**
 * Exact 5-tuple embedding identity equality (Spec4 Decision E).
 * Uses strict NULL-safe semantics on modelDigest (null === null is true;
 * null === 'sha256:...' is false — never wildcards NULL).
 */
export function embeddingIdentitiesEqual(
  a: EmbeddingIdentity | null,
  b: EmbeddingIdentity | null,
): boolean {
  if (a === null || b === null) {
    return false;
  }
  return (
    a.provider === b.provider &&
    a.model === b.model &&
    a.modelDigest === b.modelDigest &&
    a.dimensions === b.dimensions &&
    a.isMock === b.isMock
  );
}

export function describeEmbeddingMismatch(
  indexed: EmbeddingIdentity,
  active: EmbeddingIdentity,
): string[] {
  const diffs: string[] = [];
  if (indexed.provider !== active.provider) {
    diffs.push(`provider (${indexed.provider} != ${active.provider})`);
  }
  if (indexed.model !== active.model) {
    diffs.push(`model (${indexed.model} != ${active.model})`);
  }
  if (indexed.modelDigest !== active.modelDigest) {
    diffs.push(`modelDigest (${indexed.modelDigest ?? "null"} != ${active.modelDigest ?? "null"})`);
  }
  if (indexed.dimensions !== active.dimensions) {
    diffs.push(`dimensions (${indexed.dimensions} != ${active.dimensions})`);
  }
  if (indexed.isMock !== active.isMock) {
    diffs.push(`isMock (${String(indexed.isMock)} != ${String(active.isMock)})`);
  }
  return diffs;
}

/**
 * Formats a numeric vector as a pgvector literal `[v0,v1,...]` after validating
 * non-emptiness and finiteness of every coordinate.
 */
export function formatVectorLiteral(vector: readonly number[]): string {
  if (vector.length === 0) {
    throw new Error("Embedding vector cannot be empty.");
  }
  for (let i = 0; i < vector.length; i += 1) {
    const val = vector[i];
    if (val === undefined || !Number.isFinite(val)) {
      throw new Error(`Embedding vector contains non-finite value at index ${i}.`);
    }
  }
  return `[${vector.join(",")}]`;
}
