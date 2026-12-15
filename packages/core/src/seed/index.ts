import { sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import * as s from "../db/schema.ts";
import { linesFromCatalog } from "../pricing.ts";
import { HISTORY } from "./history.ts";
import { COST_ITEMS, ORG, OTHER_ORG, PROJECTS, USERS } from "./data.ts";

/** Wipes all data, then loads the demo projects. IDs are stable across runs. */
export async function resetAndSeed(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`truncate table ${s.orgs} cascade`);
    await tx.insert(s.orgs).values([ORG, OTHER_ORG]);
    await tx.insert(s.users).values(USERS);
    await tx.insert(s.costItems).values(COST_ITEMS);

    await tx.insert(s.pastJobs).values(HISTORY.map(([key, job, closedOn, situation, handling, outcome]) => ({
      id: `past_${key}`, orgId: ORG.id, job, closedOn, situation, handling, outcome,
    })));

    const catalog = COST_ITEMS.map((item) => ({ ...item, unit: item.unit as string }));
    const unitByCode = new Map(COST_ITEMS.map((item) => [item.code, item.unit]));

    for (const { project, signedOn, scope, clauses, tasks, notes } of PROJECTS) {
      const key = project.id.replace("proj_", "");
      const estimateId = `est_${key}_v1`;
      await tx.insert(s.projects).values(project);
      await tx.insert(s.estimates).values({
        id: estimateId, projectId: project.id, version: 1, status: "signed", signedOn,
      });

      const lines = linesFromCatalog(
        scope.map(([code, quantity]) => ({ code, quantity, unit: unitByCode.get(code) ?? "" })),
        catalog,
        project.markupBps,
      );
      await tx.insert(s.estimateLines).values(
        lines.map(({ code, ...line }, i) => ({
          ...line,
          id: `${estimateId}_${i + 1}`,
          estimateId,
          position: i + 1,
          area: scope[i]![2],
          unit: unitByCode.get(code)!,
        })),
      );
      await tx.insert(s.contractClauses).values(
        clauses.map(([section, title, body]) => ({
          id: `clause_${key}_${section.replace(".", "_")}`, projectId: project.id, section, title, body,
        })),
      );
      const taskId = (task: string) => `task_${key}_${task}`;
      await tx.insert(s.scheduleTasks).values(
        tasks.map(([task, name, startsOn, workDays]) => ({
          id: taskId(task), projectId: project.id, name, startsOn, workDays,
        })),
      );
      await tx.insert(s.taskDependencies).values(
        tasks.flatMap(([task, , , , dependsOn]) =>
          dependsOn.map((d) => ({ taskId: taskId(task), dependsOnId: taskId(d) })),
        ),
      );
      await tx.insert(s.siteNotes).values(
        notes.map(([note, authorId, notedOn, body]) => ({
          id: `note_${key}_${note}`, projectId: project.id, authorId, notedOn, body,
        })),
      );
    }
  });
}
