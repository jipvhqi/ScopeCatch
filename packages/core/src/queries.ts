import { and, asc, eq } from "drizzle-orm";
import type { DbLike } from "./db/client.ts";
import {
  contractClauses, costItems, estimateLines, estimates, projects, scheduleTasks, siteNotes, sitePhotos, users,
} from "./db/schema.ts";
import { priceDocument } from "./pricing.ts";

// Every query takes orgId, so one company can never read another's records.

export async function getProject(db: DbLike, orgId: string, projectId: string) {
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.orgId, orgId)));
  return project ?? null;
}

export function listProjects(db: DbLike, orgId: string) {
  return db.select().from(projects).where(eq(projects.orgId, orgId)).orderBy(asc(projects.name));
}

export function listPeople(db: DbLike, orgId: string) {
  return db.select().from(users).where(eq(users.orgId, orgId));
}

export function listCatalog(db: DbLike, orgId: string) {
  return db.select().from(costItems).where(eq(costItems.orgId, orgId)).orderBy(asc(costItems.code));
}

/** The agreed scope that site notes are compared against, with prices computed. */
export async function getSignedEstimate(db: DbLike, orgId: string, projectId: string) {
  const project = await getProject(db, orgId, projectId);
  if (!project) return null;
  const [estimate] = await db
    .select()
    .from(estimates)
    .where(and(eq(estimates.projectId, projectId), eq(estimates.status, "signed")));
  if (!estimate) return null;
  const lines = await db
    .select()
    .from(estimateLines)
    .where(eq(estimateLines.estimateId, estimate.id))
    .orderBy(asc(estimateLines.position));
  return { ...estimate, ...priceDocument(lines, project) };
}

/** Contract clauses, schedule, site notes and photo details (without image data), or null if the project isn't this company's. */
export async function getProjectRecords(db: DbLike, orgId: string, projectId: string) {
  if (!(await getProject(db, orgId, projectId))) return null;
  return {
    clauses: (await db.select().from(contractClauses).where(eq(contractClauses.projectId, projectId)))
      .sort((a, b) => a.section.localeCompare(b.section, "en", { numeric: true })), // 2.1 before 10.1
    tasks: await db.select().from(scheduleTasks)
      .where(eq(scheduleTasks.projectId, projectId)).orderBy(asc(scheduleTasks.startsOn)),
    notes: await db.select().from(siteNotes)
      .where(eq(siteNotes.projectId, projectId)).orderBy(asc(siteNotes.notedOn)),
    photos: await db
      .select({ id: sitePhotos.id, noteId: sitePhotos.noteId, takenOn: sitePhotos.takenOn, caption: sitePhotos.caption })
      .from(sitePhotos)
      .where(eq(sitePhotos.projectId, projectId)).orderBy(asc(sitePhotos.takenOn), asc(sitePhotos.id)),
  };
}
