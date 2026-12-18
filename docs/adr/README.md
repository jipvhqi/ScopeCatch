# Architecture decision records

One short record per decision that would be expensive to reverse: what was decided, why, and what it costs.
[The design doc](../design.md) describes how the system works today; these records explain how it got that way.

| # | Decision | Status |
|---|---|---|
| [1](0001-model-judges-code-does-the-rest.md) | The model judges, and code does the rest | Accepted |
| [2](0002-agents-cannot-approve.md) | An agent can't approve its own work | Accepted |
| [3](0003-every-charge-quotes-a-record.md) | Every charge quotes a record | Accepted |
| [4](0004-one-model-gateway.md) | One model gateway, with saved replies for tests | Accepted |
| [5](0005-contract-sections-picked-from-contents.md) | Contract clauses are picked from the table of contents | Accepted |
| [6](0006-two-specialists-always-both.md) | Two specialists, and both always run | Accepted |
| [7](0007-vector-search-for-past-jobs.md) | Vector search for past jobs | Accepted |
| [8](0008-model-chosen-by-a-test.md) | Opus 5.5 stays, chosen by a test with the rule set first | Accepted |
| [9](0009-database-inside-the-app.md) | The database runs inside the app | Accepted, to be replaced for real customers |
| [10](0010-no-login.md) | No login, so no public address | Accepted, to be replaced for real customers |

## Adding one

Copy the headings from any record, use the next number, and add a row here. Records aren't rewritten when a decision
changes: write a new one and mark the old one "Replaced by #N".
