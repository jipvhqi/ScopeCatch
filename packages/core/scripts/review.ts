/**
 * The human side of the approval gate. It is a separate command, not an MCP
 * tool, so the model has no tool that approves its own work.
 *
 *   npm run review                       list change orders
 *   npm run review -- co_maple_1         read one, then approve, reject or reopen it
 *   npm run review -- photo_maple_1      save a photo where you can open it
 *   npm run review -- audit              show recent activity
 */
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import {
  approveChangeOrder, formatCents, getChangeOrder, getSitePhoto, listAudit, listChangeOrders, loadActor, localDb,
  RefusedError, rejectChangeOrder, reopenChangeOrder,
} from "../src/index.ts";

const withDb = localDb();
const userId = process.env.SCOPECATCH_USER ?? "user_pm";
const [command] = process.argv.slice(2);

async function list() {
  const orders = await withDb(async (db) => listChangeOrders(db, (await loadActor(db, userId, "human")).orgId));
  if (orders.length === 0) console.log("No change orders yet.");
  for (const o of orders) {
    console.log(`${o.id.padEnd(14)} ${o.status.padEnd(9)} ${formatCents(o.totalCents).padStart(12)}  ${o.title}`);
  }
}

async function audit() {
  const entries = await withDb(async (db) => listAudit(db, (await loadActor(db, userId, "human")).orgId));
  for (const e of entries.reverse()) {
    const reason = typeof e.detail.reason === "string" ? `  ${e.detail.reason}` : "";
    console.log(`${e.at.toISOString()}  ${e.channel} for ${e.userId}  ${e.action} ${e.target}  ${e.outcome}${reason}`);
  }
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
  if (!process.stdin.isTTY) throw new RefusedError("Changing the status needs an interactive terminal.");

  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await prompt.question(`Type ${choices.join(" or ")}, or press Enter to leave it: `)).trim();
  const reason = answer === "reject" || answer === "reopen" ? await prompt.question("Reason: ") : "";
  prompt.close();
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
  else if (command.startsWith("photo_")) await photo(command);
  else await review(command);
} catch (error) {
  if (!(error instanceof RefusedError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
