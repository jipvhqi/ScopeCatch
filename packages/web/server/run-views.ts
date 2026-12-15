import { getRun, isInterrupted, listPeople, listRuns, type Actor, type Db, type RunOutcome } from "@scopecatch/core";

export interface RunItem { id: string; project: string; status: "running" | "interrupted" | "succeeded" | "failed"; startedAt: string }

export interface Step {
  specialist: "billing" | "schedule";
  kind: "model" | "tool";
  name: string;
  startedMs: number;
  durationMs: number;
  error: string | null;
  input: Record<string, unknown>;
  output: unknown;
  tokens: string | null;
  cost: string | null;
}

export interface RunView extends RunItem {
  who: string;
  error: string | null;
  changeOrderId: string | null;
  outcome: RunOutcome;
  /** From the first step to the end of the last one. */
  totalMs: number;
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  /** At API list prices. Calls that failed report no cost, so they are counted separately. */
  cost: string;
  callsWithoutCost: number;
  steps: Step[];
}

type SavedRun = Awaited<ReturnType<typeof listRuns>>[number];
const runItem = (run: SavedRun): RunItem => ({
  id: run.id, project: run.project, status: isInterrupted(run) ? "interrupted" : run.status, startedAt: run.startedAt.toISOString(),
});

export const runItems = async (db: Db, actor: Actor): Promise<RunItem[]> => (await listRuns(db, actor.orgId)).map(runItem);

export async function runView(db: Db, actor: Actor, id: string): Promise<RunView | null> {
  const run = await getRun(db, actor.orgId, id);
  if (!run) return null;
  const model = run.steps.filter((s) => s.kind === "model");
  const sum = (key: "inputTokens" | "outputTokens" | "listCostMicros") => model.reduce((total, s) => total + (s[key] ?? 0), 0);
  return {
    ...runItem(run),
    who: (await listPeople(db, actor.orgId)).find((p) => p.id === run.userId)?.name ?? run.userId,
    error: run.error,
    changeOrderId: run.changeOrderId,
    outcome: run.outcome,
    totalMs: Math.max(0, ...run.steps.map((s) => s.startedMs + s.durationMs)),
    modelCalls: model.length,
    inputTokens: sum("inputTokens"),
    outputTokens: sum("outputTokens"),
    cost: formatMicros(sum("listCostMicros")),
    callsWithoutCost: model.filter((s) => s.listCostMicros === null).length,
    steps: run.steps.map(({ runId: _, position: __, inputTokens, outputTokens, listCostMicros, ...step }) => ({
      ...step,
      tokens: inputTokens === null ? null : `${inputTokens.toLocaleString("en-US")} in, ${(outputTokens ?? 0).toLocaleString("en-US")} out`,
      cost: listCostMicros === null ? null : formatMicros(listCostMicros),
    })),
  };
}

/** Single model calls often cost a fraction of a cent, so this shows three decimals. */
export function formatMicros(micros: number): string {
  if (micros > 0 && micros < 1000) return "under $0.001";
  return `$${(Math.round(micros / 1000) / 1000).toFixed(3)}`;
}
