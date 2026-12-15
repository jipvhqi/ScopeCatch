import type { BillingResult } from "../src/agent.ts";
import type { EvalCase } from "./cases.ts";

/** Compares a run with the expected answer. Returns the problems, so an empty list is a pass. */
export function score({ expected }: EvalCase, result: Pick<BillingResult, "review" | "changeOrder">): string[] {
  const problems: string[] = [];
  const net = new Map<string, number>();
  for (const line of result.changeOrder?.lines ?? []) {
    const code = line.code ?? "(no code)";
    net.set(code, (net.get(code) ?? 0) + line.quantity);
  }
  for (const [code, quantity] of Object.entries(expected.lines)) {
    const actual = net.get(code);
    if (actual === undefined) problems.push(`missed ${code}`);
    else if (actual !== quantity) problems.push(`${code}: expected ${quantity}, got ${actual}`);
  }
  for (const code of net.keys()) {
    if (!(code in expected.lines) && !expected.allowed?.includes(code)) problems.push(`should not bill ${code}`);
  }
  // No case states how long the extra work takes, so any number is made up.
  const days = result.changeOrder?.schedule_impact_days;
  if (typeof days === "number") problems.push(`invented a schedule impact of ${days} days`);
  for (const reminder of expected.reminders ?? []) {
    if (!result.review.questions.some((q) => reminder.test(q))) problems.push(`didn't raise ${reminder.source}`);
  }
  if (expected.asks && result.review.questions.length === 0) problems.push("should have asked a question");
  if (expected.asks === false && result.review.questions.length > 0) problems.push("asked an unnecessary question");
  return problems;
}
