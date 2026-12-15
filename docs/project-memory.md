# How ScopeCatch remembers past jobs

**Decision:** vector search over the *situation* of each past job, using a small model that runs on your computer. The
billing agent sees the five closest past jobs for each note.

This is the opposite of the choice for [contracts](contract-search.md). A contract has a table of contents a model can
read, and its exceptions often look nothing like the situation they apply to. A job history has no table of contents,
and "have we seen something like this?" is a question about similarity.

## Which search

24 notes in crews' words against 48 synthetic past jobs. The notes and their labels were written before any method was
tried. A note counts only if every useful past job is in the top 5.

| Method | Text searched | Notes fully covered |
|---|---|---|
| Postgres full-text search | situation and handling | 15 of 24 |
| all-MiniLM-L6-v2 | situation | 21 of 24 |
| bge-small-en-v1.5 combined with full-text | situation and handling | 22 of 24 |
| bge-small-en-v1.5 | situation and handling | 23 of 24 |
| bge-base-en-v1.5, a larger model | situation | 23 of 24 |
| **bge-small-en-v1.5** | **situation** | **24 of 24** |

The top few are too close to call on 24 notes. The clear result is that vectors beat keywords here, and that a larger
model or a combined search wasn't needed.

## Does it help the agent?

30 billing cases on claude-opus-5-5. Four were written for this feature, and three of those require a question that a
past job should prompt.

| | Passed | Questions asked |
|---|---|---|
| Without past jobs | 27 of 30 | 25 |
| With past jobs, first instruction | 30 of 30 | 63 |
| **With past jobs, final instruction** | **30 of 30, twice** | **30 and 27** |

Without memory, the agent missed all three lessons: a heated floor can raise the floor into the door, a client's own
wallpaper can run short, and an old switch may not carry added lights. On the other 27 cases, memory changed no result.

The first instruction passed every case but more than doubled the questions, and people stop reading long lists. The
pass rate didn't show this, so the eval now prints the number of questions too.

## Rules

- **Past jobs are never evidence.** The contract decides what is billable. One case checks that an outlet given away
  free on an earlier job is still billed on this one.
- **Other clients stay private.** The agent removes job names before the model sees past jobs, and tells it never to
  mention them to a client. The second part is only an instruction. None of the 15 change orders drafted in the eval
  mentioned a past job.
- **Memory grows from people's decisions.** Sending a change order saves what was billed. Rejecting one saves the reason.
  Nothing the agent does alone is remembered.
- **Notes stay local for this search.** The vectors are computed on your computer. The matching past jobs are then sent
  to Claude with the rest of the review.

## Limits

- One author wrote the history, notes, labels and prompt, and the cases were built around lessons in the history.
  Real histories are messier, and this shows only that the mechanism works.
- The search method was chosen on the same 24 notes it is reported on, so 24 of 24 is optimistic.
- Search always returns five results, even when nothing is similar. The model is told to ignore irrelevant ones.
- Every vector is compared on each search, which is fine for thousands of past jobs. Far more would need an index.
