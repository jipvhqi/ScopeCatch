import { and, asc, eq, getTableColumns, max } from "drizzle-orm";
import { audited } from "./audit.ts";
import { PM_APPROVAL_LIMIT_CENTS, RefusedError, requirePermission, type Actor } from "./auth.ts";
import type { Db, DbLike } from "./db/client.ts";
import { changeOrderLines, changeOrders, costItems, projects, type Citation } from "./db/schema.ts";
import { formatCents } from "./money.ts";
import { linesFromCatalog, priceDocument } from "./pricing.ts";
import { remember } from "./memory.ts";
import { containsQuote } from "./quotes.ts";
import { getProject, getProjectRecords, getSignedEstimate, listCatalog } from "./queries.ts";

/** What an agent may propose. It names work and evidence; it never names a price. */
export interface ChangeOrderDraft {
  title: string;
  reason: string;
  scheduleImpactDays: number | null;
  lines: {
    code: string;
    quantity: number;
    unit: string;
    area?: string | undefined;
    citations: Citation[];
  }[];
}

export async function getChangeOrder(db: DbLike, orgId: string, id: string) {
  const [row] = await db
    .select({ order: getTableColumns(changeOrders), project: getTableColumns(projects) })
    .from(changeOrders)
    .innerJoin(projects, eq(projects.id, changeOrders.projectId))
    .where(and(eq(changeOrders.id, id), eq(projects.orgId, orgId)));
  if (!row) return null;
  const lines = await db
    .select({ ...getTableColumns(changeOrderLines), code: costItems.code })
    .from(changeOrderLines)
    .leftJoin(costItems, eq(costItems.id, changeOrderLines.costItemId))
    .where(eq(changeOrderLines.changeOrderId, id))
    .orderBy(asc(changeOrderLines.position));
  return { ...row.order, projectName: row.project.name, ...priceDocument(lines, row.project) };
}

export type ChangeOrder = NonNullable<Awaited<ReturnType<typeof getChangeOrder>>>;

export async function listChangeOrders(db: DbLike, orgId: string, projectId?: string): Promise<ChangeOrder[]> {
  const rows = await db
    .select({ id: changeOrders.id })
    .from(changeOrders)
    .innerJoin(projects, eq(projects.id, changeOrders.projectId))
    .where(and(eq(projects.orgId, orgId), projectId ? eq(projects.id, projectId) : undefined))
    .orderBy(asc(changeOrders.projectId), asc(changeOrders.number));
  const orders: ChangeOrder[] = [];
  for (const { id } of rows) orders.push((await getChangeOrder(db, orgId, id))!);
  return orders;
}

export function draftChangeOrder(db: Db, actor: Actor, projectId: string, draft: ChangeOrderDraft) {
  return audited(db, actor, "change_order.draft", projectId, async (tx) => {
    requirePermission(actor, "draft");
    const lines = await buildLines(tx, actor.orgId, projectId, draft);
    const [last] = await tx
      .select({ number: max(changeOrders.number) })
      .from(changeOrders)
      .where(eq(changeOrders.projectId, projectId));
    const number = (last?.number ?? 0) + 1;
    const id = `co_${projectId.replace("proj_", "")}_${number}`;
    await tx.insert(changeOrders).values({ id, projectId, number, ...headerOf(draft) });
    await insertLines(tx, id, lines);
    return outcome(await mustGet(tx, actor.orgId, id));
  });
}

export function reviseChangeOrder(db: Db, actor: Actor, id: string, revision: number, draft: ChangeOrderDraft) {
  return audited(db, actor, "change_order.revise", id, async (tx) => {
    requirePermission(actor, "draft");
    const current = await mustGet(tx, actor.orgId, id);
    requireDraftAt(current, revision);
    const lines = await buildLines(tx, actor.orgId, current.projectId, draft);
    await tx.update(changeOrders)
      .set({ ...headerOf(draft), revision: revision + 1 })
      .where(eq(changeOrders.id, id));
    await tx.delete(changeOrderLines).where(eq(changeOrderLines.changeOrderId, id));
    await insertLines(tx, id, lines);
    return outcome(await mustGet(tx, actor.orgId, id));
  });
}

/** Says why a total is too large for this person to approve, or null if it isn't. */
export function overApprovalLimit(actor: Actor, totalCents: number): string | null {
  // Compare the absolute value: a large credit needs the owner as much as a large charge.
  if (actor.role !== "project_manager" || Math.abs(totalCents) <= PM_APPROVAL_LIMIT_CENTS) return null;
  return `${formatCents(totalCents)} is over the project manager limit of ${formatCents(PM_APPROVAL_LIMIT_CENTS)}. An owner must approve it.`;
}

/** `revision` is the one the person actually read, so a later edit can't slip through. */
export function approveChangeOrder(db: Db, actor: Actor, id: string, revision: number) {
  return audited(db, actor, "change_order.approve", id, async (tx) => {
    requirePermission(actor, "approve");
    const current = await mustGet(tx, actor.orgId, id);
    requireDraftAt(current, revision);
    const overLimit = overApprovalLimit(actor, current.totalCents);
    if (overLimit) throw new RefusedError(overLimit);
    await tx.update(changeOrders)
      .set({ status: "approved", approvedBy: actor.userId, approvedAt: new Date() })
      .where(eq(changeOrders.id, id));
    return outcome(await mustGet(tx, actor.orgId, id));
  });
}

export function rejectChangeOrder(db: Db, actor: Actor, id: string, revision: number, reason: string) {
  return audited(db, actor, "change_order.reject", id, async (tx) => {
    requirePermission(actor, "approve");
    const current = await mustGet(tx, actor.orgId, id);
    requireDraftAt(current, revision);
    await tx.update(changeOrders).set({ status: "void" }).where(eq(changeOrders.id, id));
    // Why a person said no is the most useful thing to remember.
    if (reason.trim()) await remember(tx, actor.orgId, current, `Rejected before sending: ${reason.trim()}`, "not_billed");
    return outcome(await mustGet(tx, actor.orgId, id), { reason });
  });
}

/**
 * Turns an approved change order back into a draft so it can be corrected.
 * The revision goes up, so nobody can approve it again without rereading it.
 */
export function reopenChangeOrder(db: Db, actor: Actor, id: string, revision: number, reason: string) {
  return audited(db, actor, "change_order.reopen", id, async (tx) => {
    requirePermission(actor, "approve");
    if (!reason.trim()) throw new RefusedError("Give a reason for reopening.");
    const current = await mustGet(tx, actor.orgId, id);
    if (current.status !== "approved") {
      throw new RefusedError(`${id} is ${current.status}. Only an approved change order that hasn't been sent can be reopened.`);
    }
    requireRevision(current, revision);
    await tx.update(changeOrders)
      .set({ status: "draft", revision: revision + 1, approvedBy: null, approvedAt: null })
      .where(eq(changeOrders.id, id));
    return outcome(await mustGet(tx, actor.orgId, id), { reason, previouslyApprovedBy: current.approvedBy });
  });
}

/** Simulated: records the send but contacts nobody. */
export function sendChangeOrder(db: Db, actor: Actor, id: string) {
  return audited(db, actor, "change_order.send", id, async (tx) => {
    requirePermission(actor, "send");
    const current = await mustGet(tx, actor.orgId, id);
    if (current.status !== "approved") {
      throw new RefusedError(
        current.status === "draft"
          ? `${id} has not been approved. A person must review and approve it before it can be sent.`
          : `${id} is ${current.status}, so it cannot be sent.`,
      );
    }
    await tx.update(changeOrders).set({ status: "sent" }).where(eq(changeOrders.id, id));
    const work = current.lines.map((l) => `${l.description} (${l.quantityMilli / 1000} ${l.unit})`).join(", ");
    await remember(tx, actor.orgId, current, `Sent to the client: ${work}.`, "billed");
    return outcome(await mustGet(tx, actor.orgId, id), { simulated: true });
  });
}

const headerOf = ({ title, reason, scheduleImpactDays }: ChangeOrderDraft) => ({ title, reason, scheduleImpactDays });

function outcome(order: ChangeOrder, extra: Record<string, unknown> = {}) {
  return {
    result: order,
    target: order.id,
    detail: { revision: order.revision, status: order.status, totalCents: order.totalCents, ...extra },
  };
}

async function mustGet(tx: DbLike, orgId: string, id: string): Promise<ChangeOrder> {
  const order = await getChangeOrder(tx, orgId, id);
  if (!order) throw new RefusedError(`Change order "${id}" was not found.`);
  return order;
}

function requireDraftAt(order: ChangeOrder, revision: number): void {
  if (order.status !== "draft") {
    const hint = order.status === "approved" ? " A person can reopen it." : "";
    throw new RefusedError(`${order.id} is ${order.status}, so it is locked.${hint}`);
  }
  requireRevision(order, revision);
}

function requireRevision(order: ChangeOrder, revision: number): void {
  if (order.revision !== revision) {
    throw new RefusedError(
      `${order.id} is now at revision ${order.revision}, not ${revision}. Read it again before continuing.`,
    );
  }
}

async function buildLines(tx: DbLike, orgId: string, projectId: string, draft: ChangeOrderDraft) {
  const project = await getProject(tx, orgId, projectId);
  if (!project) throw new RefusedError(`Project "${projectId}" was not found.`);
  if (draft.lines.length === 0) throw new RefusedError("A change order needs at least one line.");
  await checkCitations(tx, orgId, projectId, draft);

  const catalog = await listCatalog(tx, orgId);
  const unitByCode = new Map(catalog.map((item) => [item.code, item.unit]));
  return linesFromCatalog(draft.lines, catalog, project.markupBps).map(({ code, ...line }, i) => ({
    ...line,
    unit: unitByCode.get(code)!,
    area: draft.lines[i]!.area ?? null,
    citations: draft.lines[i]!.citations,
  }));
}

async function insertLines(tx: DbLike, id: string, lines: Awaited<ReturnType<typeof buildLines>>) {
  await tx.insert(changeOrderLines).values(
    lines.map((line, i) => ({ ...line, id: `${id}_${i + 1}`, changeOrderId: id, position: i + 1 })),
  );
}

/**
 * Every line must quote a real record from this project, word for word. A photo
 * may be cited too, but only next to a site note: nobody can check what a model
 * says it saw, so a photo alone never justifies a charge.
 */
async function checkCitations(tx: DbLike, orgId: string, projectId: string, draft: ChangeOrderDraft) {
  const records = (await getProjectRecords(tx, orgId, projectId))!;
  const estimate = await getSignedEstimate(tx, orgId, projectId);
  const photoIds = new Set(records.photos.map((p) => p.id));
  const texts: Record<Exclude<Citation["source"], "site_photo">, Map<string, string>> = {
    site_note: new Map(records.notes.map((n) => [n.id, n.body])),
    contract_clause: new Map(records.clauses.map((c) => [c.id, `${c.title} ${c.body}`])),
    estimate_line: new Map(estimate?.lines.map((l) => [l.id, `${l.description} ${l.area ?? ""}`])),
  };
  for (const line of draft.lines) {
    if (line.citations.length === 0) throw new RefusedError(`${line.code} needs at least one citation.`);
    const sources = line.citations.map((c) => c.source);
    if (sources.includes("site_photo") && !sources.includes("site_note")) {
      throw new RefusedError(`${line.code} relies on a photo alone. Also quote a site note that supports it, or ask a person instead.`);
    }
    for (const { source, id, quote } of line.citations) {
      if (source === "site_photo") {
        if (!photoIds.has(id)) throw new RefusedError(`${line.code} cites site_photo "${id}", which is not in this project.`);
        continue;
      }
      const text = texts[source].get(id);
      if (text === undefined) throw new RefusedError(`${line.code} cites ${source} "${id}", which is not in this project.`);
      if (!containsQuote(text, quote)) {
        throw new RefusedError(`${line.code} cites words that are not in ${id}: "${quote}". Quote it exactly.`);
      }
    }
  }
}
