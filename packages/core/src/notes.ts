import { count, eq } from "drizzle-orm";
import { audited } from "./audit.ts";
import { RefusedError, requirePermission, type Actor } from "./auth.ts";
import type { Db } from "./db/client.ts";
import { siteNotes } from "./db/schema.ts";
import { getProject } from "./queries.ts";

const MAX_NOTE_LENGTH = 5000;

/** Today in this computer's time zone, as YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString("en-CA");

/**
 * Notes can't be edited or deleted, because change orders quote them as
 * evidence. To correct one, add another.
 */
export function addSiteNote(db: Db, actor: Actor, note: { projectId: string; notedOn: string; body: string }): Promise<string> {
  const { projectId, notedOn } = note;
  const body = note.body.trim();
  return audited(db, actor, "site_note.add", projectId, async (tx) => {
    requirePermission(actor, "upload");
    if (!(await getProject(tx, actor.orgId, projectId))) throw new RefusedError(`Project "${projectId}" was not found.`);
    if (!body) throw new RefusedError("Write something in the note.");
    if (body.length > MAX_NOTE_LENGTH) throw new RefusedError(`Notes can be at most ${MAX_NOTE_LENGTH.toLocaleString("en-US")} characters.`);
    const date = new Date(`${notedOn}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== notedOn) throw new RefusedError("Give the date the note is about.");
    if (notedOn > today()) throw new RefusedError("A note can't be dated in the future.");

    const [existing] = await tx.select({ n: count() }).from(siteNotes).where(eq(siteNotes.projectId, projectId));
    const id = `note_${projectId.replace("proj_", "")}_${(existing?.n ?? 0) + 1}`;
    await tx.insert(siteNotes).values({ id, projectId, authorId: actor.userId, notedOn, body });
    return { result: id, target: id, detail: { projectId } };
  });
}
