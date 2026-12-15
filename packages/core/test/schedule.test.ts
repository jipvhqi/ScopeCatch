import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addWorkDays, applyDelays, decideDelay, getSchedule, loadActor, openDb, proposeDelay, resetAndSeed,
  workDaysBetween, type Actor,
} from "../src/index.ts";

describe("work days", () => {
  it("skips weekends", () => {
    expect(addWorkDays("2026-11-06", 1)).toBe("2026-11-09"); // Friday to Monday
    expect(addWorkDays("2026-11-06", 0)).toBe("2026-11-06");
    expect(addWorkDays("2026-11-02", 10)).toBe("2026-11-16");
    expect(workDaysBetween("2026-11-06", "2026-11-09")).toBe(1);
    expect(workDaysBetween("2026-11-09", "2026-11-09")).toBe(0);
  });

  it("refuses circular dependencies instead of looping", () => {
    const task = (id: string) => ({ id, name: id, startsOn: "2026-11-02", workDays: 1 });
    const loop = [{ taskId: "a", dependsOnId: "b" }, { taskId: "b", dependsOnId: "a" }];
    expect(() => applyDelays([task("a"), task("b")], loop, [])).toThrow(/depends on itself/);
  });
});

describe("delays", () => {
  let handle: Awaited<ReturnType<typeof openDb>>;
  beforeAll(async () => { handle = await openDb(); });
  beforeEach(() => resetAndSeed(handle.db));
  afterAll(() => handle.close());

  const actor = (userId = "user_pm", channel: Actor["channel"] = "human") => loadActor(handle.db, userId, channel);
  const rain = {
    taskId: "task_cedar_framing", addedWorkDays: 2, cause: "Rain", noteId: "note_cedar_rain",
    quote: "Rained out Monday and Tuesday, no framing.",
  };
  const propose = async (extra = {}) => proposeDelay(handle.db, await actor("user_pm", "agent"), "proj_cedar", { ...rain, ...extra });
  const schedule = async () => (await getSchedule(handle.db, "org_alder", "proj_cedar"))!;

  it("starts with every seeded plan unchanged", async () => {
    for (const id of ["proj_maple", "proj_cedar", "proj_harbor", "proj_birch"]) {
      const { tasks, workDaysLate } = (await getSchedule(handle.db, "org_alder", id))!;
      expect(workDaysLate).toBe(0);
      const plan = await handle.db.query.scheduleTasks.findMany({ where: (t, { eq }) => eq(t.projectId, id) });
      for (const task of tasks) expect(task.startsOn).toBe(plan.find((p) => p.id === task.id)!.startsOn);
    }
  });

  it("moves dependent tasks, letting slack absorb what it can", async () => {
    await decideDelay(handle.db, await actor(), await propose(), "applied");
    const { tasks, workDaysLate } = await schedule();
    const dates = Object.fromEntries(tasks.map((t) => [t.id.replace("task_cedar_", ""), `${t.startsOn} ${t.endsOn}`]));
    expect(dates).toMatchObject({
      foundation: "2026-09-15 2026-09-30", // before the delay
      framing: "2026-10-01 2026-11-06", // was 11-04
      roof: "2026-11-09 2026-11-16", // was 11-05 to 11-12
      windows: "2026-11-09 2026-11-13",
      drywall: "2026-11-17 2026-12-04", // was 11-16: one of the two days fit in a gap
    });
    expect(workDaysLate).toBe(1);
  });

  it("changes nothing until a person applies it", async () => {
    const id = await propose();
    expect((await schedule()).workDaysLate).toBe(0);
    await expect(decideDelay(handle.db, await actor("user_owner", "agent"), id, "applied")).rejects.toThrow(/Agents cannot/);
    await expect(decideDelay(handle.db, await actor("user_field"), id, "applied")).rejects.toThrow(/permission/);
    await expect(decideDelay(handle.db, await actor("user_other"), id, "applied")).rejects.toThrow(/not found/);
    await decideDelay(handle.db, await actor(), id, "dismissed");
    await expect(decideDelay(handle.db, await actor(), id, "applied")).rejects.toThrow(/already dismissed/);
    expect((await schedule()).workDaysLate).toBe(0);
  });

  it("refuses double counting, invented quotes and bad references", async () => {
    await propose();
    await expect(propose()).rejects.toThrow(/delay_cedar_1 already covers/);
    await expect(propose({ noteId: "note_cedar_rock" })).rejects.toThrow(/Quote it exactly/);
    await expect(propose({ taskId: "task_maple_tile" })).rejects.toThrow(/not in this project/);
    await expect(propose({ taskId: "task_cedar_roof", addedWorkDays: 0 })).rejects.toThrow(/above 0/);
  });
});
