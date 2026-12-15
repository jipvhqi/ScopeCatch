# Could a cheaper model do the billing review?

**Decision:** no. Keep Claude Opus 5.5. Claude Sonnet 5.5 costs about half as much and never overbilled, but it failed
the same case every time.

## Method

All 40 billing cases, three times each, on both models at medium effort: 240 reviews. The models took turns, so a slow
or busy period affected both. The rule for switching was written in `evals/compare.ts` before the first comparison run.
`npm run eval:ab` prints the full report from the saved results.

| | Opus 5.5 (in use) | Sonnet 5.5 |
|---|---|---|
| Runs passed | 120 of 120 | 117 of 120 |
| Runs that billed too much | 0 | 0 |
| Cases that passed only sometimes | 0 of 40 | 0 of 40 |
| Questions asked | 111 | 74 |
| List price per review, prompts cached | $0.030 | $0.015 |
| Median model time | 8.9 s | 7.1 s |

| Rule for switching, set before the runs | Met? |
|---|---|
| Bills too much no more often | yes |
| Pass rate at most 2 points lower | no, 2.5 lower |
| No case that always passes now and would always fail | no, 1 case |
| At most 20% more questions | yes |
| At least 20% cheaper | yes |

## The case that decided it

A client asks for a heated floor. On past jobs, the electrical circuit was missed once, and once the heating mat raised
the floor so the door had to be trimmed. Opus asks about both. Sonnet asks only about the circuit. Three more Sonnet runs,
read by hand, did the same, so this is a real miss and not a strict check.

A missed door costs more than the cent or two saved on a review. For a company running thousands of reviews a day, the
answer could be different.

## What this doesn't show

- **One case decided it.** On case counts alone, the difference could easily be chance (sign test p = 1.00). The rule
  rejects Sonnet because the miss is consistent and is the kind of mistake past jobs are there to prevent.
- **Three repeats of a case aren't three independent tests.** They show consistency, not more coverage.
- **The cases are too easy for Opus.** With no failures, they can't show where it breaks.
- **The prompt was written while testing on Opus,** which may favor it. Rewording the past-jobs instruction might fix Sonnet,
  but tuning it on this one case would prove little.

## A correction made along the way

The first report said Sonnet was about 30% cheaper. Opus's prompts were still cached from earlier runs, while Sonnet paid
full price in round 1. The report now compares cost only from round 2 on, when both were cached. This was changed after
seeing the results, and it doesn't affect the decision: the cost condition was met either way.
