# 6. Two specialists, and both always run

**Date:** 2026-12-16 · **Status:** Accepted

## Context

The same site notes raise two different questions: is this billable, and does it move the finish date? A rain delay
moves the date but isn't billable. The billing agent already had passing evals when schedule work started.

## Decision

A billing specialist and a schedule specialist run at the same time on every run. No model decides which one to call.
If the schedule specialist fails, the billing draft is still saved.

## Alternatives considered

- **One agent doing both.** It scored just as well on the schedule cases, so accuracy is not the reason for the split.
- **A router model that picks a specialist.** A missed charge or delay costs more than the extra call, and a router is
  one more thing that can be wrong.

## Consequences

- The two run in parallel, and the tested billing prompt stayed unchanged.
- Every run pays for two calls, even when a note is plainly about only one question.
- The honest reason is speed and isolation, not better answers.
