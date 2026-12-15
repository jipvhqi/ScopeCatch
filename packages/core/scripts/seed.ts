/** Loads the demo data into an empty database. Unlike db:reset, it never erases anything. */
import { localDb, resetAndSeed, schema } from "../src/index.ts";

const loaded = await localDb()(async (db) => {
  if ((await db.select().from(schema.orgs).limit(1)).length > 0) return false;
  await resetAndSeed(db);
  return true;
});
console.log(loaded ? "Demo data loaded." : "This database already has data, so nothing was changed.");
