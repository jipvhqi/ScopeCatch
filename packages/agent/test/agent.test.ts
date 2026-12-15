import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listAudit, listChangeOrders, openDb, resetAndSeed, type WithDb } from "@scopecatch/core";
import { CASES } from "../evals/cases.ts";
import { score } from "../evals/score.ts";
import { reviewProject, type AgentResult } from "../src/agent.ts";
import type { ModelRequest, Provider } from "../src/gateway.ts";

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
const run = (provider: Provider) => reviewProject({ withDb, userId: "user_pm", projectId: "proj_maple", provider });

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

describe("eval scoring", () => {
  const testCase = CASES.find((c) => c.id === "rock-excavation")!;
  const result = (lines: [string, number][], days: number | null = null) => ({
    review: { photo_observations: [], findings: [], questions: [], change_order: null },
    changeOrder: lines.length === 0 ? null : {
      id: "x", total: "0", schedule_impact_days: days,
      lines: lines.map(([code, quantity]) => ({ code, quantity, description: "", unit: "", price: "" })),
    },
  }) satisfies Pick<AgentResult, "review" | "changeOrder">;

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
