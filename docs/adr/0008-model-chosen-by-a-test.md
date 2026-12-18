# 8. Opus 5.5 stays, chosen by a test with the rule set first

**Date:** 2026-12-16 · **Status:** Accepted

## Context

Sonnet 5.5 costs about half as much per review as Opus 5.5. Choosing by impression, or after seeing results, invites
picking whichever answer was already preferred.

## Decision

Keep Claude Opus 5.5 at medium effort for the billing specialist.

The rule for switching was written in `packages/agent/evals/compare.ts` before the first comparison run: Sonnet had to
overbill no more often, pass at most 2 points fewer runs, fail no case Opus always passes, ask at most 20% more
questions, and cost at least 20% less.

## Result

All 40 billing cases, three times each, on both models: 240 reviews.

| | Opus 5.5 | Sonnet 5.5 |
|---|---|---|
| Runs passed | 120 of 120 | 117 of 120 |
| Runs that billed too much | 0 | 0 |
| List price per review, prompts cached | $0.030 | $0.015 |

Sonnet failed two conditions. It missed the same lesson from a past job in all three runs of one case.

## Consequences

- Reviews cost about twice what they could.
- One case decided it, and on case counts alone the difference could be chance. The rule rejected Sonnet because the
  miss was consistent.
- For a company running thousands of reviews a day the answer could differ. Re-run the comparison when the cases, the
  prompt or the models change.

[Full write-up](../ab-test.md)
