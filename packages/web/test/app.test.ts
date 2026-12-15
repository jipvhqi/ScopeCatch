import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  draftChangeOrder, finishRun, loadActor, openDb, resetAndSeed, reviseChangeOrder, startRun, type WithDb,
} from "@scopecatch/core";
import { reviewProject } from "@scopecatch/agent";
import { createApp, type NoteResponse, type ProjectView, type QueueResponse, type Review, type RunView, type StartAgent } from "../server/app.ts";
import { mark } from "../server/views.ts";

let handle: Awaited<ReturnType<typeof openDb>>;
const withDb: WithDb = (work) => work(handle.db);
beforeAll(async () => { handle = await openDb(); });
afterAll(() => handle.close());

const ROT = { source: "site_note" as const, id: "note_maple_subfloor", quote: "Subfloor is rotted" };
const draft = (quantity = 32) => ({
  title: "Subfloor repair", reason: "Rot was found after demolition.", scheduleImpactDays: null,
  lines: [
    { code: "SUBFLR-LAB", quantity, unit: "SF", citations: [ROT] },
    { code: "SUBFLR-PLY", quantity, unit: "SF", citations: [{ ...ROT, quote: "about 32 sq ft needs to come out" }] },
  ],
});
const agent = () => loadActor(handle.db, "user_pm", "agent");
beforeEach(async () => {
  await resetAndSeed(handle.db);
  await draftChangeOrder(handle.db, await agent(), "proj_maple", draft());
});

const HOST = "127.0.0.1:4317";
const noAgent = async () => { throw new Error("The agent was not expected to run."); };
function browser(userId: string, startAgent: StartAgent = noAgent) {
  const app = createApp(withDb, userId, startAgent);
  const get = (path: string, headers: Record<string, string> = {}) => app.request(`/api/${path}`, { headers: { host: HOST, ...headers } });
  const post = (path: string, body: object, headers: Record<string, string> = {}) => app.request(`/api/${path}`, {
    method: "POST", body: JSON.stringify(body),
    headers: { host: HOST, origin: `http://${HOST}`, "content-type": "application/json", ...headers },
  });
  const review = async (id = "co_maple_1") => (await (await get(`change-orders/${id}`)).json()) as Review;
  const addNote = (projectId: string, form: FormData, headers: Record<string, string> = {}) =>
    app.request(`/api/projects/${projectId}/notes`, { method: "POST", body: form, headers: { host: HOST, origin: `http://${HOST}`, ...headers } });
  const project = async (id = "proj_maple") => (await (await get(`projects/${id}`)).json()) as ProjectView;
  return { get, post, review, addNote, project };
}

describe("reading", () => {
  it("shows charges that share a source together, with the quoted words marked", async () => {
    const { groups } = await browser("user_pm").review();
    expect(groups).toHaveLength(1);
    expect(groups[0]!.charges).toHaveLength(2);
    const [note] = groups[0]!.evidence;
    if (note?.kind !== "note") throw new Error("expected a site note");
    expect(note.author).toBe("Jo Reyes");
    expect(note.body.filter((p) => p.marked).map((p) => p.text)).toEqual(["Subfloor is rotted", "about 32 sq ft needs to come out"]);
    expect(note.body.map((p) => p.text).join("")).toContain("Dana stopped by"); // the whole note, not only the quote
  });

  it("marks a quote that runs from a clause's title into its body", () => {
    expect(mark(["Hidden damage", "Rot is extra work."], ["damage rot is"])).toEqual([
      [{ text: "Hidden ", marked: false }, { text: "damage", marked: true }],
      [{ text: "Rot is", marked: true }, { text: " extra work.", marked: false }],
    ]);
  });

  it("hides costs from field crews, who can't decide either", async () => {
    expect((await browser("user_pm").review()).internal).toBeDefined();
    const field = await browser("user_field").review();
    expect(field.internal).toBeUndefined();
    expect(field.actions.approve).toContain("Only a project manager or owner");
  });

  it("shows nothing from another company", async () => {
    const { get } = browser("user_other");
    expect(((await (await get("change-orders")).json()) as QueueResponse).orders).toEqual([]);
    expect((await get("change-orders/co_maple_1")).status).toBe(404);
  });
});

describe("agent runs", () => {
  beforeEach(async () => {
    const id = await startRun(handle.db, await agent(), "proj_maple");
    const call = { specialist: "billing" as const, kind: "model" as const, name: "some-model", input: {}, durationMs: 4000 };
    await finishRun(handle.db, id, {
      status: "succeeded", error: null, changeOrderId: "co_maple_1",
      outcome: { billing: { photos: [], findings: [], questions: ["Which tile?"], refusals: [] } },
      steps: [
        { ...call, startedMs: 1000, error: null, output: {}, inputTokens: 9000, outputTokens: 500, listCostMicros: 53_400 },
        { ...call, startedMs: 0, durationMs: 900, error: "stalled" },
      ],
    });
  });

  it("shows the agent's questions on the change order it drafted", async () => {
    const { review } = browser("user_pm");
    expect((await review()).run).toEqual({ id: "run_maple_1", askedBy: "run_maple_1", questions: ["Which tile?"], revisedSince: false });
    await reviseChangeOrder(handle.db, await agent(), "co_maple_1", 1, draft(40));
    expect((await review()).run!.revisedSince).toBe(true);

    const later = await startRun(handle.db, await agent(), "proj_maple");
    await finishRun(handle.db, later, {
      status: "succeeded", error: null, changeOrderId: null, steps: [],
      outcome: { billing: { photos: [], findings: [], questions: ["Which cost code?"], refusals: [] } },
    });
    expect((await review()).run).toEqual({ id: "run_maple_1", askedBy: later, questions: ["Which cost code?"], revisedSince: false });
  });

  it("totals time and cost, and says when a cost is unknown", async () => {
    const run = (await (await browser("user_pm").get("runs/run_maple_1")).json()) as RunView;
    expect(run).toMatchObject({ totalMs: 5000, modelCalls: 2, inputTokens: 9000, cost: "$0.053", callsWithoutCost: 1 });
    expect(run.steps.map((s) => s.startedMs)).toEqual([0, 1000]);
  });

  it("hides runs from other companies", async () => {
    const { get } = browser("user_other");
    expect((await get("runs/run_maple_1")).status).toBe(404);
    expect(((await (await get("change-orders")).json()) as QueueResponse).runs).toEqual([]);
  });
});

describe("projects", () => {
  const photo = readFileSync(new URL("../../agent/evals/photos/plywood-deck.jpg", import.meta.url));
  const noteForm = (body: string, notedOn = "2026-11-12") => {
    const form = new FormData();
    form.set("body", body);
    form.set("notedOn", notedOn);
    return form;
  };

  it("adds a note with photos, and keeps the note when one photo is bad", async () => {
    const form = noteForm("Joists under the tub are sound.");
    form.append("photo", new File([photo], "joists.jpg"));
    form.append("caption", "Under the tub");
    form.append("photo", new File(["not a photo"], "notes.pdf"));
    form.append("caption", "");
    const { addNote } = browser("user_field"); // field crews can add notes
    const { project, failedPhotos } = (await (await addNote("proj_maple", form)).json()) as NoteResponse;
    expect(project.notes[0]).toMatchObject({
      date: "2026-11-12", author: "Jo Reyes", body: "Joists under the tub are sound.", photos: [{ caption: "Under the tub" }],
    });
    expect(failedPhotos).toEqual([{ name: "notes.pdf", reason: "That file could not be read as a photo." }]);
  });

  it("refuses empty, future and malformed notes, other companies, and other sites", async () => {
    const { addNote, project } = browser("user_pm");
    const before = (await project()).notes.length;
    expect((await addNote("proj_maple", noteForm("  "))).status).toBe(409);
    expect((await addNote("proj_maple", noteForm("Hi", "2999-01-01"))).status).toBe(409);
    expect((await addNote("proj_maple", noteForm("Hi", "2026-02-31"))).status).toBe(409);
    expect((await addNote("proj_maple", noteForm("Hi"), { origin: "https://evil.example" })).status).toBe(403);
    expect((await browser("user_other").addNote("proj_maple", noteForm("Hi"))).status).toBe(409);
    expect((await browser("user_other").get("projects/proj_maple")).status).toBe(404);
    expect((await project()).notes).toHaveLength(before);
  });

  it("starts a run, shows it as active, then shows its questions until new notes arrive", async () => {
    let release = () => {};
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const usage = { inputTokens: 1, outputTokens: 1, listCostUsd: 0.25, latencyMs: 1 };
    let finished: Promise<unknown> = Promise.resolve();
    const pm = browser("user_pm", (projectId) => new Promise((resolve, reject) => {
      const review = reviewProject({
        withDb, userId: "user_pm", projectId, memory: false, onStart: resolve,
        provider: async ({ prompt }) => {
          await waiting;
          const output = prompt.includes("<recorded_delays>") ? { delays: [], questions: [] }
            : { photo_observations: [], findings: [], questions: ["Are the joists sound?"], change_order: null };
          return { output, usage };
        },
      });
      review.catch(reject);
      finished = Promise.allSettled([finished, review]);
    }));
    const { runId } = (await (await pm.post("projects/proj_maple/runs", {})).json()) as { runId: string };
    expect((await pm.project()).activeRunId).toBe(runId);
    const again = await pm.post("projects/proj_maple/runs", {});
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: expect.stringContaining("still working") });
    release();
    await finished;

    expect(await pm.project()).toMatchObject({
      activeRunId: null, spending: { used: "$0.50" }, asked: { questions: ["Are the joists sound?"], newRecordsSince: false },
    });
    await pm.addNote("proj_maple", noteForm("Joists are sound."));
    expect((await pm.project()).asked!.newRecordsSince).toBe(true);
  });
});

describe("deciding", () => {
  it("approves, then reopens with a reason", async () => {
    const { post, review } = browser("user_pm");
    const approved = await post("change-orders/co_maple_1/approve", { revision: 1 });
    expect(await approved.json()).toMatchObject({ status: "approved", actions: { reopen: null } });
    expect((await post("change-orders/co_maple_1/reopen", { revision: 1 })).status).toBe(409);
    await post("change-orders/co_maple_1/reopen", { revision: 1, reason: "Add a day" });
    const after = await review();
    expect(after).toMatchObject({ status: "draft", revision: 2 });
    expect(after.history[0]).toMatchObject({ who: "Sam Finch", byAgent: false, action: "reopen", reason: "Add a day" });
  });

  it("refuses to approve a version that changed while someone was reading it", async () => {
    const { post, review } = browser("user_pm");
    await reviseChangeOrder(handle.db, await agent(), "co_maple_1", 1, draft(40));
    const response = await post("change-orders/co_maple_1/approve", { revision: 1 });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: expect.stringContaining("now at revision 2") });
    expect((await review()).status).toBe("draft");
  });

  it("enforces the rules on the server, not just by disabling buttons", async () => {
    await draftChangeOrder(handle.db, await agent(), "proj_maple", draft(900));
    const pm = browser("user_pm");
    expect((await pm.review("co_maple_2")).actions).toEqual({ approve: expect.stringContaining("An owner must approve"), reject: null });
    expect((await pm.post("change-orders/co_maple_2/approve", { revision: 1 })).status).toBe(409);
    expect((await browser("user_field").post("change-orders/co_maple_1/approve", { revision: 1 })).status).toBe(409);
    expect((await browser("user_owner").post("change-orders/co_maple_2/approve", { revision: 1 })).status).toBe(200);
  });

  it("rejects requests from other websites", async () => {
    const { get, post, review } = browser("user_pm");
    const approve = (headers: Record<string, string>) => post("change-orders/co_maple_1/approve", { revision: 1 }, headers);
    expect((await approve({ origin: "https://evil.example" })).status).toBe(403);
    expect((await approve({ origin: "null" })).status).toBe(403);
    expect((await get("change-orders", { host: "evil.example:4317" })).status).toBe(403); // DNS rebinding
    expect((await review()).status).toBe("draft");
  });
});
