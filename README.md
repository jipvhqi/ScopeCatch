# ScopeCatch

An AI agent that catches unbilled scope changes on the jobsite and drafts the change order for approval.

A crew finds rotted subfloor, or a client asks for heated tile during a site visit. It goes into a note, the work gets
done, and nobody bills for it. ScopeCatch compares site notes and photos with the signed estimate and contract, prices what
is out of scope, and drafts a change order. A person approves every one.

> A portfolio project, not a product. All companies, people, prices and contract terms are synthetic. It has no login, so it runs
> on your own computer or a private server only.

**Read more:** [design](docs/design.md) · [decision records](docs/adr/README.md) · [choosing the model](docs/ab-test.md) · [contract search](docs/contract-search.md) ·
[past jobs](docs/project-memory.md) · [deployment](docs/deploy.md) · [demo script](docs/demo-script.md)

## Demo

A 100-second screen recording with no sound: one agent run on the Maple Street sample project, the review screen, approval,
and the eval replay.

<video src="https://github.com/user-attachments/assets/2e6b6ee7-5ad1-48e2-bdc6-d0cb0f64771a" controls muted width="100%"></video>

If no player appears above, [open the video](ScopeCatch_Demo.mp4) (10 MB).

## Run it

Requires Node 24 or later. No Docker or database server needed.

```sh
npm install
npm test
npm run eval       # replays 40 agent test cases from saved replies, with no login or API key
npm run db:reset   # erases and reloads the local demo database in .data/
npm run web        # then open http://127.0.0.1:4317
```

Pick a project and press **Run the agent**. If it asks something, answer in a site note and run it again. The review screen
puts each charge beside the records the agent quoted, where you can approve, reject or reopen it.

Running the agent uses the Claude Code command line with your own login, so it needs no API key but counts against your plan's
limits. To use the Claude API instead, set `SCOPECATCH_PROVIDER=api` and `ANTHROPIC_API_KEY`. That has only been tested against a
stand-in server so far.

The first run downloads a small search model (about 33 MB) into `.data/models`. Reviewing a project sends its notes and photos to
Claude.

| Setting | Default | |
|---|---|---|
| `SCOPECATCH_USER` | `user_pm` | Who you are. Try `user_field`, who can't see costs or approve, or `user_owner`, who can approve over $5,000. |
| `SCOPECATCH_MODEL` | `claude-opus-5-5` | The main model |
| `SCOPECATCH_DAILY_LIMIT_USD` | `5` | Daily spending limit at list prices. Each run is also limited to $0.50. |
| `SCOPECATCH_DATA_DIR` | `.data/pglite` | Where the database is. Use a full path. |

### From the terminal

```sh
npm run agent -- proj_cedar         # run the agent
npm run review                      # list change orders and delays
npm run review -- co_cedar_1        # read one, then approve, reject or reopen it
npm run review -- delay_cedar_1     # see which dates would move, then apply or dismiss it
npm run review -- audit             # see who did what
npm run photo -- proj_maple ~/Desktop/rot.jpg --note note_maple_subfloor --caption "By the old toilet"
```

Photos can be JPEG, PNG or WebP. They are resized and stripped of location data before they are stored.

### From Claude Code

Start `claude` in this folder and approve the `scopecatch` server from `.mcp.json`. Then ask:

> Check the Maple Street project for work we haven't billed, and draft a change order.

Approve the draft yourself in the web app or with `npm run review`. Then the agent can send it. Sending is simulated: nobody is
contacted.

## Evals

| Billing eval, 2026-12-16 | Passed | Tokens in / out | API list price |
|---|---|---|---|
| Claude Opus 5.5, medium effort | 40 of 40 | 326,983 / 43,756 | $1.55 |
| The same without past jobs | 37 of 40 | 300,684 / 40,311 | $2.42 |

Prices vary mostly because of prompt caching. In a separate test, the agent passed all 40 cases three times over. The schedule
specialist passed 14 of 14 in two runs.

**What this does and doesn't show.** The same author wrote the cases, the prompt and the sample data, so a perfect score means
these cases no longer show where the agent fails, not that it never does. Six cases are repeats that test the long-contract
path. Four use photos: two real public-domain pictures and two drawn whiteboards
([sources](packages/agent/evals/photos/SOURCES.md)).

```sh
npm run eval -- --new           # calls the model only for cases with no saved reply
npm run eval -- --live          # calls the model again for every case
npm run eval -- --no-memory     # without past jobs, for comparison
npm run eval:ab                 # the comparison of two models, from saved results
npm run eval:schedule           # lost days are found and put on the right task
npm run eval:contract           # the right contract clauses are found
npm run eval:memory             # useful past jobs are found
```

Replays check the code around the model; only a live run tests the model. After `--live`, also run
`npm run eval -- --no-memory --new`, because both modes share some saved replies. CI runs the tests and replays, and fails if a
prompt changes without new replies.

## Known limits

- **There is no login.** `SCOPECATCH_USER` is a setting, not proof of who someone is.
- **The approval rules assume the agent has no terminal** on this machine. One that does could open the database directly.
- **The agent doesn't revise its own drafts.** If a new note changes something already drafted, reject the draft and run it again.
- **Accepted change orders don't move the schedule.** Dates move only when someone applies a delay from a site note.
- **Delays are decided in the terminal,** and sending goes through MCP.
- **Public holidays aren't modeled.** Weekends are.
- **A run that crashes blocks its project for 10 minutes.**
- **Failed model calls report no cost,** so they don't count toward the spending limits. The run page says when this happens.
- **Run records are kept forever,** with copies of notes and contract text.
- **It has never run on AWS or against the real Claude API.** CI tests the container on a temporary Kubernetes cluster.
  [What was tested](docs/deploy.md)
