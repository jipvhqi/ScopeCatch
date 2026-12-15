import { and, asc, count, desc, eq } from "drizzle-orm";
import { RefusedError, requirePermission, type Actor } from "./auth.ts";
import type { Db, DbLike } from "./db/client.ts";
import { agentRuns, agentSteps, projects, type RunOutcome } from "./db/schema.ts";
import { getProject } from "./queries.ts";

export type RunStep = Omit<typeof agentSteps.$inferInsert, "runId" | "position">;

/** Saved before any work starts, so a run that crashes still leaves a trace. */
export function startRun(db: Db, actor: Actor, projectId: string): Promise<string> {
  return db.transaction(async (tx) => {
    requirePermission(actor, "draft");
    if (!(await getProject(tx, actor.orgId, projectId))) throw new RefusedError(`Project "${projectId}" was not found.`);
    const [existing] = await tx.select({ n: count() }).from(agentRuns).where(eq(agentRuns.projectId, projectId));
    const id = `run_${projectId.replace("proj_", "")}_${(existing?.n ?? 0) + 1}`;
    await tx.insert(agentRuns).values({ id, projectId, userId: actor.userId });
    return id;
  });
}

export function finishRun(
  db: Db,
  id: string,
  end: { status: "succeeded" | "failed"; error: string | null; changeOrderId: string | null; outcome: RunOutcome; steps: RunStep[] },
): Promise<void> {
  const { steps, ...result } = end;
  return db.transaction(async (tx) => {
    await tx.update(agentRuns).set({ ...result, finishedAt: new Date() }).where(eq(agentRuns.id, id));
    const ordered = steps.toSorted((a, b) => a.startedMs - b.startedMs);
    if (ordered.length > 0) await tx.insert(agentSteps).values(ordered.map((step, i) => ({ ...step, runId: id, position: i + 1 })));
  });
}

const runs = (db: DbLike) =>
  db.select({ run: agentRuns, project: projects.name }).from(agentRuns).innerJoin(projects, eq(projects.id, agentRuns.projectId));

/** Newest first. */
export async function listRuns(db: DbLike, orgId: string, limit = 20) {
  const rows = await runs(db).where(eq(projects.orgId, orgId)).orderBy(desc(agentRuns.startedAt), desc(agentRuns.id)).limit(limit);
  return rows.map(({ run, project }) => ({ ...run, project }));
}

export async function getRun(db: DbLike, orgId: string, id: string) {
  const [row] = await runs(db).where(and(eq(projects.orgId, orgId), eq(agentRuns.id, id)));
  if (!row) return null;
  const steps = await db.select().from(agentSteps).where(eq(agentSteps.runId, id)).orderBy(asc(agentSteps.position));
  return { ...row.run, project: row.project, steps };
}

/** The run that drafted a change order, or null if it was drafted another way. */
export async function getRunFor(db: DbLike, orgId: string, changeOrderId: string) {
  const [row] = await runs(db).where(and(eq(projects.orgId, orgId), eq(agentRuns.changeOrderId, changeOrderId)));
  return row?.run ?? null;
}
