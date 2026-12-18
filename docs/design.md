# ScopeCatch design

ScopeCatch reads a contractor's site notes and photos, compares them with the signed estimate and contract, and drafts a
change order for work nobody has billed. A person approves every one.

```mermaid
flowchart LR
  person([Person]) --> web[Web app]
  web -->|approve, reject, reopen| core
  web -->|starts a run| agent
  subgraph agent[Agent run]
    billing[Billing specialist]
    schedule[Schedule specialist]
  end
  agent --> gateway[Model gateway] --> claude[(Claude)]
  agent --> mcp[MCP server]
  code([Claude Code]) --> mcp
  mcp -->|read, draft, propose| core[Core library]
  core --> db[(Postgres)]
```

| Part | Job |
|---|---|
| `packages/core` | Data, prices, permissions, approvals, schedule, audit log. Every rule is enforced here. |
| `packages/mcp` | The 15 tools an agent may use. None of them approves anything. |
| `packages/agent` | The two specialists, the model gateway and the evals. |
| `packages/web` | Screens for adding notes, running the agent, reviewing drafts and inspecting runs. |

## What happens in a run

1. A person presses **Run the agent**. The server checks their permission, the company's daily spending limit, and that no
   other run is working on the project, then saves the run before any model is called.
2. Both specialists start at once and read the project through MCP, with the same permissions and checks as any other client.
3. The billing specialist gets the estimate, contract, notes, photos, existing change orders, and similar past jobs. It
   returns findings, questions and, if something is billable, cost codes with quantities and quotes.
4. The server prices the lines and checks every quote against the records. If it refuses the draft, the model sees why and
   may correct it twice.
5. The schedule specialist proposes lost work days. Code works out which dates would move.
6. Every step is saved with its time, tokens and cost. A person reviews the draft beside its evidence and decides.

## Main decisions

Each of these also has a short [decision record](adr/README.md) with the alternatives that were considered.

### The model judges, and code does the rest

- **The steps are fixed.** They never vary, so letting the model pick its own tool calls would add cost and ways to fail.
- **The model can't set a price.** It chooses a cost code and quantity, and there is no field for a price. Money is whole
  cents, quantities are thousandths of a unit, and rates are basis points, so there are no rounding surprises.
- **The model finds lost days; code moves the dates.** The original plan is never edited. Applied delays are added on
  top, and gaps in the plan absorb them first.
- **Unknown isn't zero.** If the records don't state added time, the schedule impact is "not estimated", not "0 days".

### An agent can't approve its own work

- There is no approve tool, and the approval code refuses the agent channel even when it acts for an owner.
- A run started by a manager still acts as the agent.
- The database refuses to mark a change order sent without a recorded approver, even if application code has a bug.
- Approval covers one exact revision. If the draft changed after someone opened it, the approval is refused until they
  open the new version.
- Changes and their audit entries commit together, refusals are logged, and the log can't be edited.

### Every charge shows its evidence

- Each line must quote a record from the same project word for word. This proves the quote is real, not that it justifies
  the charge, so the review screen shows the whole record around it.
- A photo can raise a question but can't justify a charge alone. The server can check a quote, but not what a model says
  it saw.
- Site notes can't be edited, because change orders quote them. A correction is a new note.
- Internal costs never reach the agent's model, and other clients' job names are removed from past jobs.

### Two specialists

Billing and schedule are different questions about the same notes: a rain delay moves the finish date but isn't
billable. One agent doing both scored just as well on the schedule cases, so accuracy isn't the reason for the split.
Running them separately lets them work at the same time, and leaves the tested billing agent unchanged. No model decides
which to run: both always do, since a missed charge or delay costs more than the extra call.

### Retrieval was measured

- **Contracts:** short ones are sent whole. For long ones a small model picks sections from the table of contents. It
  covered 24 of 24 notes, against 21 at best for keyword and vector search. [Details](contract-search.md)
- **Past jobs:** vector search, because "have we seen this before?" is a question about similarity. Past jobs prompt
  questions but never justify a charge. [Details](project-memory.md)

### The model was chosen by a test

The rule was written before the test. Sonnet 5.5 costs about half as much as Opus 5.5 and passed 117 of 120 runs against
120, but it missed the same lesson from a past job every time. Opus stayed. [Details](ab-test.md)

### Cost and failure

- A run may spend $0.50 and a company $5 a day, at list prices. An unfinished run counts as the most it could cost, so
  starting several at once can't get past the limit. Limits are checked before each call, so one call can go slightly over.
- A call that stalls is tried once more. An answer that doesn't fit the expected shape is not retried, because asking until
  something passes would hide a real problem.
- If the schedule specialist fails, the billing draft is still saved.
- A run is saved before it starts, so a crash shows up as "Not finished".

### One model gateway

Everything that calls a model goes through one function type, with three versions: the Claude command line for development,
the Claude API for servers, and saved replies for tests. Saved replies let CI replay every eval without a key, and fail when
a prompt changes without new replies being recorded.

## Security

- The web server fixes who the user is; a request can't choose. It refuses requests from other sites and can't be framed.
- **There is no login yet.** The app listens on one computer only, and the Kubernetes setup has no public address.
- Every query is limited to one company.
- Notes, contracts and text in photos are treated as information, not instructions. Eval cases cover attempts to
  instruct the agent through them.
- Run records hold prompts and answers but not tool results, some of which include costs that field crews may not see.
- The approval rules assume the agent can't run commands on the server. An agent with a terminal on the same machine could
  open the database directly.

## What would change for real customers

In this order:

1. **Sign-in,** with each person's identity taken from their session. Nothing else matters until this exists.
2. **A hosted Postgres.** The database runs inside the app, so there can be only one copy of the server. The schema is
   standard Postgres, and everything reaches it through one function (`WithDb`), but queries would need testing with
   several connections at once. Today a lock makes them take turns.
3. **Runs in a queue** instead of the web server, so they survive a crash and can be spread across servers.
4. **Evals from real notes.** The current cases come from one author and no longer show where the agent fails.
5. **Retention and deletion.** Run records copy site notes and contract text, and are kept forever today.
6. **Photos in file storage** rather than in database rows.
