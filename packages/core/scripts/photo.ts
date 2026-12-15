/** npm run photo -- proj_maple ~/Desktop/rot.jpg --note note_maple_subfloor --caption "By the old toilet" */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { addSitePhoto, loadActor, localDb, RefusedError } from "../src/index.ts";

const { positionals: [projectId, path], values } = parseArgs({
  allowPositionals: true,
  options: {
    note: { type: "string" },
    caption: { type: "string", default: "" },
    // Today in the local time zone, as YYYY-MM-DD.
    taken: { type: "string", default: new Date().toLocaleDateString("en-CA") },
  },
});
if (!projectId || !path) {
  console.error('Usage: npm run photo -- <project id> <file> [--note <note id>] [--caption "..."] [--taken YYYY-MM-DD]');
  process.exit(1);
}
try {
  // npm runs this from the package folder, so resolve the path from where the user typed it.
  const file = readFileSync(resolve(process.env.INIT_CWD ?? ".", path));
  const id = await localDb()(async (db) =>
    addSitePhoto(db, await loadActor(db, process.env.SCOPECATCH_USER ?? "user_field", "human"), {
      projectId, noteId: values.note ?? null, takenOn: values.taken, caption: values.caption, file,
    }));
  console.log(`Added ${id}. Location data was removed.`);
} catch (error) {
  if (!(error instanceof RefusedError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
