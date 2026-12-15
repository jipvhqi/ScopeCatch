import { and, desc, eq } from "drizzle-orm";
import { RefusedError, type Actor } from "./auth.ts";
import type { Db, DbLike } from "./db/client.ts";
import { auditLog } from "./db/schema.ts";
import { PricingError } from "./money.ts";

interface Outcome<T> {
  result: T;
  target: string;
  detail: Record<string, unknown>;
}

/**
 * Runs a change and its audit entry in one transaction, so neither can exist
 * without the other. Refusals are logged too, after the change rolls back.
 */
export async function audited<T>(
  db: Db,
  actor: Actor,
  action: string,
  target: string,
  change: (tx: DbLike) => Promise<Outcome<T>>,
): Promise<T> {
  const who = { orgId: actor.orgId, userId: actor.userId, channel: actor.channel, action };
  try {
    return await db.transaction(async (tx) => {
      const { result, ...entry } = await change(tx);
      await tx.insert(auditLog).values({ ...who, ...entry, outcome: "ok" });
      return result;
    });
  } catch (error) {
    if (error instanceof RefusedError || error instanceof PricingError) {
      await db.insert(auditLog).values({ ...who, target, outcome: "refused", detail: { reason: error.message } });
    }
    throw error;
  }
}

/** Newest first. Give a `target` to see one record's history. */
export function listAudit(db: DbLike, orgId: string, limit = 50, target?: string) {
  return db.select().from(auditLog)
    .where(and(eq(auditLog.orgId, orgId), target ? eq(auditLog.target, target) : undefined))
    .orderBy(desc(auditLog.id)).limit(limit);
}
