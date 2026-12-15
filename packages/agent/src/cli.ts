/** npm run agent -- proj_maple */
import { localDb } from "@scopecatch/core";
import { reviewProject } from "./agent.ts";
import { claudeCli } from "./gateway.ts";

const projectId = process.argv[2];
if (!projectId) {
  console.error("Usage: npm run agent -- <project id>, such as proj_maple, proj_cedar or proj_harbor");
  process.exit(1);
}
const model = process.env.SCOPECATCH_MODEL;
console.log(`Reviewing ${projectId}. This calls Claude and counts against your plan's limits.\n`);
const { review, changeOrder, refusals, usage } = await reviewProject({
  withDb: localDb(),
  userId: process.env.SCOPECATCH_USER ?? "user_pm",
  projectId,
  provider: claudeCli,
  ...(model && { model }),
});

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
console.log(`\n${usage.inputTokens} input and ${usage.outputTokens} output tokens, ${(usage.latencyMs / 1000).toFixed(1)}s`);
