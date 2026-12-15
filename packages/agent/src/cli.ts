/** npm run agent -- proj_maple */
import { localDb } from "@scopecatch/core";
import { reviewProject } from "./agent.ts";
import { providerFromEnv } from "./gateway.ts";

const projectId = process.argv[2];
if (!projectId) {
  console.error("Usage: npm run agent -- <project id>, such as proj_maple, proj_cedar or proj_harbor");
  process.exit(1);
}
const model = process.env.SCOPECATCH_MODEL;
console.log(`Reviewing ${projectId}. This calls Claude, on your plan or your API key.\n`);
const { runId, billing, schedule } = await reviewProject({
  withDb: localDb(),
  userId: process.env.SCOPECATCH_USER ?? "user_pm",
  projectId,
  provider: providerFromEnv(),
  ...(model && { model }),
}).catch((error: Error): never => {
  console.error(`The review failed: ${error.message}\nIf it got as far as starting, the run is listed in the web app: npm run web`);
  process.exit(1);
});
const { review, changeOrder, refusals } = billing;

for (const p of review.photo_observations) console.log(`[${p.photo_id}] ${p.shows}`);
for (const f of review.findings) console.log(`[${f.decision}] ${f.summary}\n    ${f.explanation}`);
for (const question of review.questions) console.log(`[question] ${question}`);
for (const reason of refusals) console.log(`[corrected] ${reason}`);
if (changeOrder) {
  const money = (amount: string) => amount.replace(/^(-?)/, "$1$$");
  console.log(`\nDrafted ${changeOrder.id} for ${money(changeOrder.total)}`);
  for (const l of changeOrder.lines) console.log(`    ${l.description}, ${l.quantity} ${l.unit}: ${money(l.price)}`);
  console.log(`Review it with: npm run review -- ${changeOrder.id}`);
} else {
  console.log("\nNothing to bill, so no change order was drafted.");
}

console.log("\nSchedule");
if ("error" in schedule) {
  console.log(`    Could not be reviewed: ${schedule.error}`);
} else {
  for (const d of schedule.proposed) {
    console.log(`    ${d.cause}: +${d.addedWorkDays} work days. Finish would be ${d.finishIfApplied}.`);
    console.log(`    Decide with: npm run review -- ${d.id}`);
  }
  for (const question of schedule.questions) console.log(`    [question] ${question}`);
  for (const reason of schedule.refusals) console.log(`    [refused] ${reason}`);
  if (schedule.proposed.length + schedule.questions.length + schedule.refusals.length === 0) console.log("    No new delays.");
}

const usages = [billing.usage, ..."usage" in schedule ? [schedule.usage] : []];
const sum = (key: "inputTokens" | "outputTokens") => usages.reduce((total, u) => total + u[key], 0);
console.log(`\n${sum("inputTokens")} input and ${sum("outputTokens")} output tokens`);
console.log(`See every step: npm run web, then http://127.0.0.1:4317/#/runs/${runId}`);
