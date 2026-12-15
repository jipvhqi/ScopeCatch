import {
  can, findQuote, formatCents, getChangeOrder, getProject, getProjectRecords, getRunFor, getSignedEstimate, listAudit, listChangeOrders,
  listPeople, listRuns, overApprovalLimit, type Actor, type ChangeOrder, type Db,
} from "@scopecatch/core";

/** A piece of a record. `marked` pieces are the words the agent quoted. */
export interface Piece { text: string; marked: boolean }

export type Evidence =
  | { kind: "note"; id: string; date: string; author: string; body: Piece[] }
  | { kind: "clause"; id: string; section: string; title: Piece[]; body: Piece[] }
  | { kind: "estimate"; id: string; description: Piece[]; quantity: string; price: string }
  | { kind: "photo"; id: string; date: string; caption: string; aiDescriptions: string[] }
  | { kind: "missing"; id: string; quote: string };

export interface Charge {
  id: string;
  description: string;
  area: string | null;
  quantity: string;
  price: string;
  isCredit: boolean;
}

export interface QueueItem {
  id: string; number: number; project: string; title: string; status: ChangeOrder["status"]; total: string;
}

/** Why a button is unavailable, or null if it can be used. Absent when it doesn't apply to this status. */
export interface Actions { approve?: string | null; reject?: string | null; reopen?: string | null }

export interface Review extends QueueItem {
  projectId: string;
  client: string;
  reason: string;
  revision: number;
  scheduleImpactDays: number | null;
  /** Charges that rest on the same records are shown together, beside those records. */
  groups: { charges: Charge[]; evidence: Evidence[] }[];
  subtotal: string;
  tax: string;
  internal?: { cost: string; markup: string };
  actions: Actions;
  /**
   * The agent run that drafted this, or null if it was drafted another way. While
   * it waits for a decision, the questions come from the project's latest run,
   * which may have seen answers to the earlier ones.
   */
  run: { id: string; askedBy: string; questions: string[]; revisedSince: boolean } | null;
  history: { at: string; who: string; byAgent: boolean; action: string; refused: boolean; reason: string | null }[];
}

export async function queueView(db: Db, actor: Actor): Promise<QueueItem[]> {
  return (await listChangeOrders(db, actor.orgId)).map(queueItem);
}

const queueItem = (order: ChangeOrder): QueueItem => ({
  id: order.id, number: order.number, project: order.projectName, title: order.title,
  status: order.status, total: formatCents(order.totalCents),
});

export async function reviewView(db: Db, actor: Actor, id: string): Promise<Review | null> {
  const order = await getChangeOrder(db, actor.orgId, id);
  if (!order) return null;
  const project = (await getProject(db, actor.orgId, order.projectId))!;
  const people = await listPeople(db, actor.orgId);
  const run = await getRunFor(db, actor.orgId, id);
  const latest = run && order.status === "draft"
    ? (await listRuns(db, actor.orgId, 100)).find((r) => r.projectId === order.projectId && r.status === "succeeded") ?? run
    : run;
  const nameOf = (userId: string) => people.find((p) => p.id === userId)?.name ?? userId;

  return {
    ...queueItem(order),
    projectId: order.projectId,
    client: project.clientName,
    reason: order.reason,
    revision: order.revision,
    scheduleImpactDays: order.scheduleImpactDays,
    groups: await groupByEvidence(db, actor, order, nameOf),
    subtotal: formatCents(order.subtotalCents),
    tax: formatCents(order.taxCents),
    ...(can(actor, "view_costs") && {
      internal: { cost: formatCents(order.costCents), markup: formatCents(order.markupCents) },
    }),
    actions: actionsFor(actor, order),
    run: run && latest && {
      id: run.id,
      askedBy: latest.id,
      questions: [...latest.outcome.billing?.questions ?? [], ...latest.outcome.schedule?.questions ?? []],
      revisedSince: latest.id === run.id && order.revision > 1, // the agent always drafts revision 1
    },
    history: (await listAudit(db, actor.orgId, 50, id)).map((entry) => ({
      at: entry.at.toISOString(),
      who: nameOf(entry.userId),
      byAgent: entry.channel === "agent",
      action: entry.action.replace("change_order.", ""),
      refused: entry.outcome === "refused",
      reason: typeof entry.detail.reason === "string" && entry.detail.reason ? entry.detail.reason : null,
    })),
  };
}

/** Only decides what to show. The core library checks every rule again when a button is pressed. */
function actionsFor(actor: Actor, order: ChangeOrder): Actions {
  const blocked = can(actor, "approve") ? null : "Only a project manager or owner can decide this.";
  if (order.status === "draft") return { approve: blocked ?? overApprovalLimit(actor, order.totalCents), reject: blocked };
  if (order.status === "approved") return { reopen: blocked };
  return {};
}

async function groupByEvidence(db: Db, actor: Actor, order: ChangeOrder, nameOf: (id: string) => string) {
  const records = (await getProjectRecords(db, actor.orgId, order.projectId))!;
  const estimate = await getSignedEstimate(db, actor.orgId, order.projectId);

  const groups = new Map<string, { charges: Charge[]; quotes: Map<string, string[]> }>();
  for (const line of order.lines) {
    const ids = [...new Set(line.citations.map((c) => c.id))].sort();
    const key = ids.join(" ");
    const group = groups.get(key) ?? { charges: [], quotes: new Map(line.citations.map((c) => [c.id, []])) };
    groups.set(key, group);
    for (const { id, quote } of line.citations) group.quotes.get(id)!.push(quote);
    group.charges.push({
      id: line.id, description: line.description, area: line.area,
      quantity: `${line.quantityMilli / 1000} ${line.unit}`,
      price: formatCents(line.priceCents), isCredit: line.priceCents < 0,
    });
  }

  const evidence = (id: string, quotes: string[]): Evidence => {
    const note = records.notes.find((n) => n.id === id);
    if (note) return { kind: "note", id, date: note.notedOn, author: nameOf(note.authorId), body: mark([note.body], quotes)[0]! };
    const clause = records.clauses.find((c) => c.id === id);
    if (clause) {
      const [title, body] = mark([clause.title, clause.body], quotes);
      return { kind: "clause", id, section: clause.section, title: title!, body: body! };
    }
    const line = estimate?.lines.find((l) => l.id === id);
    if (line) {
      const [description, area] = mark([line.description, line.area ?? ""], quotes);
      return {
        kind: "estimate", id, description: line.area ? [...description!, { text: ", ", marked: false }, ...area!] : description!,
        quantity: `${line.quantityMilli / 1000} ${line.unit}`, price: formatCents(line.priceCents),
      };
    }
    const photo = records.photos.find((p) => p.id === id);
    if (photo) return { kind: "photo", id, date: photo.takenOn, caption: photo.caption, aiDescriptions: [...new Set(quotes)] };
    return { kind: "missing", id, quote: quotes.join(" ") };
  };

  // What happened comes first, then the terms that make it billable.
  const KIND_ORDER = ["note", "photo", "clause", "estimate", "missing"];
  return [...groups.values()].map(({ charges, quotes }) => ({
    charges,
    evidence: [...quotes].map(([id, q]) => evidence(id, q)).sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)),
  }));
}

/**
 * Splits a record into marked and unmarked pieces. The fields are joined with a
 * space, exactly as they were when the quote was checked, so a quote that runs
 * from one field into the next is marked in both.
 */
export function mark(fields: string[], quotes: string[]): Piece[][] {
  const text = fields.join(" ");
  const marked = new Array<boolean>(text.length).fill(false);
  for (const quote of quotes) {
    const found = findQuote(text, quote);
    if (found) marked.fill(true, found.start, found.end);
  }
  let offset = 0;
  return fields.map((field) => {
    const pieces: Piece[] = [];
    for (let i = 0; i < field.length; i++) {
      const last = pieces.at(-1);
      if (last && last.marked === marked[offset + i]) last.text += field[i];
      else pieces.push({ text: field[i]!, marked: marked[offset + i]! });
    }
    offset += field.length + 1;
    return pieces;
  });
}
