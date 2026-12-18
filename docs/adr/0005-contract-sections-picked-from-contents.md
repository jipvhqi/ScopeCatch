# 5. Contract clauses are picked from the table of contents

**Date:** 2026-12-16 · **Status:** Accepted

## Context

A missed clause can become a wrong bill: "hidden damage is extra work" may have an exception in a clause that looks
nothing like the situation. Long contracts are too big to send whole on every run.

## Decision

- Contracts up to about 10,000 tokens are sent whole.
- For longer ones, a small model (Haiku 5.5) reads the table of contents and picks sections. Clauses that a picked clause
  refers to are added, the titles of the rest are still shown, and if the picks are unusable the whole contract is read.

## Alternatives considered

Measured on 24 site notes against a 58-clause contract. A note counts only if every clause it needs was found.

| Method | Notes fully covered |
|---|---|
| Postgres full-text search | 14 of 24 |
| Vector search | 19 of 24 |
| Vector and full-text combined, at best | 21 of 24 |
| **Picking from the table of contents** | **24 of 24** |

## Consequences

- One extra small-model call on long contracts.
- It depends on clear section titles. Vague ones such as "Miscellaneous" would make picking harder.
- The 10,000-token limit is a judgment, not a measured crossover, and the picking path hasn't been tried on a truly
  long contract.

[Full write-up](../contract-search.md)
