/**
 * Compares two versions of the billing agent on every case, several times each.
 *   npm run eval:ab              print the report from saved results: free, offline
 *   npm run eval:ab -- --live    call the model for any runs that are missing
 *
 * Results are saved after every run, so an interrupted comparison can continue.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { providerFromEnv, type ModelRequest } from "../src/gateway.ts";
import { CASES, type EvalCase } from "./cases.ts";
import { runCase } from "./run.ts";

interface Version { model: string; effort: ModelRequest["effort"] }
/** A is the version in use. B is the cheaper one that might replace it. */
const VERSIONS: Record<"A" | "B", Version> = {
  A: { model: "claude-opus-5-5", effort: "medium" },
  B: { model: "claude-sonnet-5-5", effort: "medium" },
};
const REPEATS = 3;
const CONCURRENCY = 4;
/** Failures of the connection, not the agent. Stop instead of filling the results with them. */
const MAX_ERRORS = 5;
const FILE = new URL("./results/opus-vs-sonnet.json", import.meta.url);

/**
 * The rule for switching to B, fixed before any comparison was run. Charging a
 * client for included work is the worst mistake, so it has its own condition.
 */
const RULE = { maxPassRateDrop: 0.02, minSaving: 0.2, maxExtraQuestions: 0.2 };

interface Saved {
  version: "A" | "B"; caseId: string; repeat: number;
  problems: string[]; questions: number; costUsd: number; latencyMs: number;
}
const results: Saved[] = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : [];

/** Billed something it shouldn't have, or too much of it. */
export function overbilled(problem: string): boolean {
  const quantity = /expected (-?[\d.]+), got (-?[\d.]+)/.exec(problem);
  return problem.startsWith("should not bill") || (quantity !== null && Number(quantity[2]) > Number(quantity[1]));
}

async function runMissing() {
  mkdirSync(new URL(".", FILE), { recursive: true });
  const done = new Set(results.map((r) => `${r.version} ${r.repeat} ${r.caseId}`));
  const queue: { version: "A" | "B"; repeat: number; testCase: EvalCase }[] = [];
  // A and B take turns, so a slow or busy hour affects both alike.
  for (let repeat = 1; repeat <= REPEATS; repeat++) {
    for (const testCase of CASES) {
      for (const version of ["A", "B"] as const) {
        if (!done.has(`${version} ${repeat} ${testCase.id}`)) queue.push({ version, repeat, testCase });
      }
    }
  }
  console.log(`${queue.length} runs to do.`);
  let errors = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let next = queue.shift(); next && errors < MAX_ERRORS; next = queue.shift()) {
      const { version, repeat, testCase } = next;
      const { model, effort } = VERSIONS[version];
      try {
        const { result, problems } = await runCase(testCase, providerFromEnv(), model, true, effort);
        results.push({
          version, caseId: testCase.id, repeat, problems, questions: result.review.questions.length,
          costUsd: result.usage.listCostUsd, latencyMs: result.usage.latencyMs,
        });
        writeFileSync(FILE, `${JSON.stringify(results, null, 1)}\n`);
      } catch (error) {
        const message = (error as Error).message;
        if (message.startsWith("The server refused every draft")) {
          // The agent's own failure, so it counts. Its cost isn't known here.
          results.push({ version, caseId: testCase.id, repeat, problems: [message], questions: 0, costUsd: 0, latencyMs: 0 });
          writeFileSync(FILE, `${JSON.stringify(results, null, 1)}\n`);
        } else {
          errors++;
          console.error(`Not counted: ${version} ${testCase.id}: ${message}`);
        }
      }
    }
  }));
  if (errors > 0) console.error(`${errors} runs couldn't be completed. Run this again to fill them in.`);
}

/** The chance of a split at least this uneven if neither version were better. */
export function signTest(wins: number, losses: number): number {
  const n = wins + losses;
  let tail = 0;
  for (let k = 0, ways = 1; k <= Math.min(wins, losses); ways = (ways * (n - k)) / ++k) tail += ways;
  return n === 0 ? 1 : Math.min(1, (2 * tail) / 2 ** n);
}

function report() {
  const complete = CASES.filter((c) => results.filter((r) => r.caseId === c.id).length === REPEATS * 2);
  if (complete.length < CASES.length) console.log(`Only ${complete.length} of ${CASES.length} cases are complete. The rest are left out.\n`);
  const summarize = (version: "A" | "B") => {
    const runs = results.filter((r) => r.version === version && complete.some((c) => c.id === r.caseId));
    const passes = (id: string) => runs.filter((r) => r.caseId === id && r.problems.length === 0).length;
    // Round 1 is left out of the cost: a version whose prompts were still cached from
    // earlier work would look cheaper. From round 2 on, both are cached alike.
    const costed = runs.filter((r) => r.repeat > 1);
    const latencies = runs.map((r) => r.latencyMs).sort((x, y) => x - y);
    return {
      runs, passes,
      passRate: runs.filter((r) => r.problems.length === 0).length / runs.length,
      overbilled: runs.filter((r) => r.problems.some(overbilled)).length,
      mixed: complete.filter((c) => passes(c.id) > 0 && passes(c.id) < REPEATS).length,
      questions: runs.reduce((n, r) => n + r.questions, 0),
      cost: costed.reduce((n, r) => n + r.costUsd, 0) / costed.length,
      median: latencies[Math.floor(latencies.length / 2)]!,
    };
  };
  const a = summarize("A");
  const b = summarize("B");
  const row = (label: string, value: (s: typeof a) => string) => console.log(`${label.padEnd(34)}${value(a).padEnd(20)}${value(b)}`);
  console.log(`${"".padEnd(34)}${"A (in use)".padEnd(20)}B`);
  row("Version", (s) => { const { model, effort } = VERSIONS[s === a ? "A" : "B"]; return `${model.replace("claude-", "")}, ${effort}`; });
  row("Runs passed", (s) => `${s.runs.filter((r) => r.problems.length === 0).length} of ${s.runs.length}`);
  row("Runs that billed too much", (s) => String(s.overbilled));
  row("Cases with mixed results", (s) => `${s.mixed} of ${complete.length}`);
  row("Questions asked", (s) => String(s.questions));
  row("List price per review, cached", (s) => `$${s.cost.toFixed(4)}`);
  row("Median model time", (s) => `${(s.median / 1000).toFixed(1)} s`);

  console.log(`\nEvery case that failed at least once (passes out of ${REPEATS}):`);
  for (const { id } of complete.filter((c) => a.passes(c.id) < REPEATS || b.passes(c.id) < REPEATS)) {
    console.log(`  ${id.padEnd(38)} A ${a.passes(id)}  B ${b.passes(id)}`);
    const problems = results.filter((r) => r.caseId === id).flatMap((r) => r.problems.map((p) => `${r.version}: ${p}`));
    for (const problem of new Set(problems)) console.log(`      ${problem}`);
  }
  const wins = complete.filter((c) => b.passes(c.id) > a.passes(c.id)).length;
  const losses = complete.filter((c) => b.passes(c.id) < a.passes(c.id)).length;
  console.log(`\nB did better on ${wins} cases and worse on ${losses} (sign test p = ${signTest(wins, losses).toFixed(2)}).`);

  const checks: [string, boolean][] = [
    ["B bills too much no more often than A", b.overbilled <= a.overbilled],
    [`B's pass rate is at most ${RULE.maxPassRateDrop * 100} points lower`, a.passRate - b.passRate <= RULE.maxPassRateDrop],
    ["No case always passes on A and always fails on B", !complete.some((c) => a.passes(c.id) === REPEATS && b.passes(c.id) === 0)],
    [`B asks at most ${RULE.maxExtraQuestions * 100}% more questions`, b.questions <= a.questions * (1 + RULE.maxExtraQuestions)],
    [`B costs at least ${RULE.minSaving * 100}% less`, b.cost <= a.cost * (1 - RULE.minSaving)],
  ];
  console.log("\nRule for switching to B, set before the runs:");
  for (const [check, met] of checks) console.log(`  ${met ? "yes" : "NO "}  ${check}`);
  console.log(checks.every(([, met]) => met) ? "Result: switch to B." : "Result: keep A.");
}

if (import.meta.main) {
  if (process.argv.includes("--live")) await runMissing();
  report();
}
