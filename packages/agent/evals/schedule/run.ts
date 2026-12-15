/**
 * Does the schedule specialist find the right delays?
 *   npm run eval:schedule                replay saved replies
 *   npm run eval:schedule -- --live      call the model again
 */
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { loadActor, openDb, proposeDelay, resetAndSeed, schema } from "@scopecatch/core";
import { reviewSchedule, type ScheduleResult } from "../../src/agent.ts";
import { providerFromEnv, DEFAULT_MODEL, recording, replay } from "../../src/gateway.ts";
import { SCHEDULE_CASES, type ScheduleCase } from "./cases.ts";

const RECORDINGS = fileURLToPath(new URL("../../recordings/schedule", import.meta.url));
const live = process.argv.includes("--live");
const provider = live ? recording(providerFromEnv(), RECORDINGS) : replay(RECORDINGS);
const model = process.env.SCOPECATCH_MODEL ?? DEFAULT_MODEL;

function score(testCase: ScheduleCase, result: ScheduleResult): string[] {
  const problems = result.refusals.map((reason) => `refused: ${reason}`);
  const extra = [...result.proposed];
  for (const { on, days } of testCase.delays) {
    const i = extra.findIndex((d) => on.includes(d.taskId) && d.addedWorkDays === days);
    if (i < 0) problems.push(`missed ${on[0]} +${days}`);
    else extra.splice(i, 1);
  }
  for (const d of extra) problems.push(`should not delay ${d.taskId} by ${d.addedWorkDays}`);
  const asked = result.questions.length > 0;
  if (testCase.asks && !asked) problems.push("should have asked a question");
  if (!testCase.asks && asked) problems.push(`asked an unnecessary question: ${result.questions[0]}`);
  return problems;
}

async function runCase(testCase: ScheduleCase): Promise<ScheduleResult> {
  const { projectId, notes, recorded } = testCase;
  const { db, close } = await openDb();
  try {
    await resetAndSeed(db);
    await db.delete(schema.siteNotes).where(eq(schema.siteNotes.projectId, projectId));
    await db.insert(schema.siteNotes).values(notes.map(({ on, body }, i) => ({
      id: `note_${i + 1}`, projectId, authorId: "user_field", notedOn: on, body,
    })));
    if (recorded) {
      await proposeDelay(db, await loadActor(db, "user_pm", "agent"), projectId, {
        taskId: recorded.taskId, addedWorkDays: recorded.days, cause: "Recorded earlier", noteId: "note_1", quote: recorded.quote,
      });
    }
    return await reviewSchedule({ withDb: (work) => work(db), userId: "user_pm", projectId, provider, model });
  } finally {
    await close();
  }
}

let passed = 0;
let cost = 0;
const queue = [...SCHEDULE_CASES];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    let problems: string[];
    try {
      const result = await runCase(next);
      cost += result.usage.listCostUsd;
      problems = score(next, result);
    } catch (error) {
      problems = [(error as Error).message];
    }
    if (problems.length === 0) passed++;
    console.log(`${problems.length ? "FAIL" : "pass"}  ${next.id}`);
    for (const problem of problems) console.log(`        ${problem}`);
  }
}));
console.log(`\n${passed} of ${SCHEDULE_CASES.length} passed on ${model}${live ? "" : ", replayed"}. Equivalent API list price: $${cost.toFixed(2)}.`);
if (passed < SCHEDULE_CASES.length) process.exitCode = 1;
