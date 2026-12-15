import type {
  CanonicalLearningObjective,
  PedagogicalMethod,
  PedagogicalPlanContent,
  PlanAssessmentApproach,
  PlanResource,
  PlannedActivity,
  SessionTemplateVersionDetail,
} from "@ipa/contracts";
import { computeTotalActivityMinutes } from "./plan-view-model";

/**
 * Pure client-side side-by-side plan version comparison (ADR-10 §2.9).
 * Compares two `SessionTemplateVersionDetail` payloads on the same `session_template`
 * across all canonical `PedagogicalPlanContent v1.0` sections without mutating inputs
 * or requiring a backend diff endpoint.
 */

export type ClientDiffChangeKind = "added" | "removed" | "modified" | "unchanged";

export type ScalarFieldComparison<T = string | number> = {
  field: string;
  label: string;
  left: T;
  right: T;
  changeKind: "modified" | "unchanged";
};

export type StringListDiffItem = {
  value: string;
  changeKind: "added" | "removed" | "unchanged";
};

export type KeyedSectionDiffItem<T> = {
  key: string;
  left: T | null;
  right: T | null;
  changeKind: ClientDiffChangeKind;
  changedFields: string[];
};

export type AssessmentApproachComparison = {
  changeKind: "modified" | "unchanged";
  changedFields: string[];
  left: PlanAssessmentApproach;
  right: PlanAssessmentApproach;
};

export type ClientPlanComparisonResult = {
  leftVersionId: string;
  leftVersionNumber: number;
  rightVersionId: string;
  rightVersionNumber: number;
  framing: ScalarFieldComparison[];
  totalActivityMinutes: {
    left: number;
    right: number;
    delta: number;
    changeKind: "modified" | "unchanged";
  };
  prerequisites: StringListDiffItem[];
  competencyCodes: StringListDiffItem[];
  safetyInstructions: StringListDiffItem[];
  learningObjectives: KeyedSectionDiffItem<CanonicalLearningObjective>[];
  pedagogicalMethods: KeyedSectionDiffItem<PedagogicalMethod>[];
  activities: KeyedSectionDiffItem<PlannedActivity>[];
  resources: KeyedSectionDiffItem<PlanResource>[];
  assessmentApproach: AssessmentApproachComparison;
  summary: {
    addedCount: number;
    removedCount: number;
    modifiedCount: number;
    unchangedCount: number;
  };
};

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function diffStringList(left: readonly string[], right: readonly string[]): StringListDiffItem[] {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  const items: StringListDiffItem[] = [];
  const seen = new Set<string>();

  for (const val of left) {
    if (seen.has(val)) continue;
    seen.add(val);
    items.push({
      value: val,
      changeKind: rightSet.has(val) ? "unchanged" : "removed",
    });
  }
  for (const val of right) {
    if (seen.has(val)) continue;
    seen.add(val);
    if (!leftSet.has(val)) {
      items.push({ value: val, changeKind: "added" });
    }
  }
  return items;
}

function diffKeyedItems<T>(
  leftItems: readonly T[],
  rightItems: readonly T[],
  getKey: (item: T) => string,
  diffFields: (left: T, right: T) => string[],
): KeyedSectionDiffItem<T>[] {
  const leftMap = new Map<string, T>();
  const rightMap = new Map<string, T>();
  const orderedKeys: string[] = [];

  for (const item of leftItems) {
    const key = getKey(item);
    leftMap.set(key, item);
    orderedKeys.push(key);
  }
  for (const item of rightItems) {
    const key = getKey(item);
    rightMap.set(key, item);
    if (!leftMap.has(key)) {
      orderedKeys.push(key);
    }
  }

  return orderedKeys.map((key) => {
    const left = leftMap.get(key) ?? null;
    const right = rightMap.get(key) ?? null;
    if (left && !right) {
      return { key, left, right: null, changeKind: "removed", changedFields: [] };
    }
    if (!left && right) {
      return { key, left: null, right, changeKind: "added", changedFields: [] };
    }
    const changedFields = diffFields(left!, right!);
    return {
      key,
      left,
      right,
      changeKind: changedFields.length > 0 ? "modified" : "unchanged",
      changedFields,
    };
  });
}

function diffObjectiveFields(
  left: CanonicalLearningObjective,
  right: CanonicalLearningObjective,
): string[] {
  const changed: string[] = [];
  if (left.statement !== right.statement) changed.push("statement");
  if (left.classification !== right.classification) changed.push("classification");
  if (!arraysEqual(left.competencyCodes, right.competencyCodes)) changed.push("competencyCodes");
  return changed;
}

function diffMethodFields(left: PedagogicalMethod, right: PedagogicalMethod): string[] {
  const changed: string[] = [];
  if (left.name !== right.name) changed.push("name");
  if (left.rationale !== right.rationale) changed.push("rationale");
  return changed;
}

function diffActivityFields(left: PlannedActivity, right: PlannedActivity): string[] {
  const changed: string[] = [];
  if (left.order !== right.order) changed.push("order");
  if (left.title !== right.title) changed.push("title");
  if (left.phase !== right.phase) changed.push("phase");
  if (left.durationMinutes !== right.durationMinutes) changed.push("durationMinutes");
  if (left.description !== right.description) changed.push("description");
  if (left.methodId !== right.methodId) changed.push("methodId");
  if (left.instructorRole !== right.instructorRole) changed.push("instructorRole");
  if (left.learnerActivity !== right.learnerActivity) changed.push("learnerActivity");
  if (!arraysEqual(left.competencyCodes, right.competencyCodes)) changed.push("competencyCodes");
  if (!arraysEqual(left.resourceIds, right.resourceIds)) changed.push("resourceIds");
  return changed;
}

function diffResourceFields(left: PlanResource, right: PlanResource): string[] {
  const changed: string[] = [];
  if (left.name !== right.name) changed.push("name");
  if (left.category !== right.category) changed.push("category");
  if (left.requirementLevel !== right.requirementLevel) changed.push("requirementLevel");
  if (left.quantityOrSpec !== right.quantityOrSpec) changed.push("quantityOrSpec");
  if (left.constraintNote !== right.constraintNote) changed.push("constraintNote");
  return changed;
}

function diffAssessmentApproach(
  left: PlanAssessmentApproach,
  right: PlanAssessmentApproach,
): AssessmentApproachComparison {
  const changedFields: string[] = [];
  if (left.summary !== right.summary) changedFields.push("summary");
  if (!arraysEqual(left.methods, right.methods)) changedFields.push("methods");
  if (!arraysEqual(left.evaluationCriteriaCodes, right.evaluationCriteriaCodes)) {
    changedFields.push("evaluationCriteriaCodes");
  }
  if (!arraysEqual(left.observableEvidence, right.observableEvidence)) {
    changedFields.push("observableEvidence");
  }
  if (left.requiresEvaluationGuideReview !== right.requiresEvaluationGuideReview) {
    changedFields.push("requiresEvaluationGuideReview");
  }
  return {
    changeKind: changedFields.length > 0 ? "modified" : "unchanged",
    changedFields,
    left,
    right,
  };
}

function buildFramingComparison(
  left: PedagogicalPlanContent,
  right: PedagogicalPlanContent,
): ScalarFieldComparison[] {
  return [
    {
      field: "title",
      label: "Titre du plan",
      left: left.title,
      right: right.title,
      changeKind: left.title === right.title ? "unchanged" : "modified",
    },
    {
      field: "description",
      label: "Description",
      left: left.description,
      right: right.description,
      changeKind: left.description === right.description ? "unchanged" : "modified",
    },
    {
      field: "learnerLevel",
      label: "Niveau des apprenants",
      left: left.learnerLevel,
      right: right.learnerLevel,
      changeKind: left.learnerLevel === right.learnerLevel ? "unchanged" : "modified",
    },
    {
      field: "plannedMinutes",
      label: "Durée prévue (minutes)",
      left: left.plannedMinutes,
      right: right.plannedMinutes,
      changeKind: left.plannedMinutes === right.plannedMinutes ? "unchanged" : "modified",
    },
    {
      field: "deliveryType",
      label: "Modalité de séance",
      left: left.deliveryType,
      right: right.deliveryType,
      changeKind: left.deliveryType === right.deliveryType ? "unchanged" : "modified",
    },
  ];
}

export function computeClientPlanComparison(
  leftVersion: SessionTemplateVersionDetail,
  rightVersion: SessionTemplateVersionDetail,
): ClientPlanComparisonResult {
  const left = leftVersion.content;
  const right = rightVersion.content;

  const framing = buildFramingComparison(left, right);
  const leftTotalMinutes = computeTotalActivityMinutes(left.activities);
  const rightTotalMinutes = computeTotalActivityMinutes(right.activities);
  const totalActivityMinutes = {
    left: leftTotalMinutes,
    right: rightTotalMinutes,
    delta: rightTotalMinutes - leftTotalMinutes,
    changeKind:
      leftTotalMinutes === rightTotalMinutes ? ("unchanged" as const) : ("modified" as const),
  };

  const prerequisites = diffStringList(left.prerequisites, right.prerequisites);
  const competencyCodes = diffStringList(left.competencyCodes, right.competencyCodes);
  const safetyInstructions = diffStringList(left.safetyInstructions, right.safetyInstructions);
  const learningObjectives = diffKeyedItems(
    left.learningObjectives,
    right.learningObjectives,
    (item) => item.objectiveId,
    diffObjectiveFields,
  );
  const pedagogicalMethods = diffKeyedItems(
    left.pedagogicalMethods,
    right.pedagogicalMethods,
    (item) => item.methodId,
    diffMethodFields,
  );
  const activities = diffKeyedItems(
    left.activities,
    right.activities,
    (item) => `activity-${item.order}`,
    diffActivityFields,
  );
  const resources = diffKeyedItems(
    left.resources,
    right.resources,
    (item) => item.resourceId,
    diffResourceFields,
  );
  const assessmentApproach = diffAssessmentApproach(
    left.assessmentApproach,
    right.assessmentApproach,
  );

  const allKinds: ClientDiffChangeKind[] = [
    ...framing.map((f) => f.changeKind),
    totalActivityMinutes.changeKind,
    ...prerequisites.map((i) => i.changeKind),
    ...competencyCodes.map((i) => i.changeKind),
    ...safetyInstructions.map((i) => i.changeKind),
    ...learningObjectives.map((i) => i.changeKind),
    ...pedagogicalMethods.map((i) => i.changeKind),
    ...activities.map((i) => i.changeKind),
    ...resources.map((i) => i.changeKind),
    assessmentApproach.changeKind,
  ];

  let addedCount = 0;
  let removedCount = 0;
  let modifiedCount = 0;
  let unchangedCount = 0;
  for (const kind of allKinds) {
    if (kind === "added") addedCount += 1;
    else if (kind === "removed") removedCount += 1;
    else if (kind === "modified") modifiedCount += 1;
    else unchangedCount += 1;
  }

  return {
    leftVersionId: leftVersion.id,
    leftVersionNumber: leftVersion.versionNumber,
    rightVersionId: rightVersion.id,
    rightVersionNumber: rightVersion.versionNumber,
    framing,
    totalActivityMinutes,
    prerequisites,
    competencyCodes,
    safetyInstructions,
    learningObjectives,
    pedagogicalMethods,
    activities,
    resources,
    assessmentApproach,
    summary: {
      addedCount,
      removedCount,
      modifiedCount,
      unchangedCount,
    },
  };
}
