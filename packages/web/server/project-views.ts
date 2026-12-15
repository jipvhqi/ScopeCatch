import {
  can, DAILY_LIMIT_MICROS, getProject, getProjectRecords, getRun, isInterrupted, listPeople, listRuns, recentSpendMicros,
  type Actor, type Db,
} from "@scopecatch/core";

export interface ProjectItem { id: string; name: string }
interface Photo { id: string; caption: string }

export interface ProjectView extends ProjectItem {
  client: string;
  /** Newest first. */
  notes: { id: string; date: string; author: string; body: string; photos: Photo[] }[];
  otherPhotos: Photo[];
  /** What the last finished run asked, and whether notes or photos were added since. */
  asked: { runId: string; questions: string[]; newRecordsSince: boolean } | null;
  activeRunId: string | null;
  spending: { used: string; limit: string };
  canAdd: boolean;
}

const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;

export async function projectView(db: Db, actor: Actor, id: string): Promise<ProjectView | null> {
  const project = await getProject(db, actor.orgId, id);
  if (!project) return null;
  const { notes, photos } = (await getProjectRecords(db, actor.orgId, id))!;
  const people = await listPeople(db, actor.orgId);
  const runs = (await listRuns(db, actor.orgId, 100)).filter((run) => run.projectId === id);
  const last = runs.find((run) => run.status === "succeeded");
  const photosOf = (noteId: string | null) =>
    photos.filter((p) => p.noteId === noteId).map(({ id, caption }) => ({ id, caption }));

  return {
    id, name: project.name, client: project.clientName,
    notes: notes.toReversed().map((n) => ({
      id: n.id, date: n.notedOn, body: n.body, photos: photosOf(n.id),
      author: people.find((p) => p.id === n.authorId)?.name ?? n.authorId,
    })),
    otherPhotos: photosOf(null),
    asked: last ? {
      runId: last.id,
      questions: [...last.outcome.billing?.questions ?? [], ...last.outcome.schedule?.questions ?? []],
      newRecordsSince: await addedSince(db, actor, last.id, notes.map((n) => n.id), photos.map((p) => p.id)),
    } : null,
    activeRunId: runs.find((run) => run.status === "running" && !isInterrupted(run))?.id ?? null,
    spending: { used: dollars(await recentSpendMicros(db, actor.orgId)), limit: dollars(DAILY_LIMIT_MICROS) },
    canAdd: can(actor, "upload"),
  };
}

/** Compares with the records that run was given, since notes carry the date of the event, not when they were typed. */
async function addedSince(db: Db, actor: Actor, runId: string, noteIds: string[], photoIds: string[]): Promise<boolean> {
  const steps = (await getRun(db, actor.orgId, runId))!.steps.filter((s) => s.kind === "model" && s.specialist === "billing");
  const prompt = String(steps.at(-1)?.input.prompt ?? "");
  return [...noteIds, ...photoIds].some((id) => !prompt.includes(`"${id}"`));
}
