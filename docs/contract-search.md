# How ScopeCatch finds the right contract clauses

**Decision:** send contracts of up to about 10,000 tokens whole. For longer ones, a small model picks sections from the
table of contents. ScopeCatch doesn't use keyword or vector search for contracts.

## Why it matters

A missed clause can become a wrong bill. "Hidden damage is extra work" is true in the sample contract, except that a
separate clause includes the first 8 hours of small repairs. Finding only the first clause gives a confident, wrong
answer.

## What was measured

24 site notes in crews' words, each labeled with the clauses needed to decide it, against a synthetic 58-clause
contract. The notes were written before any method was tried. A note counts only if every clause it needs was found.

| Method | Sections read | Notes fully covered |
|---|---|---|
| Postgres full-text search | 8 | 14 of 24 |
| Vector search, bge-small-en-v1.5 | 8 | 19 of 24 |
| Vector search, all-MiniLM-L6-v2 | 8 | 19 of 24 |
| bge-small-en-v1.5 combined with full-text | 8 | 20 of 24 |
| all-MiniLM-L6-v2 combined with full-text | 12 | 21 of 24 |
| Haiku 5.5 writes search terms, then full-text | 12 | 18 of 24 |
| **Haiku 5.5 picks from the table of contents** | about 12 | **24 of 24** |

Search struggles because the two sides use different words ("the vinyl floor is hot" and "hazardous materials"), and
because an exception often looks nothing like the situation it applies to.

The version in the code reads more: about 20 of 58 sections, again covering 24 of 24. The section counts differ between
methods, so this isn't a comparison at equal size. Still, no search method reached 24 even with 12 sections.

## Whole contract or picked sections

Six billing cases on the same contract, run both ways. Both got all six right.

| | Input tokens | Output tokens | Time |
|---|---|---|---|
| Whole contract | 11,014 | 764 | 6.8 s |
| Picked sections | 10,752 | 1,821 | 13.2 s |

At this length, picking saves nothing and takes twice as long.

## Safeguards when sections are picked

- Clauses that a chosen clause refers to are added automatically, one step deep.
- The titles of clauses left out are still shown, and the agent is told to ask if one could matter.
- If the picks are unusable, the whole contract is read.

## What this doesn't show

- The contract, notes and labels have the same author, and each method was run once or twice.
- Section titles here are clear. Vague titles such as "Miscellaneous" would make picking harder.
- The picking path hasn't been tried on a truly long contract, which is where it is meant to be used. The 10,000-token
  limit is a judgment, not a measured crossover point.
- Vector search may still suit other jobs, such as finding similar past projects, which have no table of contents.

Re-run the chosen method with `npm run eval:contract -- --live`. The search comparison was a one-off experiment and isn't
in the repository, because its embedding library is 471 MB.
