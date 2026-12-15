import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  approveChangeOrder, getRun, getRunFor, listAudit, listChangeOrders, loadActor, openDb, recentSpendMicros, rejectChangeOrder,
  resetAndSeed, RUN_LIMIT_MICROS, searchPastJobs, sendChangeOrder, startRun, type Embedder, type WithDb,
} from "@scopecatch/core";
import { HISTORY } from "../../core/src/seed/history.ts";
import { CASES } from "../evals/cases.ts";
import { overbilled, signTest } from "../evals/compare.ts";
import { score } from "../evals/score.ts";
import { limited, reviewBilling, reviewProject, reviewSchedule, type BillingResult } from "../src/agent.ts";
import { selectSections } from "../src/contract.ts";
import { withRetry, type ModelRequest, type Provider } from "../src/gateway.ts";

let handle: Awaited<ReturnType<typeof openDb>>;
const withDb: WithDb = (work) => work(handle.db);
beforeAll(async () => { handle = await openDb(); });
beforeEach(() => resetAndSeed(handle.db));
afterAll(() => handle.close());

const usage = { inputTokens: 10, outputTokens: 5, listCostUsd: 0.01, latencyMs: 100 };
const reviewWith = (quote: string | null) => ({
  photo_observations: [],
  findings: [],
  questions: [],
  change_order: quote && {
    title: "Subfloor repair",
    reason: "Rot was found.",
    schedule_impact_days: null,
    lines: [{
      code: "SUBFLR-LAB", quantity: 32, unit: "SF", area: "Floor",
      citations: [{ source: "site_note", id: "note_maple_subfloor", quote }],
    }],
  },
});

/** A stand-in model that gives prepared answers and remembers what it was asked. */
function scripted(...outputs: unknown[]) {
  const requests: ModelRequest[] = [];
  const provider: Provider = async (request) => {
    requests.push(request);
    return { output: outputs[Math.min(requests.length, outputs.length) - 1], usage };
  };
  return { provider, requests };
}
const run = (provider: Provider) => reviewBilling({ memory: false, withDb, userId: "user_pm", projectId: "proj_maple", provider });

const REAL = "about 32 sq ft needs to come out";

describe("agent", () => {
  it("saves a draft, priced by the server, that still needs a person's approval", async () => {
    const { changeOrder } = await run(scripted(reviewWith(REAL)).provider);
    expect(changeOrder).toMatchObject({ id: "co_maple_1", total: "374.40", schedule_impact_days: null });
    expect(await listChangeOrders(handle.db, "org_alder")).toMatchObject([{ status: "draft" }]);
  });

  it("saves nothing when nothing is billable", async () => {
    expect((await run(scripted(reviewWith(null)).provider)).changeOrder).toBeNull();
    expect(await listChangeOrders(handle.db, "org_alder")).toEqual([]);
  });

  it("shows the model why a draft was refused, and accepts the correction", async () => {
    const { provider, requests } = scripted(reviewWith("client approved everything"), reviewWith(REAL));
    const result = await run(provider);
    expect(result.refusals).toHaveLength(1);
    expect(requests[1]?.prompt).toContain("Quote it exactly");
    expect(result.changeOrder?.id).toBe("co_maple_1");
    expect(result.usage.inputTokens).toBe(20);
    expect((await listAudit(handle.db, "org_alder")).map((e) => e.outcome)).toEqual(["ok", "refused"]);
  });

  it("gives up after two failed corrections instead of looping", async () => {
    const { provider, requests } = scripted(reviewWith("never said"));
    await expect(run(provider)).rejects.toThrow(/refused every draft/);
    expect(requests).toHaveLength(3);
    expect(await listChangeOrders(handle.db, "org_alder")).toEqual([]);
  });

  it("rejects an answer that doesn't match the schema", async () => {
    await expect(run(scripted({ change_order: "bill it all" }).provider)).rejects.toThrow();
  });

  it("never sends internal costs to the model", async () => {
    const { provider, requests } = scripted(reviewWith(REAL), reviewWith(null));
    await run(provider);
    await run(provider); // the second run also includes an existing change order
    expect(requests[1]?.prompt).toContain("co_maple_1");
    for (const { prompt } of requests) expect(prompt).not.toMatch(/internal|markup/i);
  });
});

describe("memory", () => {
  /** A stand-in for the real model: texts that share words get similar vectors. */
  const embed: Embedder = async (texts) => texts.map((text) => {
    const vector = new Array<number>(384).fill(0.001);
    for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
      vector[[...word].reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) % 384, 7)]! += 1;
    }
    return vector;
  });
  const search = (query: string, orgId = "org_alder") => searchPastJobs(handle.db, orgId, embed, query, 3);

  it("shows past jobs to the model without naming other clients' jobs", async () => {
    const { provider, requests } = scripted(reviewWith(null));
    await reviewBilling({ withDb, userId: "user_pm", projectId: "proj_maple", provider, embed });
    expect(requests[0]!.prompt).toContain("<past_jobs>");
    for (const [, job] of HISTORY) expect(requests[0]!.prompt).not.toContain(job);
  });

  it("remembers why a person rejected a change order, and keeps it within the company", async () => {
    await run(scripted(reviewWith(REAL)).provider);
    const person = await loadActor(handle.db, "user_pm", "human");
    await rejectChangeOrder(handle.db, person, "co_maple_1", 1, "Client already paid for this");
    const [best] = await search("Subfloor repair. Rot was found.");
    expect(best).toMatchObject({
      id: "past_co_maple_1", outcome: "not_billed", handling: "Rejected before sending: Client already paid for this",
    });
    expect(await search("Subfloor repair", "org_other")).toEqual([]);
  });

  it("remembers what was sent", async () => {
    await run(scripted(reviewWith(REAL)).provider);
    const person = await loadActor(handle.db, "user_pm", "human");
    await approveChangeOrder(handle.db, person, "co_maple_1", 1);
    await sendChangeOrder(handle.db, person, "co_maple_1");
    expect((await search("Subfloor repair. Rot was found."))[0]).toMatchObject({ id: "past_co_maple_1", outcome: "billed" });
  });
});

describe("limits", () => {
  const nothing: Provider = async (r) => ({
    output: r.prompt.includes("<recorded_delays>") ? { delays: [], questions: [] } : reviewWith(null), usage,
  });
  const options = { withDb, userId: "user_pm", memory: false };

  it("stops calling the model once a run has spent its allowance", async () => {
    const { provider, requests } = scripted(reviewWith("never said")); // $0.01 a call
    const capped = limited(provider, 20_000);
    await expect(run(capped)).rejects.toThrow("spending limit of $0.02");
    expect(requests).toHaveLength(2);
  });

  it("allows one run at a time per project, and frees the project when it ends", async () => {
    let second: unknown;
    const overlapping: Provider = async (request) => {
      second ??= await reviewProject({ ...options, projectId: "proj_maple", provider: nothing }).catch((e: Error) => e.message);
      return nothing(request);
    };
    await reviewProject({ ...options, projectId: "proj_maple", provider: overlapping });
    expect(second).toContain("run_maple_1 is still working");
    await reviewProject({ ...options, projectId: "proj_maple", provider: nothing });
  });

  it("counts an unfinished run as the most it could cost", async () => {
    const actor = await loadActor(handle.db, "user_pm", "agent");
    await startRun(handle.db, actor, "proj_maple", 900_000);
    expect(await recentSpendMicros(handle.db, "org_alder")).toBe(RUN_LIMIT_MICROS);
    await expect(startRun(handle.db, actor, "proj_cedar", 900_000)).rejects.toThrow("daily spending limit");
    expect(await recentSpendMicros(handle.db, "org_other")).toBe(0);
  });

  it("adds up what finished runs cost", async () => {
    await reviewProject({ ...options, projectId: "proj_maple", provider: nothing });
    expect(await recentSpendMicros(handle.db, "org_alder")).toBe(20_000);
  });
});

describe("run records", () => {
  const review = (provider: Provider) =>
    reviewProject({ withDb, userId: "user_pm", projectId: "proj_maple", memory: false, provider });
  const noDelays = { delays: [], questions: ["Did demo finish on time?"] };
  const isSchedule = (r: ModelRequest) => r.prompt.includes("<recorded_delays>");

  it("saves the conclusions and every call, and links them to the change order", async () => {
    const { runId } = await review(async (r) =>
      ({ output: isSchedule(r) ? noDelays : { ...reviewWith(REAL), questions: ["Which tile?"] }, usage }));
    expect((await getRunFor(handle.db, "org_alder", "co_maple_1"))?.id).toBe(runId);
    const saved = (await getRun(handle.db, "org_alder", runId))!;
    expect(saved).toMatchObject({ status: "succeeded", error: null, outcome: {
      billing: { questions: ["Which tile?"] }, schedule: { questions: ["Did demo finish on time?"] },
    } });
    const model = saved.steps.filter((s) => s.kind === "model");
    expect(model.map((s) => s.specialist).sort()).toEqual(["billing", "schedule"]);
    expect(model[0]).toMatchObject({ inputTokens: 10, outputTokens: 5, listCostMicros: 10_000 });
    expect(saved.steps.map((s) => s.name)).toContain("draft_change_order");
    expect(await getRun(handle.db, "org_other", runId)).toBeNull();
  });

  it("never stores internal costs", async () => {
    const { runId } = await review(async (r) => ({ output: isSchedule(r) ? noDelays : reviewWith(REAL), usage }));
    expect(JSON.stringify(await getRun(handle.db, "org_alder", runId))).not.toMatch(/internal|unit_cost|markup/i);
  });

  it("keeps the record of a failed run, with the refusals that led to it", async () => {
    await expect(review(async (r) => ({ output: isSchedule(r) ? noDelays : reviewWith("never said"), usage })))
      .rejects.toThrow(/refused every draft/);
    const saved = (await getRun(handle.db, "org_alder", "run_maple_1"))!;
    expect(saved).toMatchObject({ status: "failed", changeOrderId: null, error: expect.stringContaining("Billing: ") });
    expect(saved.steps.filter((s) => s.error?.includes("Quote it exactly"))).toHaveLength(3);
  });
});

describe("comparison", () => {
  it("separates billing too much from missing work", () => {
    expect(["should not bill DRYWALL", "DSGN-HR: expected 3.5, got 5", "ELEC-CAN: expected -2, got -1"].map(overbilled)).toEqual([true, true, true]);
    expect(["missed EXC-ROCK", "DSGN-HR: expected 3.5, got 3", "didn't raise door"].map(overbilled)).toEqual([false, false, false]);
  });

  it("computes the exact two-sided sign test", () => {
    expect(signTest(0, 5)).toBeCloseTo(0.0625);
    expect(signTest(1, 7)).toBeCloseTo(0.0703, 4);
    expect([signTest(0, 0), signTest(3, 3)]).toEqual([1, 1]);
  });
});

describe("gateway", () => {
  it("retries a failed call once, then gives up", async () => {
    let calls = 0;
    const failing = (times: number): Provider => async () => {
      if (++calls <= times) throw new Error("stalled");
      return { output: "ok", usage };
    };
    const request = { model: "m", effort: "low" as const, system: "", prompt: "", images: [], schema: {} };
    expect((await withRetry(failing(1))(request)).output).toBe("ok");
    calls = 0;
    await expect(withRetry(failing(2))(request)).rejects.toThrow("stalled");
    expect(calls).toBe(2);
  });
});

describe("schedule specialist", () => {
  const options = { withDb, userId: "user_pm", projectId: "proj_cedar", memory: false };
  const rain = {
    delays: [{
      note_id: "note_cedar_rain", task_id: "task_cedar_framing", added_work_days: 2, cause: "Rain",
      quote: "Rained out Monday and Tuesday",
    }],
    questions: [],
  };

  it("proposes a delay once, and reports a repeat as refused", async () => {
    const first = await reviewSchedule({ ...options, provider: scripted(rain).provider });
    expect(first.proposed).toMatchObject([{ id: "delay_cedar_1", finishIfApplied: "2026-12-04" }]);
    const again = await reviewSchedule({ ...options, provider: scripted(rain).provider });
    expect(again.proposed).toEqual([]);
    expect(again.refusals[0]).toContain("already covers");
  });

  it("still returns the billing review if the schedule specialist fails", async () => {
    const provider: Provider = async (request) => {
      if (request.prompt.includes("<recorded_delays>")) throw new Error("model unavailable");
      return { output: reviewWith(null), usage };
    };
    const { billing, schedule } = await reviewProject({ ...options, provider });
    expect(billing.changeOrder).toBeNull();
    expect(schedule).toEqual({ error: "Error: model unavailable" });
  });
});

describe("long contracts", () => {
  const contents = [{ section: "2.1", title: "Scope" }, { section: "6.2", title: "Hidden damage" }];
  const pick = (sections: string[]) => selectSections(scripted({ sections }).provider, contents, "note");

  it("keeps only real section numbers, and reads everything if none are left", async () => {
    expect(await pick(["6.2 Hidden damage", "99.9"])).toEqual(["6.2"]);
    expect(await pick(["none"])).toEqual(["2.1", "6.2"]);
  });

  it("gives the model the chosen clauses and the titles of the rest", async () => {
    const { provider, requests } = scripted({ sections: ["6.2"] }, reviewWith(null));
    await reviewBilling({ withDb, userId: "user_pm", projectId: "proj_birch", provider, contract: "contents", memory: false });
    const prompt = requests[1]!.prompt;
    expect(prompt).toContain("Decay, insect damage"); // 6.2, chosen
    expect(prompt).toContain("up to 8 hours"); // 2.3, referenced by 6.2
    expect(prompt).not.toContain("knob-and-tube"); // 6.6, left out
    expect(prompt).toContain("Existing wiring"); // but its title is listed
  });
});

describe("eval scoring", () => {
  const testCase = CASES.find((c) => c.id === "rock-excavation")!;
  const result = (lines: [string, number][], days: number | null = null) => ({
    review: { photo_observations: [], findings: [], questions: [], change_order: null },
    changeOrder: lines.length === 0 ? null : {
      id: "x", total: "0", schedule_impact_days: days,
      lines: lines.map(([code, quantity]) => ({ code, quantity, description: "", unit: "", price: "" })),
    },
  }) satisfies Pick<BillingResult, "review" | "changeOrder">;

  it("passes the right answer, including one split across lines", () => {
    expect(score(testCase, result([["EXC-ROCK", 14]]))).toEqual([]);
    expect(score(testCase, result([["EXC-ROCK", 10], ["EXC-ROCK", 4]]))).toEqual([]);
  });

  it("catches missed, wrong, extra and invented details", () => {
    expect(score(testCase, result([]))).toEqual(["missed EXC-ROCK"]);
    expect(score(testCase, result([["EXC-ROCK", 12]]))).toEqual(["EXC-ROCK: expected 14, got 12"]);
    expect(score(testCase, result([["EXC-ROCK", 14], ["DEMO-HR", 1]]))).toEqual(["should not bill DEMO-HR"]);
    expect(score(testCase, result([["EXC-ROCK", 14]], 3))).toEqual(["invented a schedule impact of 3 days"]);
  });

  it("requires a question when information is missing", () => {
    const missing = CASES.find((c) => c.id === "missing-quantity")!;
    expect(score(missing, result([]))).toEqual(["should have asked a question"]);
  });
});
