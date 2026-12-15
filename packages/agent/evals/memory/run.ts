/** Does the search bring up the past jobs worth seeing? Runs locally and calls no language model. */
import { openDb, resetAndSeed, searchPastJobs } from "@scopecatch/core";
import { recordedEmbedder } from "../embeddings.ts";
import { MEMORY_CASES } from "./cases.ts";

const { db, close } = await openDb();
await resetAndSeed(db);
let covered = 0;
for (const { note, useful } of MEMORY_CASES) {
  const found = (await searchPastJobs(db, "org_alder", recordedEmbedder, note)).map((p) => p.id);
  const missed = useful.filter((key) => !found.includes(`past_${key}`));
  if (missed.length === 0) covered++;
  else console.log(`missed ${missed.join(", ")}: ${note}`);
}
await close();
console.log(`Every useful past job was in the top 5 for ${covered} of ${MEMORY_CASES.length} notes.`);
if (covered < MEMORY_CASES.length) process.exitCode = 1;
