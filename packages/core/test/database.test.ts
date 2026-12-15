import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  getProject, getSignedEstimate, listCatalog, listProjects, openDb, resetAndSeed, schema as s,
} from "../src/index.ts";

let handle: Awaited<ReturnType<typeof openDb>>;
beforeAll(async () => { handle = await openDb(); });
beforeEach(() => resetAndSeed(handle.db));
afterAll(() => handle.close());

/** Drizzle wraps driver errors, so check the Postgres constraint on the cause. */
async function violatedConstraint(query: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await query;
  } catch (error) {
    return ((error as Error).cause as { constraint?: string } | undefined)?.constraint;
  }
  return undefined;
}

const changeOrder = { id: "co_1", projectId: "proj_maple", number: 1, title: "Subfloor", reason: "Rot" };

describe("seed data", () => {
  it("loads every project type and can be reset repeatedly", async () => {
    await resetAndSeed(handle.db);
    const projects = await listProjects(handle.db, "org_alder");
    expect(new Set(projects.map((p) => p.kind))).toEqual(new Set(["interior_design", "new_construction", "remodel"]));
  });

  it("prices the signed Maple Street estimate to the hand-checked total", async () => {
    const estimate = await getSignedEstimate(handle.db, "org_alder", "proj_maple");
    // Cost: 1850 + 2400 + 325 + 460.80 + 2044 + 1295 + 855 + 780 + 651 = 10,660.80, plus 20% markup.
    // Tax: 8% of the marked-up materials, (325 + 460.80 + 1295) x 1.2 = 2,496.96.
    expect(estimate).toMatchObject({ costCents: 1_066_080, subtotalCents: 1_279_296, taxCents: 19_976, totalCents: 1_299_272 });
  });

  it("starts no task before the tasks it depends on", async () => {
    const tasks = new Map((await handle.db.select().from(s.scheduleTasks)).map((t) => [t.id, t]));
    for (const d of await handle.db.select().from(s.taskDependencies)) {
      const task = tasks.get(d.taskId)!;
      const before = tasks.get(d.dependsOnId)!;
      expect(task.projectId).toBe(before.projectId);
      expect(task.startsOn > before.startsOn, `${task.id} after ${before.id}`).toBe(true);
    }
  });
});

describe("guarantees", () => {
  it("hides one company's data from another", async () => {
    expect(await getProject(handle.db, "org_other", "proj_maple")).toBeNull();
    expect(await getSignedEstimate(handle.db, "org_other", "proj_maple")).toBeNull();
    expect(await listCatalog(handle.db, "org_other")).toEqual([]);
  });

  it("does not let a change order be sent without an approver", async () => {
    await handle.db.insert(s.changeOrders).values(changeOrder);
    const send = handle.db.update(s.changeOrders).set({ status: "sent" }).where(eq(s.changeOrders.id, "co_1"));
    expect(await violatedConstraint(send)).toBe("change_orders_approval_required");

    await handle.db.update(s.changeOrders)
      .set({ status: "sent", approvedBy: "user_pm", approvedAt: new Date() })
      .where(eq(s.changeOrders.id, "co_1"));
  });

  it("allows only one signed estimate per project", async () => {
    const second = handle.db.insert(s.estimates).values({
      id: "est_2", projectId: "proj_maple", version: 2, status: "signed", signedOn: "2026-11-01",
    });
    expect(await violatedConstraint(second)).toBe("estimates_one_signed_uq");
  });

  it("keeps signed prices fixed when the catalog changes", async () => {
    const before = await getSignedEstimate(handle.db, "org_alder", "proj_maple");
    await handle.db.update(s.costItems).set({ unitCostCents: 999_999 });
    const after = await getSignedEstimate(handle.db, "org_alder", "proj_maple");
    expect(after?.totalCents).toBe(before?.totalCents);
  });
});
