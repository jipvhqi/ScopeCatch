import { createHash } from "node:crypto";
import { and, count, eq, getTableColumns } from "drizzle-orm";
import sharp from "sharp";
import { audited } from "./audit.ts";
import { RefusedError, requirePermission, type Actor } from "./auth.ts";
import type { Db, DbLike } from "./db/client.ts";
import { projects, siteNotes, sitePhotos } from "./db/schema.ts";
import { getProject } from "./queries.ts";

const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** Enough detail to judge site conditions without wasting model tokens. */
const MAX_EDGE_PX = 1568;
const ACCEPTED = new Set(["jpeg", "png", "webp"]);

export interface PhotoUpload {
  projectId: string;
  noteId: string | null;
  takenOn: string;
  caption: string;
  file: Uint8Array;
}

/** Cleans up and stores a photo. The original file, with any GPS data, is not kept. */
export function addSitePhoto(db: Db, actor: Actor, upload: PhotoUpload): Promise<string> {
  const { projectId, noteId, takenOn, caption, file } = upload;
  return audited(db, actor, "site_photo.add", projectId, async (tx) => {
    requirePermission(actor, "upload");
    if (!(await getProject(tx, actor.orgId, projectId))) {
      throw new RefusedError(`Project "${projectId}" was not found.`);
    }
    if (noteId) {
      const [note] = await tx.select({ id: siteNotes.id }).from(siteNotes)
        .where(and(eq(siteNotes.id, noteId), eq(siteNotes.projectId, projectId)));
      if (!note) throw new RefusedError(`Site note "${noteId}" is not in this project.`);
    }
    const originalSha256 = createHash("sha256").update(file).digest("hex");
    const [duplicate] = await tx.select({ id: sitePhotos.id }).from(sitePhotos)
      .where(and(eq(sitePhotos.projectId, projectId), eq(sitePhotos.originalSha256, originalSha256)));
    if (duplicate) throw new RefusedError(`That photo is already in this project as ${duplicate.id}.`);

    const data = await cleanPhoto(file);
    const [existing] = await tx.select({ n: count() }).from(sitePhotos).where(eq(sitePhotos.projectId, projectId));
    const id = `photo_${projectId.replace("proj_", "")}_${(existing?.n ?? 0) + 1}`;
    await tx.insert(sitePhotos).values({
      id, projectId, noteId, uploadedBy: actor.userId, takenOn, caption, mediaType: "image/jpeg", data, originalSha256,
    });
    return { result: id, target: id, detail: { noteId, originalSha256 } };
  });
}

/**
 * Trusts the file's contents, not its name. Turns it upright, shrinks it and
 * saves it as a new JPEG. sharp drops all metadata unless told to keep it.
 */
async function cleanPhoto(file: Uint8Array): Promise<Uint8Array> {
  if (file.byteLength > MAX_FILE_BYTES) throw new RefusedError("Photos can be at most 20 MB.");
  let format: string | undefined;
  try {
    format = (await sharp(file).metadata()).format;
    if (format && ACCEPTED.has(format)) {
      return await sharp(file)
        .rotate()
        .resize({ width: MAX_EDGE_PX, height: MAX_EDGE_PX, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "white" })
        .jpeg({ quality: 82 })
        .toBuffer();
    }
  } catch {
    throw new RefusedError("That file could not be read as a photo.");
  }
  throw new RefusedError(`Photos must be JPEG, PNG or WebP, not ${format ?? "an unknown format"}. iPhone HEIC photos need converting first.`);
}

export async function getSitePhoto(db: DbLike, orgId: string, id: string) {
  const [photo] = await db
    .select(getTableColumns(sitePhotos))
    .from(sitePhotos)
    .innerJoin(projects, eq(projects.id, sitePhotos.projectId))
    .where(and(eq(sitePhotos.id, id), eq(projects.orgId, orgId)));
  return photo ?? null;
}
