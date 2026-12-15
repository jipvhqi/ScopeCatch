# ScopeCatch

An AI agent that catches unbilled scope changes on the jobsite and drafts the change order for approval.

> **Status:** step 6 of 7 done. The agent works, the web app covers the whole loop, and evals run in CI. Deployment files,
> a design doc and a demo script come next.
> All companies, people, prices and contract terms are synthetic.

## The problem

A crew finds rotted subfloor, or a client asks for heated tile during a site visit. It goes into a note, the
work gets done, and nobody bills for it. ScopeCatch will compare site notes with the signed estimate and
contract, price anything out of scope, and draft a change order for the contractor to approve.

## Run it

Requires Node 24 or later. No API key, Docker or database server needed.

```sh
npm install
npm test
npm run demo       # prices a sample change order, in memory
npm run db:reset   # erases and reloads the local demo database in .data/
```

## Run the agent

```sh
npm run db:reset
npm run web                     # then open http://127.0.0.1:4317
```

Pick a project and press **Run the agent**. If it asks something, answer in a site note and run it again. The same run
from the terminal is `npm run agent -- proj_cedar`.

The review screen puts each charge beside the records the agent quoted, with the quoted words highlighted. You can
approve, reject or reopen there, or with `npm run review -- co_cedar_1` in the terminal.

This runs through the Claude Code command line with your own login, so it needs no API key but counts against your
plan's limits. Set `SCOPECATCH_MODEL` to try another model.

The agent runs two specialists at once. One looks for unbilled work. The other looks for lost work days and proposes a
delay, which moves nothing until you apply it:

```sh
npm run review -- delay_cedar_1     # shows which dates would move, then asks
```

The billing specialist also sees how similar past jobs went, so it can ask about things that were missed before. The
first run downloads a small search model (about 33 MB) into `.data/models`. After that, the search runs offline.

Each run is saved, including failed ones. Its page shows what the agent decided and asked, how long each step took, what
it cost at API list prices, and the exact text each model call was given.

Spending is limited at API list prices: $0.50 a run, and $5 a day for the company. Set `SCOPECATCH_DAILY_LIMIT_USD` to
change the daily limit.

### Add site photos from the terminal

```sh
npm run photo -- proj_maple ~/Desktop/rot.jpg --note note_maple_subfloor --caption "By the old toilet"
npm run review -- photo_maple_1     # saves a copy you can open
```

JPEG, PNG or WebP. Photos are resized and stripped of location data before they are stored, and the original isn't
kept. `npm run db:reset` deletes uploaded photos. Reviewing a project sends its photos to Claude.

## Evals

```sh
npm run eval                    # replays saved replies: free, offline, no login needed
npm run eval -- --new           # calls the model only for cases with no saved reply
npm run eval -- --live          # calls the model again for every case
npm run eval:ab                 # compares two versions of the agent, from saved results
npm run eval:schedule           # checks that lost days are found and put on the right task
npm run eval:contract           # checks that the right contract clauses are found
npm run eval:memory             # checks that useful past jobs are found
npm run eval -- --no-memory     # the billing cases without past jobs, for comparison
```

| Billing eval | Model | Passed | Tokens in / out | Equivalent API list price |
|---|---|---|---|---|
| 2026-12-16 | claude-opus-5-5, medium effort | 40 of 40 | 326,983 / 43,756 | $1.55 |
| 2026-12-16, without past jobs | claude-opus-5-5, medium effort | 37 of 40 | 300,684 / 40,311 | $2.42 |

Prices vary between runs mostly because of prompt caching. The schedule eval passed 14 of 14 in two runs (claude-opus-5-5, low effort).

Each billing case checks cost codes, net quantities, whether a draft should exist at all, and that no schedule impact was
invented. In a separate test of consistency, the agent passed all 40 cases three times over, 120 of 120 runs.

Read this result for what it is: a perfect score on cases written by the same author as the prompt and the sample data.
It means these cases no longer show where the agent fails, not that it never does. Six are repeats of the long-contract cases, run through the section-picking path.
Four cases use photos: two real public-domain pictures and two drawn whiteboards
([sources](packages/agent/evals/photos/SOURCES.md)). It shows that the agent works, not how often it would be right on real jobs. The next cases should come from real notes it got wrong. Replay checks the code around the model; only a live run tests the model.
Both modes share the saved section picks, so after a `--live` run, also run `npm run eval -- --no-memory --new`.

## Use it from Claude Code

Run `npm run db:reset`, start `claude` in this folder, and approve the `scopecatch` server from `.mcp.json`. Then ask:

> Check the Maple Street project for work we haven't billed, and draft a change order.

Review the draft yourself in a separate terminal:

```sh
npm run review                  # list change orders
npm run review -- co_maple_1    # read it, then approve, reject or reopen
npm run review -- audit         # see who did what
```

Once it is approved, the agent can send it. Sending is simulated: nobody is contacted.

The server acts for the user in `SCOPECATCH_USER`. Try `user_field`, who can draft but can't see costs or send.
`review` defaults to `user_pm`; set `SCOPECATCH_USER=user_owner` to approve totals over $5,000.

## Design decisions

- **Code does the math, not the model.** The agent will choose a cost code and quantity. There is no field for
  it to supply a price, and unknown codes or mismatched units are errors.
- **No fractional floats in money math.** Cents, thousandths of a unit, and basis points are all integers.
- **Code decides the steps; the model makes one judgment.** The steps never vary, so letting the model pick its own tool
  calls would add cost and ways to fail. If the server refuses a draft, the model sees why and may correct it twice.
- **The agent is an ordinary MCP client.** It has the same permissions, checks and audit trail as Claude Code.
- **A photo can raise a question, but can't justify a charge alone.** The server can check a quote, but not what a model
  says it saw. So a line citing a photo must also quote a site note, quantities never come from photos, and the review
  command labels photo descriptions as the AI's own. The server enforces the first rule; the second is only an
  instruction to the model, covered by an eval case.
- **Contract retrieval was measured, not assumed.** Short contracts are sent whole. For long ones a small model picks
  sections, because it beat keyword and vector search: 24 of 24 notes covered, against 21 at best.
  [Details and limits](docs/contract-search.md).
- **The model was chosen by a test with the rule set first.** Claude Sonnet 5.5 costs about half as much and passed 117 of
  120 runs, but it always missed a lesson from a past job. Opus 5.5 stays. [Details](docs/ab-test.md).
- **Past jobs use vector search, the opposite choice from contracts.** A history has no table of contents, and "have we
  seen this before?" is a question about similarity. Past jobs prompt questions but never justify a charge.
  [Details and limits](docs/project-memory.md).
- **The model finds lost days; code moves the dates.** The plan is never edited. The current schedule is the plan plus
  applied delays, and gaps in the plan absorb delays first. Weekends are skipped, but public holidays aren't modeled.
- **Two specialists, because they answer different questions.** A rain delay moves the finish date but isn't billable.
  One agent doing both jobs scored just as well on schedule cases, so accuracy isn't the reason for the split. Running
  them separately lets them work at the same time, and leaves the tested billing agent unchanged. There is no routing
  model: both always run, since a missed delay or charge costs more than the extra call.
- **Unknown isn't zero.** If the records don't state added time, the schedule impact is "not estimated", not "0 days".
- **Internal costs never reach the agent's model.** It sees cost codes and client prices, not costs or markup.
- **Model providers are swappable.** Each is one function. Today there are two: the Claude command line and saved replies.
- **Signed prices are copied, not joined.** Changing the catalog can't alter a signed estimate.
- **Agents can't approve.** There is no approve tool, and the approval code refuses the agent channel even for an owner.
- **The database enforces approval too.** A change order can't be marked sent unless an approver is recorded, even if
  application code has a bug.
- **Approval covers one exact revision.** If a draft changes after someone reads it, their approval is refused.
  Approved change orders are locked. To correct one before it is sent, a person reopens it with a reason, and it
  needs approval again.
- **Nobody can approve a version they haven't read.** If the agent revises a draft while someone has it open, the approval
  is refused and the Approve button is replaced until they open the new version.
- **The review screen shows whole records, not just quotes.** A highlighted quote can be real and still misleading, and
  the sentence after it is often what shows that. Photo descriptions are labeled as the AI's own.
- **Every run leaves a record.** It is saved before work starts, so a crash still shows up as "Not finished". The program
  writes it, not the model, which has no tool to read or change its own history.
- **Spending limits fail safe.** An unfinished run counts as the most it could cost, so starting several at once can't get
  past the daily limit. Limits are checked before each call, so one call can go slightly over.
- **One run at a time per project.** Two at once would each miss the other's draft and could bill the same work twice.
- **The person presses the button, but the run acts as the agent.** It gets no more rights from being started by a manager.
- **Site notes can't be edited.** Change orders quote them as evidence, so a correction is a new note.
- **Run records hold prompts and answers, but not tool results.** Some tool results include internal costs, which field
  crews may not see. Whatever the model was given is already in its prompt.
- **The web API acts as a person, so it is closed to other sites.** It listens on this computer only, refuses requests
  from other origins or host names, and can't be framed. The server fixes who the user is; a request can't choose.
- **React and a small Hono server, not a full-stack framework.** The server runs the same core library as the other
  commands, without a bundler in between. The screen only displays rules; the core library enforces them.
- **Every line needs evidence.** Citations must quote a record from the same project word for word. This proves the
  quote is real, not that it justifies the line, so a person still reviews it.
- **Changes and audit entries commit together.** Refused attempts are logged too, and a trigger blocks edits to the log.
- **Data access is scoped by company.** Every query takes an organization ID.
- **Postgres runs in-process** through PGlite, so reviewers need no setup. The schema is standard Postgres.

## Known limits

- **Accepted change orders don't move the schedule yet.** Their schedule impact is recorded, but dates move only when a
  site note reports lost time and someone applies that delay.
- **The agent doesn't revise its own drafts.** If a new note changes something already drafted, such as a measurement,
  reject that draft and run the agent again.
- **Delays are still decided in the terminal,** and sending is done through MCP.
- **A run stopped partway blocks its project for 10 minutes.**
- **Run records are kept forever.** They contain copies of site notes and contract text, so a real product would need a
  retention period, and a way to delete them with the project.
- **Failed model calls report no cost,** so they don't count toward the spending limits. The run page says when this happens.
- **Local identity is trusted.** `SCOPECATCH_USER` is a setting, not a login. A hosted version needs real sign-in.
- **The approval gate assumes the agent has no shell.** Someone who can run commands on this machine, including an
  agent with terminal access, could run the review command, call the web app or open the database. Hosting the server separately
  from the agent closes that gap.

## Roadmap

1. [x] Data model, seed projects, pricing engine, tests
2. [x] MCP server: tools, roles, approval gate, audit log
3. [x] First agent: text note to drafted change order, with the first 10 eval cases
4. [x] Photos, contract retrieval, schedule specialist, memory of past jobs
5. [x] Web app: notes and photos, run the agent, review and approve, agent run view
6. [x] 40 billing eval cases, repeated runs, A/B comparison, CI
7. [ ] Deployment files, design doc, demo
