import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Resolves STORAGE_ROOT relative to the repository root (dev tsx and compiled
 * image layouts differ), or uses it directly when it is absolute. Originals
 * live outside the web root and are never served by nginx.
 */
export function resolveStorageRoot(configured: string): string {
  if (path.isAbsolute(configured)) return configured;
  for (const levels of [3, 4, 5]) {
    const root = path.resolve(here, ...Array<string>(levels).fill(".."));
    if (existsSync(path.join(root, "database", "migrations"))) {
      return path.join(root, configured);
    }
  }
  return path.resolve(configured);
}
