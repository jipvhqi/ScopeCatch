import { and, cosineDistance, eq, isNotNull, isNull } from "drizzle-orm";
import type { DbLike } from "./db/client.ts";
import { pastJobs } from "./db/schema.ts";
import type { Embedder } from "./embed.ts";

/** Saves how a change order turned out, in the same transaction that decided it. */
export async function remember(
  tx: DbLike,
  orgId: string,
  order: { id: string; projectName: string; title: string; reason: string },
  handling: string,
  outcome: "billed" | "not_billed",
): Promise<void> {
  await tx.insert(pastJobs).values({
    id: `past_${order.id}`,
    orgId,
    changeOrderId: order.id,
    job: order.projectName,
    closedOn: new Date().toISOString().slice(0, 10),
    situation: `${order.title}. ${order.reason}`,
    handling,
    outcome,
  });
}

/** Finds the company's past jobs closest in meaning to `query`, best first. */
export async function searchPastJobs(db: DbLike, orgId: string, embed: Embedder, query: string, limit = 5) {
  const missing = await db.select({ id: pastJobs.id, situation: pastJobs.situation }).from(pastJobs)
    .where(and(eq(pastJobs.orgId, orgId), isNull(pastJobs.embedding)));
  if (missing.length > 0) {
    const vectors = await embed(missing.map((m) => m.situation), "passage");
    for (const [i, { id }] of missing.entries()) {
      await db.update(pastJobs).set({ embedding: vectors[i]! }).where(eq(pastJobs.id, id));
    }
  }
  const [vector] = await embed([query], "query");
  return db
    .select({
      id: pastJobs.id, job: pastJobs.job, closedOn: pastJobs.closedOn,
      situation: pastJobs.situation, handling: pastJobs.handling, outcome: pastJobs.outcome,
    })
    .from(pastJobs)
    .where(and(eq(pastJobs.orgId, orgId), isNotNull(pastJobs.embedding)))
    .orderBy(cosineDistance(pastJobs.embedding, vector!), pastJobs.id)
    .limit(limit);
}
