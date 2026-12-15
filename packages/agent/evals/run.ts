/**
 *   npm run eval                     replay saved model replies, free and offline
 *   npm run eval -- --new            call the model only where no reply is saved
 *   npm run eval -- --live           call the model again and save its replies
 *   npm run eval -- --no-memory      the same cases without past jobs, for comparison
 *   npm run eval -- --live <case>    one case only
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { addSitePhoto, draftChangeOrder, loadActor, openDb, resetAndSeed, schema } from "@scopecatch/core";
import { recordedEmbedder } from "./embeddings.ts";
import { reviewBilling } from "../src/agent.ts";
import { DEFAULT_MODEL, providerFromEnv, recording, recordMissing, replay, type ModelRequest, type Provider } from "../src/gateway.ts";
import { CASES, type EvalCase } from "./cases.ts";
import { score } from "./score.ts";

const RECORDINGS = fileURLToPath(new URL("../recordings", import.meta.url));
const CONCURRENCY = 3;

export async function runCase(testCase: EvalCase, provider: Provider, model = DEFAULT_MODEL, memory = true, effort?: ModelRequest["effort"]) {
  const { db, close } = await openDb(); // a fresh in-memory database per case
  try {
    await resetAndSeed(db);
    const { projectId, notes, photos = [], existing } = testCase;
    await db.delete(schema.siteNotes).where(eq(schema.siteNotes.projectId, projectId));
    await db.insert(schema.siteNotes).values(notes.map((body, i) => ({
      id: `note_${i + 1}`, projectId, authorId: "user_field", notedOn: "2026-11-04", body,
    })));
    const actor = await loadActor(db, "user_pm", "agent");
    for (const { file, note, caption } of photos) {
      await addSitePhoto(db, actor, {
        projectId, noteId: `note_${note}`, takenOn: "2026-11-04", caption,
        file: readFileSync(new URL(`photos/${file}`, import.meta.url)),
      });
    }
    if (existing) await draftChangeOrder(db, actor, projectId, existing);
    const result = await reviewBilling({ withDb: (work) => work(db), userId: "user_pm", projectId, provider, model, contract: testCase.contract ?? "auto", memory, embed: recordedEmbedder, ...(effort && { effort }) });
    return { result, problems: score(testCase, result) };
  } finally {
    await close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  const live = args.includes("--live");
  const fillIn = args.includes("--new");
  const memory = !args.includes("--no-memory");
  const only = args.find((arg) => !arg.startsWith("--"));
  const cases = CASES.filter((c) => !only || c.id === only);
  if (cases.length === 0) throw new Error(`No case is called "${only}".`);
  const model = process.env.SCOPECATCH_MODEL ?? DEFAULT_MODEL;
  const provider = live ? recording(providerFromEnv(), RECORDINGS)
    : fillIn ? recordMissing(providerFromEnv(), RECORDINGS)
    : replay(RECORDINGS);
  console.log(live || fillIn ? `${live ? "Live run" : "Filling in missing replies"} on ${model}` : `Replaying saved replies from ${model}. No model is being called.`);
  console.log(`Past jobs: ${memory ? "on" : "off"}`);

  const total = { passed: 0, questions: 0, inputTokens: 0, outputTokens: 0, listCostUsd: 0 };
  const queue = [...cases];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      try {
        const { result, problems } = await runCase(next, provider, model, memory);
        const { usage, refusals } = result;
        const corrected = refusals.length ? `, ${refusals.length} corrected` : "";
        console.log(`${problems.length ? "FAIL" : "pass"}  ${next.id.padEnd(40)} ${(usage.latencyMs / 1000).toFixed(1)}s${corrected}`);
        for (const problem of problems) console.log(`        ${problem}`);
        if (problems.length === 0) total.passed++;
        total.questions += result.review.questions.length;
        total.inputTokens += usage.inputTokens;
        total.outputTokens += usage.outputTokens;
        total.listCostUsd += usage.listCostUsd;
      } catch (error) {
        console.log(`FAIL  ${next.id.padEnd(40)} ${(error as Error).message}`);
      }
    }
  }));
  console.log(`\n${total.passed} of ${cases.length} passed. ${total.inputTokens} input and ${total.outputTokens} output tokens.`);
  // A passing run can still bury people in questions, so the volume is always shown.
  console.log(`${total.questions} questions asked in total.`);
  console.log(`Equivalent API list price: $${total.listCostUsd.toFixed(2)}${live ? "" : " when recorded"}.`);
  if (total.passed < cases.length) process.exitCode = 1;
}

if (import.meta.main) await main();
