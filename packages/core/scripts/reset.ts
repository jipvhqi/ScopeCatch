import { localDb, resetAndSeed } from "../src/index.ts";

await localDb()(resetAndSeed);
console.log("Demo data reset.");
