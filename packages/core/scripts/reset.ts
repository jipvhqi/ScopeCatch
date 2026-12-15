import { DEFAULT_DATA_DIR, openDb, resetAndSeed } from "../src/index.ts";

const { db, close } = await openDb(DEFAULT_DATA_DIR);
await resetAndSeed(db);
await close();
console.log(`Demo data reset in ${DEFAULT_DATA_DIR}`);
