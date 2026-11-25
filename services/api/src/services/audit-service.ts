import type { Db } from "../db/client.js";
import { auditEvents } from "../db/schema.js";

type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface AuditEventInput {
  actorId: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}

/** All state-modifying actions append here (code-standards §13). Append-only at the DB level. */
export async function logAuditEvent(db: DbOrTx, event: AuditEventInput): Promise<void> {
  await db.insert(auditEvents).values({
    actorId: event.actorId,
    action: event.action,
    targetType: event.targetType,
    targetId: event.targetId ?? null,
    metadata: event.metadata ?? {},
  });
}
