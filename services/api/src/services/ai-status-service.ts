import { eq, sql } from "drizzle-orm";
import type { AiDisableReason, AiStatusResponse } from "@ipa/contracts";
import type { Db } from "../db/client.js";
import { aiRuntimeSettings, jobOutbox } from "../db/schema.js";
import type { WorkerConfigEnv } from "../env.js";
import { AppError } from "../http/errors.js";
import type { AiEngineClient } from "../ports/ai-engine-client.js";
import type { AiRunQueue } from "../ports/ai-queue.js";
import { logAuditEvent } from "./audit-service.js";

export interface RuntimeToggleState {
  aiEnabled: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
  reason: string | null;
}

export async function readRuntimeToggle(db: Db): Promise<RuntimeToggleState> {
  const rows = await db
    .select()
    .from(aiRuntimeSettings)
    .where(eq(aiRuntimeSettings.id, 1));
  const row = rows[0];
  if (!row) {
    return { aiEnabled: true, updatedBy: null, updatedAt: null, reason: null };
  }
  return {
    aiEnabled: row.aiEnabled,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt.toISOString(),
    reason: row.reason,
  };
}

/**
 * Pure 3-boolean kill-switch evaluator (spec4 D-16):
 * AI is permitted ONLY when AI_ENABLED && AI_ENGINE_ENABLED && db.ai_enabled are all true.
 */
export function evaluateEffectiveAiAvailability(input: {
  envApiEnabled: boolean;
  engineReachable: boolean;
  envEngineEnabled: boolean | null;
  runtimeEnabled: boolean;
}): { effectiveEnabled: boolean; disableReasons: AiDisableReason[] } {
  const disableReasons: AiDisableReason[] = [];
  if (!input.envApiEnabled) {
    disableReasons.push("env_api_disabled");
  }
  if (!input.engineReachable) {
    disableReasons.push("engine_unreachable");
  } else if (input.envEngineEnabled !== true) {
    disableReasons.push("env_engine_disabled");
  }
  if (!input.runtimeEnabled) {
    disableReasons.push("runtime_disabled");
  }
  const effectiveEnabled =
    input.envApiEnabled &&
    input.engineReachable &&
    input.envEngineEnabled === true &&
    input.runtimeEnabled;

  return { effectiveEnabled, disableReasons };
}

export async function getAiStatus(deps: {
  env: WorkerConfigEnv;
  db: Db;
  aiEngineClient: AiEngineClient;
  aiQueue: AiRunQueue;
}): Promise<AiStatusResponse> {
  const [runtime, engineHealth, redisHealthy, pendingRows] = await Promise.all([
    readRuntimeToggle(deps.db),
    deps.aiEngineClient.getHealth(),
    deps.aiQueue.ping(),
    deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(jobOutbox)
      .where(eq(jobOutbox.status, "pending")),
  ]);

  const { effectiveEnabled, disableReasons } = evaluateEffectiveAiAvailability({
    envApiEnabled: deps.env.AI_ENABLED,
    engineReachable: engineHealth.reachable,
    envEngineEnabled: engineHealth.aiEngineEnabled,
    runtimeEnabled: runtime.aiEnabled,
  });

  const envGatesAllow =
    deps.env.AI_ENABLED && engineHealth.reachable && engineHealth.aiEngineEnabled === true;

  return {
    killSwitch: {
      effectiveEnabled,
      envApiEnabled: deps.env.AI_ENABLED,
      envEngineEnabled: engineHealth.aiEngineEnabled,
      runtimeEnabled: runtime.aiEnabled,
      disableReasons,
      canToggleRuntime: envGatesAllow,
      runtimeUpdatedBy: runtime.updatedBy,
      runtimeUpdatedAt: runtime.updatedAt,
      runtimeReason: runtime.reason,
    },
    providerHealth: {
      status: engineHealth.providerHealth.status,
      provider: engineHealth.providerHealth.provider,
      model: engineHealth.providerHealth.model,
      isMock: engineHealth.providerHealth.isMock,
      checkedAt: new Date().toISOString(),
      detail: engineHealth.providerHealth.detail,
    },
    queueHealth: {
      redisStatus: redisHealthy ? "healthy" : "unavailable",
      pendingOutboxCount: Number(pendingRows[0]?.count ?? 0),
    },
  };
}

export async function assertAiAvailable(deps: {
  env: WorkerConfigEnv;
  db: Db;
  aiEngineClient: AiEngineClient;
}): Promise<{ effectiveEnabled: true; isMockProvider: boolean }> {
  const [runtime, engineHealth] = await Promise.all([
    readRuntimeToggle(deps.db),
    deps.aiEngineClient.getHealth(),
  ]);
  const { effectiveEnabled, disableReasons } = evaluateEffectiveAiAvailability({
    envApiEnabled: deps.env.AI_ENABLED,
    engineReachable: engineHealth.reachable,
    envEngineEnabled: engineHealth.aiEngineEnabled,
    runtimeEnabled: runtime.aiEnabled,
  });
  if (!effectiveEnabled) {
    throw new AppError(
      503,
      "AI_DISABLED",
      "Les exécutions IA sont actuellement désactivées. Les autres fonctionnalités restent opérationnelles.",
      disableReasons.map((reason) => ({ field: "killSwitch", message: reason })),
    );
  }
  return {
    effectiveEnabled: true,
    isMockProvider: engineHealth.providerHealth.isMock === true,
  };
}

export interface SequentialPlanRepairAvailabilityResult {
  enabled: boolean;
  disableReasons: AiDisableReason[];
}

/**
 * Ticket 08 — H1-T3 Option A sequential best-effort decision-point availability check.
 *
 * Used strictly AFTER `schema_repair_claimed` commits and BEFORE dispatching
 * `executePlanWorkflow(mode = "repair")`. Never uses `Promise.all` and leaves
 * existing parallel availability helpers unchanged for Ticket 06/07 workflows:
 * 1. Static Node `AI_ENABLED = false` short-circuits immediately with `["env_api_disabled"]`
 *    and ZERO Python Health call or DB read.
 * 2. Otherwise completes `aiEngineClient.getHealth()` FIRST.
 * 3. Then performs a fresh, uncached PostgreSQL read of `ai_runtime_settings.ai_enabled`.
 * 4. Evaluates `evaluateEffectiveAiAvailability` and returns immediately with zero
 *    intervening awaited operations.
 */
export async function checkSequentialPlanRepairAvailability(deps: {
  env: WorkerConfigEnv;
  db: Db;
  aiEngineClient: AiEngineClient;
}): Promise<SequentialPlanRepairAvailabilityResult> {
  if (!deps.env.AI_ENABLED) {
    return {
      enabled: false,
      disableReasons: ["env_api_disabled"],
    };
  }
  const engineHealth = await deps.aiEngineClient.getHealth();
  const runtime = await readRuntimeToggle(deps.db);
  const { effectiveEnabled, disableReasons } = evaluateEffectiveAiAvailability({
    envApiEnabled: deps.env.AI_ENABLED,
    engineReachable: engineHealth.reachable,
    envEngineEnabled: engineHealth.aiEngineEnabled,
    runtimeEnabled: runtime.aiEnabled,
  });
  return {
    enabled: effectiveEnabled,
    disableReasons,
  };
}

export async function updateAiRuntimeToggle(
  db: Db,
  input: { actorId: string; enabled: boolean; reason?: string },
): Promise<RuntimeToggleState> {
  return db.transaction(async (tx) => {
    const existing = await tx
      .select()
      .from(aiRuntimeSettings)
      .where(eq(aiRuntimeSettings.id, 1))
      .for("update");
    const previousEnabled = existing[0]?.aiEnabled ?? true;
    const trimmedReason = input.reason?.trim() || null;

    if (!existing[0]) {
      await tx.insert(aiRuntimeSettings).values({
        id: 1,
        aiEnabled: input.enabled,
        updatedBy: input.actorId,
        reason: trimmedReason,
      });
    } else {
      await tx
        .update(aiRuntimeSettings)
        .set({
          aiEnabled: input.enabled,
          updatedBy: input.actorId,
          reason: trimmedReason,
          updatedAt: sql`now()`,
        })
        .where(eq(aiRuntimeSettings.id, 1));
    }

    await logAuditEvent(tx, {
      actorId: input.actorId,
      action: "ai_kill_switch_updated",
      targetType: "ai_runtime_settings",
      targetId: null,
      metadata: {
        previousEnabled,
        nextEnabled: input.enabled,
        reason: trimmedReason,
      },
    });

    const updated = await tx
      .select()
      .from(aiRuntimeSettings)
      .where(eq(aiRuntimeSettings.id, 1));
    const row = updated[0]!;
    return {
      aiEnabled: row.aiEnabled,
      updatedBy: row.updatedBy,
      updatedAt: row.updatedAt.toISOString(),
      reason: row.reason,
    };
  });
}
