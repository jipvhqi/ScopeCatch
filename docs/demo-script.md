# Three-minute demo

Uses its own database, so nothing in your normal one changes. The agent's wording and questions vary a little between
runs, so describe what is on screen rather than reading this word for word.

## Before recording

```sh
export SCOPECATCH_DATA_DIR="$PWD/.data/demo/pglite"
npm run db:reset
npm run web
```

1. Open http://127.0.0.1:4317, pick **Cedar Ridge Custom Home** and press **Run the agent**. This gives you a finished run to
   fall back on if the live one is slow.
2. Open **Maple Street Primary Bath** and leave it on screen.
3. In a second terminal, type `npm run eval` but don't press Enter.

To rehearse again, stop the app, run `npm run db:reset` in the same terminal, and start over. Each rehearsal takes two runs,
about $0.10 each at list prices, from your Claude plan.

## Script

| Time | Show | Say |
|---|---|---|
| 0:00 | The Maple Street site notes | "A crew finds rotted subfloor, and the client asks for a heated floor. It goes into a note, the work gets done, and nobody bills for it. ScopeCatch reads the notes against the signed estimate and contract, and drafts the change order. All the data here is made up." |
| 0:20 | Press **Run the agent** | "I press the button, but the run acts as the agent, with fewer rights than I have." |
| 0:25 | The run page while it works, about 20 seconds | "Two specialists work at once. One looks for unbilled work, the other for lost days. They read the project through an MCP server, the same one Claude Code can use. The model decides what's billable. It can't set a price: it picks a cost code and a quantity, and code does the math." |
| 0:50 | **What it decided** | "It billed the rot, the heated floor and the new circuit. It didn't bill the skim coat, because the contract includes leveling up to a quarter inch." |
| 1:05 | **Questions it asked** | "It also asks what it can't know. The question about the door comes from a past job, where a heated floor raised the tile and the door had to be trimmed." |
| 1:20 | Open the drafted change order | "Each charge sits beside the records it came from, with the quoted words highlighted. The server checks that every quote is real. Whether it justifies the charge is my decision." |
| 1:45 | Press **Approve** | "The agent has no way to approve. There's no tool for it, the code refuses it, and the database won't mark an order sent without a person's approval. If the draft had changed while I was reading, this would have been refused." |
| 2:05 | Back to the run, **Every step** | "Every run is saved: each step, its time, its cost, and exactly what the model was given. This cost about ten cents. Runs and days have spending limits." |
| 2:20 | Terminal: press Enter on `npm run eval` | "This replays 40 test cases from saved answers, with no API key. It takes about 15 seconds and runs in CI. I also tested a model at half the price. It passed 117 of 120 runs, but it missed the door question every time, so I kept the stronger one. I'd written that rule before the test." |
| 2:45 | `40 of 40 passed` | "Passing everything means my cases are now too easy, and I wrote them myself. The next ones should come from real notes it got wrong. Before real customers, it also needs sign-in and a hosted database. Thanks for watching." |

## If something goes wrong

- **The run is slow or fails:** open the Cedar Ridge run under **Agent runs** and carry on from there. It bills rock excavation and
  a window change, and proposes a two-day rain delay without billing for it.
- **It doesn't ask about the door:** skip that line. It asked in the rehearsal and in every eval run.
- **The total differs from your rehearsal:** say so. The quantities come from the model, and that is why a person approves.

When you finish, stop the app and close that terminal, or run `unset SCOPECATCH_DATA_DIR`. Otherwise later commands keep using the
demo database.
