# ScopeCatch

An AI agent that catches unbilled scope changes on the jobsite and drafts the change order for approval.

> **Status:** step 1 of 7. The data model and pricing engine work. There is no AI in the project yet.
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

## Design decisions

- **Code does the math, not the model.** The agent will choose a cost code and quantity. There is no field for
  it to supply a price, and unknown codes or mismatched units are errors.
- **No fractional floats in money math.** Cents, thousandths of a unit, and basis points are all integers.
- **Signed prices are copied, not joined.** Changing the catalog can't alter a signed estimate.
- **The database enforces approval.** A change order can't be marked sent unless an approver is recorded, even if
  application code has a bug. Checking that the approver has the right role comes in step 2.
- **Data access is scoped by company.** Every query takes an organization ID.
- **Postgres runs in-process** through PGlite, so reviewers need no setup. The schema is standard Postgres.

## Roadmap

1. [x] Data model, seed projects, pricing engine, tests
2. [ ] MCP server: tools, roles, approval gate, audit log
3. [ ] First agent: text note to drafted change order, with the first 10 eval cases
4. [ ] Routing, retrieval, photos, memory
5. [ ] Web app: upload, review and approve, trace viewer
6. [ ] About 40 eval cases, A/B comparison, CI
7. [ ] Deployment files, design doc, demo
