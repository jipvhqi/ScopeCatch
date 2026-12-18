# 1. The model judges, and code does the rest

**Date:** 2026-12-16 · **Status:** Accepted

## Context

A change order is a bill. A wrong price or a skipped step costs the contractor money or a client's trust. Models are good
at reading a messy site note and deciding whether it is outside the signed scope. They are unreliable at arithmetic and
at doing the same steps in the same order every time.

## Decision

- The steps of a run are fixed in code. The model doesn't choose which tools to call or in what order.
- The model picks a cost code and a quantity. There is no field for a price; the server calculates it.
- Money is whole cents, quantities are thousandths of a unit, and rates are basis points.
- The model finds lost work days. Code works out which dates move.
- If the records don't state added time, the schedule impact is "not estimated", not "0 days".

## Alternatives considered

- **A free-running agent that picks its own tool calls.** The steps never vary, so this would add cost and ways to fail
  for no gain.
- **Letting the model price lines and checking afterward.** A check can catch a wrong total but can't say which catalog
  price was meant.

## Consequences

- Prices are repeatable and can be tested without a model.
- A new kind of question needs new code, not just a new prompt.
- The agent can't handle a task nobody planned for. That is intended here.
