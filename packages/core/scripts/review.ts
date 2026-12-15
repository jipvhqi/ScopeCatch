/**
 * The human side of the approval gate. It is a separate command, not an MCP
 * tool, so the model has no tool that approves its own work.
 *
 *   npm run review                       list change orders
 *   npm run review -- co_maple_1         read one, then approve, reject or reopen it
 *   npm run review -- delay_cedar_1      see what a delay would move, then apply or dismiss it
 *   npm run review -- photo_maple_1      save a photo where you can open it
 *   npm run review -- audit              show recent activity
 */
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import {
  approveChangeOrder, decideDelay, formatCents, getSchedule, getChangeOrder, getSitePhoto, listAudit, listChangeOrders, listProjects, loadActor, localDb,
  RefusedError, rejectChangeOrder, reopenChangeOrder,
} from "../src/index.ts";

const withDb = localDb();
const userId = process.env.SCOPECATCH_USER ?? "user_pm";
const [command] = process.argv.slice(2);

async function list() {
  const { orders, schedules } = await withDb(async (db) => {
    const { orgId } = await loadActor(db, userId, "human");
    const schedules = [];
    for (const project of await listProjects(db, orgId)) {
      schedules.push({ name: project.name, ...(await getSchedule(db, orgId, project.id))! });
    }
    return { orders: await listChangeOrders(db, orgId), schedules };
  });
  if (orders.length === 0) console.log("No change orders yet.");
  for (const o of orders) {
    console.log(`${o.id.padEnd(14)} ${o.status.padEnd(9)} ${formatCents(o.totalCents).padStart(12)}  ${o.title}`);
  }
  for (const { name, delays } of schedules) {
    for (const d of delays) console.log(`${d.id.padEnd(14)} ${d.status.padEnd(9)} ${`+${d.addedWorkDays} days`.padStart(12)}  ${name}: ${d.cause}`);
  }
}

async function audit() {
  const entries = await withDb(async (db) => listAudit(db, (await loadActor(db, userId, "human")).orgId));
  for (const e of entries.reverse()) {
    const reason = typeof e.detail.reason === "string" ? `  ${e.detail.reason}` : "";
    console.log(`${e.at.toISOString()}  ${e.channel} for ${e.userId}  ${e.action} ${e.target}  ${e.outcome}${reason}`);
  }
}

async function delay(id: string) {
  const { found, before, after } = await withDb(async (db) => {
    const { orgId } = await loadActor(db, userId, "human");
    for (const project of await listProjects(db, orgId)) {
      const before = (await getSchedule(db, orgId, project.id))!;
      const found = before.delays.find((d) => d.id === id);
      if (found) return { found, before, after: (await getSchedule(db, orgId, project.id, { alsoApply: id }))! };
    }
    throw new RefusedError(`Delay "${id}" was not found.`);
  });
  const taskName = before.tasks.find((t) => t.id === found.taskId)?.name;
  console.log(`\n${taskName}: +${found.addedWorkDays} work days, ${found.status}\n${found.cause}\n  "${found.quote}" (${found.noteId})\n`);
  for (const [i, task] of after.tasks.entries()) {
    const old = before.tasks[i]!;
    const moved = old.startsOn !== task.startsOn || old.endsOn !== task.endsOn;
    console.log(`  ${task.name.padEnd(36)} ${old.startsOn} to ${old.endsOn}${moved ? `  ->  ${task.startsOn} to ${task.endsOn}` : ""}`);
  }
  console.log(`\n  Finish: ${before.finishesOn}${after.finishesOn === before.finishesOn ? ", unchanged" : ` -> ${after.finishesOn}`}\n`);
  if (found.status !== "proposed") return;
  const answer = await ask("Type apply or dismiss, or press Enter to leave it: ");
  if (answer !== "apply" && answer !== "dismiss") return console.log("No change made.");
  await withDb(async (db) =>
    decideDelay(db, await loadActor(db, userId, "human"), id, answer === "apply" ? "applied" : "dismissed"));
  console.log(`${id} is now ${answer === "apply" ? "applied" : "dismissed"}.`);
}

async function ask(question: string): Promise<string> {
  if (!process.stdin.isTTY) throw new RefusedError("Changing the status needs an interactive terminal.");
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await prompt.question(question)).trim();
  prompt.close();
  return answer;
}

async function photo(id: string) {
  const found = await withDb(async (db) => getSitePhoto(db, (await loadActor(db, userId, "human")).orgId, id));
  if (!found) throw new RefusedError(`Photo "${id}" was not found.`);
  const file = join(tmpdir(), `${found.id}.jpg`);
  writeFileSync(file, found.data);
  console.log(`${found.takenOn}  ${found.caption}\n${file}`);
}

async function review(id: string) {
  const order = await withDb(async (db) => getChangeOrder(db, (await loadActor(db, userId, "human")).orgId, id));
  if (!order) throw new RefusedError(`Change order "${id}" was not found.`);

  console.log(`\n${order.projectName}: ${order.title}\n${order.reason}\n`);
  for (const line of order.lines) {
    console.log(`  ${line.description}, ${line.quantityMilli / 1000} ${line.unit}: ${formatCents(line.priceCents)}`);
    for (const c of line.citations) {
      console.log(c.source === "site_photo"
        ? `      AI's description of ${c.id}, check it yourself: ${c.quote}`
        : `      "${c.quote}" (${c.id})`);
    }
  }
  const schedule = order.scheduleImpactDays === null ? "NOT ESTIMATED" : `+${order.scheduleImpactDays} work days`;
  console.log(`\n  Tax ${formatCents(order.taxCents)}, total ${formatCents(order.totalCents)}, schedule ${schedule}`);
  console.log(`  Revision ${order.revision}, ${order.status}\n`);
  const choices = { draft: ["approve", "reject"], approved: ["reopen"] }[order.status as string];
  if (!choices) return;
  const answer = await ask(`Type ${choices.join(" or ")}, or press Enter to leave it: `);
  const reason = answer === "reject" || answer === "reopen" ? await ask("Reason: ") : "";
  if (!choices.includes(answer)) return console.log("No change made.");

  const updated = await withDb(async (db) => {
    const actor = await loadActor(db, userId, "human");
    if (answer === "approve") return approveChangeOrder(db, actor, id, order.revision);
    const decide = answer === "reject" ? rejectChangeOrder : reopenChangeOrder;
    return decide(db, actor, id, order.revision, reason);
  });
  console.log(`${updated.id} is now ${updated.status}, revision ${updated.revision}.`);
}

try {
  if (!command) await list();
  else if (command === "audit") await audit();
  else if (command.startsWith("delay_")) await delay(command);
  else if (command.startsWith("photo_")) await photo(command);
  else await review(command);
} catch (error) {
  if (!(error instanceof RefusedError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
