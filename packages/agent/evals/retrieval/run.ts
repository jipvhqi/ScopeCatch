/**
 * Does section picking find every clause that matters?
 *   npm run eval:contract                replay saved replies
 *   npm run eval:contract -- --live      call the model again
 */
import { fileURLToPath } from "node:url";
import { openDb, getProjectRecords, resetAndSeed } from "@scopecatch/core";
import { selectSections } from "../../src/contract.ts";
import { providerFromEnv, recording, replay } from "../../src/gateway.ts";
import { RETRIEVAL_CASES } from "./cases.ts";

const RECORDINGS = fileURLToPath(new URL("../../recordings/retrieval", import.meta.url));
const live = process.argv.includes("--live");
const provider = live ? recording(providerFromEnv(), RECORDINGS) : replay(RECORDINGS);

const { db, close } = await openDb();
await resetAndSeed(db);
const { clauses } = (await getProjectRecords(db, "org_alder", "proj_birch"))!;
await close();

let covered = 0;
let picked = 0;
const queue = [...RETRIEVAL_CASES];
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { note, needs } = next;
    const sections = await selectSections(provider, clauses, `<site_notes>\n${note}\n</site_notes>`);
    const missed = needs.filter((section) => !sections.includes(section));
    picked += sections.length;
    if (missed.length === 0) covered++;
    else console.log(`missed ${missed.join(", ")}: ${note}`);
  }
}));
console.log(`${live ? "Live run" : "Replay"}: every needed clause was found for ${covered} of ${RETRIEVAL_CASES.length} notes.`);
console.log(`Average ${(picked / RETRIEVAL_CASES.length).toFixed(1)} of ${clauses.length} sections picked.`);
if (covered < RETRIEVAL_CASES.length) process.exitCode = 1;
