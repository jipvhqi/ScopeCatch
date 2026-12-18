# 7. Vector search for past jobs

**Date:** 2026-12-16 · **Status:** Accepted

## Context

Past jobs hold lessons the contract doesn't: a heated floor can raise the floor into the door. A job history has no
table of contents, and "have we seen something like this?" is a question about similarity, so the method chosen for
contracts ([record 5](0005-contract-sections-picked-from-contents.md)) doesn't fit.

## Decision

- Store a vector for the *situation* of each past job (bge-small-en-v1.5, 384 numbers, run locally) in pgvector.
- Show the billing specialist the five closest past jobs.
- Past jobs may prompt a question but never justify a charge. Other clients' job names are removed first.

## Alternatives considered

24 notes against 48 past jobs. A note counts only if every useful past job is in the top 5.

| Method | Notes fully covered |
|---|---|
| Postgres full-text search | 15 of 24 |
| A larger model, bge-base-en-v1.5 | 23 of 24 |
| bge-small on situation and handling | 23 of 24 |
| **bge-small on the situation only** | **24 of 24** |

## Consequences

- With past jobs the billing eval went from 27 to 30 of 30 cases at the time, with about the same number of questions.
- The first run downloads a 33 MB model. Nothing is sent to an outside service to search.
- The top methods are too close to call on 24 notes. The clear result is only that vectors beat keywords here.

[Full write-up](../project-memory.md)
