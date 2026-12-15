import { asc, eq, inArray } from "drizzle-orm";
import {
  type CurriculumVersionHierarchyResponse,
  type HierarchyModuleItem,
  type HierarchySeanceItem,
  type HierarchySequenceItem,
} from "@ipa/contracts";
import type { Db } from "../db/client.js";
import { curriculumVersions, modules, seances, sequences } from "../db/schema.js";
import { AppError, forbiddenError } from "../http/errors.js";
import { assertVersionAccess } from "./subject-access.js";

function normalizeNullableText(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  return value.length > 0 ? value : null;
}

function appendToMapBucket<T>(map: Map<string, T[]>, key: string, item: T): void {
  const bucket = map.get(key);
  if (bucket) {
    bucket.push(item);
  } else {
    map.set(key, [item]);
  }
}

/**
 * Ticket 08 — C1 Curriculum Version Hierarchy Read Service (ADR-10 Decision 4).
 *
 * Returns the immutable, persisted PostgreSQL hierarchy (`modules → sequences → seances`,
 * ordered deterministically by `sort_order, id`) for `approved` and read-only historical
 * `superseded` curriculum versions.
 *
 * Authorization (`assertVersionAccess`) runs strictly BEFORE status inspection so
 * missing or unowned versions always fail uniformly with `403 RESOURCE_NOT_ACCESSIBLE`.
 * Any non-`approved`, non-`superseded` status (including `draft` and any future status)
 * fails closed with `409 CURRICULUM_NOT_APPROVED`.
 *
 * The sibling C1 official planning-baseline projection (`buildTemplatePlanningBaseline`)
 * lives in `services/api/src/services/planning-baseline-loader.ts` so Stage 1 Checkpoint #1
 * and `GET /api/session-templates/:sessionId` share a single source without circular imports.
 */
export async function getCurriculumVersionHierarchy(
  db: Db,
  actorId: string,
  versionId: string,
): Promise<CurriculumVersionHierarchyResponse> {
  await assertVersionAccess(db, actorId, versionId);

  const versionRows = await db
    .select({
      id: curriculumVersions.id,
      subjectId: curriculumVersions.subjectId,
      versionNumber: curriculumVersions.versionNumber,
      status: curriculumVersions.status,
    })
    .from(curriculumVersions)
    .where(eq(curriculumVersions.id, versionId))
    .limit(1);

  const version = versionRows[0];
  if (!version) {
    throw forbiddenError();
  }

  if (version.status !== "approved" && version.status !== "superseded") {
    throw new AppError(
      409,
      "CURRICULUM_NOT_APPROVED",
      "La hiérarchie de planification n'est disponible que pour une version de curriculum approuvée ou remplacée.",
    );
  }

  const moduleRows = await db
    .select({
      id: modules.id,
      curriculumVersionId: modules.curriculumVersionId,
      moduleNumber: modules.moduleNumber,
      normalizedModuleNumber: modules.normalizedModuleNumber,
      code: modules.code,
      title: modules.title,
      plannedHours: modules.plannedHours,
      sortOrder: modules.sortOrder,
    })
    .from(modules)
    .where(eq(modules.curriculumVersionId, version.id))
    .orderBy(asc(modules.sortOrder), asc(modules.id));

  if (moduleRows.length === 0) {
    return {
      curriculumVersionId: version.id,
      subjectId: version.subjectId,
      versionNumber: version.versionNumber,
      status: version.status,
      modules: [],
    };
  }

  const moduleIds = moduleRows.map((row) => row.id);
  const sequenceRows = await db
    .select({
      id: sequences.id,
      moduleId: sequences.moduleId,
      code: sequences.code,
      title: sequences.title,
      plannedHours: sequences.plannedHours,
      sortOrder: sequences.sortOrder,
    })
    .from(sequences)
    .where(inArray(sequences.moduleId, moduleIds))
    .orderBy(asc(sequences.sortOrder), asc(sequences.id));

  const seancesBySequenceId = new Map<string, HierarchySeanceItem[]>();
  if (sequenceRows.length > 0) {
    const sequenceIds = sequenceRows.map((row) => row.id);
    const seanceRows = await db
      .select({
        id: seances.id,
        sequenceId: seances.sequenceId,
        title: seances.title,
        plannedMinutes: seances.plannedMinutes,
        sortOrder: seances.sortOrder,
      })
      .from(seances)
      .where(inArray(seances.sequenceId, sequenceIds))
      .orderBy(asc(seances.sortOrder), asc(seances.id));

    for (const row of seanceRows) {
      appendToMapBucket(seancesBySequenceId, row.sequenceId, {
        id: row.id,
        sequenceId: row.sequenceId,
        title: row.title,
        plannedMinutes: row.plannedMinutes,
        sortOrder: row.sortOrder,
      });
    }
  }

  const sequencesByModuleId = new Map<string, HierarchySequenceItem[]>();
  for (const row of sequenceRows) {
    appendToMapBucket(sequencesByModuleId, row.moduleId, {
      id: row.id,
      moduleId: row.moduleId,
      code: row.code,
      title: row.title,
      plannedHours: row.plannedHours,
      sortOrder: row.sortOrder,
      seances: seancesBySequenceId.get(row.id) ?? [],
    });
  }

  const hierarchyModules: HierarchyModuleItem[] = moduleRows.map((row) => ({
    id: row.id,
    curriculumVersionId: row.curriculumVersionId,
    moduleNumber: normalizeNullableText(row.moduleNumber),
    normalizedModuleNumber: normalizeNullableText(row.normalizedModuleNumber),
    code: row.code,
    title: row.title,
    plannedHours: row.plannedHours,
    sortOrder: row.sortOrder,
    sequences: sequencesByModuleId.get(row.id) ?? [],
  }));

  return {
    curriculumVersionId: version.id,
    subjectId: version.subjectId,
    versionNumber: version.versionNumber,
    status: version.status,
    modules: hierarchyModules,
  };
}
