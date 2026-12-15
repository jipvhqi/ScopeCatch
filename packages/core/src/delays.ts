import { and, asc, count, eq, ne } from "drizzle-orm";
import { audited } from "./audit.ts";
import { RefusedError, requirePermission, type Actor } from "./auth.ts";
import type { Db, DbLike } from "./db/client.ts";
import { projects, scheduleDelays, scheduleTasks, siteNotes, taskDependencies } from "./db/schema.ts";
import { getProject } from "./queries.ts";
import { containsQuote } from "./quotes.ts";
import { applyDelays, workDaysBetween } from "./schedule.ts";

/** The schedule as it stands: the plan plus applied delays. `alsoApply` previews one more. */
export async function getSchedule(db: DbLike, orgId: string, projectId: string, options: { alsoApply?: string } = {}) {
  if (!(await getProject(db, orgId, projectId))) return null;
  const tasks = await db.select().from(scheduleTasks)
    .where(eq(scheduleTasks.projectId, projectId)).orderBy(asc(scheduleTasks.startsOn), asc(scheduleTasks.id));
  const dependencies = await db
    .select({ taskId: taskDependencies.taskId, dependsOnId: taskDependencies.dependsOnId })
    .from(taskDependencies)
    .innerJoin(scheduleTasks, eq(scheduleTasks.id, taskDependencies.taskId))
    .where(eq(scheduleTasks.projectId, projectId));
  const delays = await db.select().from(scheduleDelays)
    .where(eq(scheduleDelays.projectId, projectId)).orderBy(asc(scheduleDelays.id));

  const plan = applyDelays(tasks, dependencies, []);
  const current = applyDelays(
    tasks, dependencies, delays.filter((d) => d.status === "applied" || d.id === options.alsoApply),
  );
  return {
    ...current,
    plannedFinish: plan.finishesOn,
    workDaysLate: plan.finishesOn && current.finishesOn ? workDaysBetween(plan.finishesOn, current.finishesOn) : 0,
    delays,
  };
}

export interface DelayProposal {
  taskId: string;
  addedWorkDays: number;
  cause: string;
  noteId: string;
  quote: string;
}

export function proposeDelay(db: Db, actor: Actor, projectId: string, proposal: DelayProposal) {
  return audited(db, actor, "delay.propose", projectId, async (tx) => {
    requirePermission(actor, "draft");
    const { taskId, addedWorkDays, cause, noteId, quote } = proposal;
    if (!(await getProject(tx, actor.orgId, projectId))) throw new RefusedError(`Project "${projectId}" was not found.`);
    if (!Number.isInteger(addedWorkDays) || addedWorkDays < 1) throw new RefusedError("Added work days must be a whole number above 0.");
    const [task] = await tx.select().from(scheduleTasks)
      .where(and(eq(scheduleTasks.id, taskId), eq(scheduleTasks.projectId, projectId)));
    if (!task) throw new RefusedError(`Task "${taskId}" is not in this project.`);
    const [note] = await tx.select().from(siteNotes)
      .where(and(eq(siteNotes.id, noteId), eq(siteNotes.projectId, projectId)));
    if (!note) throw new RefusedError(`Site note "${noteId}" is not in this project.`);
    if (!containsQuote(note.body, quote)) {
      throw new RefusedError(`These words are not in ${noteId}: "${quote}". Quote it exactly.`);
    }
    // The same lost days must not be counted twice, whoever reads the note next.
    const [duplicate] = await tx.select({ id: scheduleDelays.id }).from(scheduleDelays).where(and(
      eq(scheduleDelays.taskId, taskId), eq(scheduleDelays.noteId, noteId), ne(scheduleDelays.status, "dismissed"),
    ));
    if (duplicate) throw new RefusedError(`${duplicate.id} already covers this task and note.`);

    const [existing] = await tx.select({ n: count() }).from(scheduleDelays).where(eq(scheduleDelays.projectId, projectId));
    const id = `delay_${projectId.replace("proj_", "")}_${(existing?.n ?? 0) + 1}`;
    await tx.insert(scheduleDelays).values({ id, projectId, taskId, addedWorkDays, cause, noteId, quote });
    return { result: id, target: id, detail: { taskId, addedWorkDays } };
  });
}

/** Only a person may change the schedule, with the same right that approves change orders. */
export function decideDelay(db: Db, actor: Actor, id: string, decision: "applied" | "dismissed") {
  return audited(db, actor, `delay.${decision === "applied" ? "apply" : "dismiss"}`, id, async (tx) => {
    requirePermission(actor, "approve");
    const [row] = await tx.select({ delay: scheduleDelays }).from(scheduleDelays)
      .innerJoin(projects, eq(projects.id, scheduleDelays.projectId))
      .where(and(eq(scheduleDelays.id, id), eq(projects.orgId, actor.orgId)));
    if (!row) throw new RefusedError(`Delay "${id}" was not found.`);
    if (row.delay.status !== "proposed") throw new RefusedError(`${id} is already ${row.delay.status}.`);
    await tx.update(scheduleDelays).set({ status: decision, decidedBy: actor.userId }).where(eq(scheduleDelays.id, id));
    return { result: id, target: id, detail: { taskId: row.delay.taskId, addedWorkDays: row.delay.addedWorkDays } };
  });
}
