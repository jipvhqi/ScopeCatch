import { and, asc, count, desc, eq, gte, sum } from "drizzle-orm";
import { RefusedError, requirePermission, type Actor } from "./auth.ts";
import type { Db, DbLike } from "./db/client.ts";
import { agentRuns, agentSteps, projects, type RunOutcome } from "./db/schema.ts";
import { getProject } from "./queries.ts";

export type RunStep = Omit<typeof agentSteps.$inferInsert, "runId" | "position">;

/**
 * Spending limits at API list prices, in millionths of a dollar. A typical run
 * costs about $0.12. The daily limit covers the whole company.
 */
export const RUN_LIMIT_MICROS = 500_000;
export const DAILY_LIMIT_MICROS = Math.round(Number(process.env.SCOPECATCH_DAILY_LIMIT_USD ?? 5) * 1_000_000);
if (!(DAILY_LIMIT_MICROS >= 0)) throw new Error("SCOPECATCH_DAILY_LIMIT_USD must be a number, such as 5.");

/** No model call starts after this long. */
export const RUN_DEADLINE_MS = 5 * 60_000;
/** Allows for a last call that began just before the deadline. After this, an unfinished run was interrupted. */
const RUN_ABANDONED_MS = 10 * 60_000;

export const isInterrupted = (run: { status: string; startedAt: Date }) =>
  run.status === "running" && Date.now() - run.startedAt.getTime() > RUN_ABANDONED_MS;

/**
 * What the company's runs cost in the last 24 hours. An unfinished run counts as
 * the most it could cost, so starting several at once can't get past the limit.
 */
export async function recentSpendMicros(db: DbLike, orgId: string): Promise<number> {
  const since = new Date(Date.now() - 24 * 60 * 60_000);
  const recent = await db
    .select({ status: agentRuns.status, spent: sum(agentSteps.listCostMicros).mapWith(Number) })
    .from(agentRuns)
    .innerJoin(projects, eq(projects.id, agentRuns.projectId))
    .leftJoin(agentSteps, eq(agentSteps.runId, agentRuns.id))
    .where(and(eq(projects.orgId, orgId), gte(agentRuns.startedAt, since)))
    .groupBy(agentRuns.id);
  return recent.reduce((total, run) => total + (run.status === "running" ? RUN_LIMIT_MICROS : run.spent ?? 0), 0);
}

/** Saved before any work starts, so a run that crashes still leaves a trace. */
export function startRun(db: Db, actor: Actor, projectId: string, dailyLimitMicros = DAILY_LIMIT_MICROS): Promise<string> {
  return db.transaction(async (tx) => {
    requirePermission(actor, "draft");
    if (!(await getProject(tx, actor.orgId, projectId))) throw new RefusedError(`Project "${projectId}" was not found.`);
    const unfinished = await tx.select().from(agentRuns)
      .where(and(eq(agentRuns.projectId, projectId), eq(agentRuns.status, "running")));
    const active = unfinished.find((run) => !isInterrupted(run));
    if (active) {
      // Two runs at once would each miss the other's draft and bill the same work twice.
      throw new RefusedError(`${active.id} is still working on this project. If it was stopped partway, try again 10 minutes after it started.`);
    }
    if ((await recentSpendMicros(tx, actor.orgId)) + RUN_LIMIT_MICROS > dailyLimitMicros) {
      throw new RefusedError("The agent has reached its daily spending limit. Try again later, or raise SCOPECATCH_DAILY_LIMIT_USD.");
    }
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
