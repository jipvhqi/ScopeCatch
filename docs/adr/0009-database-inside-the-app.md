# 9. The database runs inside the app

**Date:** 2026-12-16 · **Status:** Accepted, to be replaced for real customers

## Context

A reviewer should be able to clone the project and run it with `npm install`, with no Docker and no database server.
The data model still needed real Postgres features: enums, triggers for the audit log, and pgvector.

## Decision

Use PGlite, which is Postgres running inside the Node process and saved to a folder, with Drizzle for the schema and
queries. The same setup is used when deployed.

## Alternatives considered

- **SQLite.** No pgvector, and the schema wouldn't carry over to Postgres later.
- **A Postgres server in Docker.** Adds an install step for everyone who tries the project.
- **A hosted Postgres for the deployment.** The right choice for real customers. It was not set up or tested here, so
  the deployment doesn't claim it.

## Consequences

- Only one process can open the database, and a lock makes queries take turns.
- The Kubernetes deployment is therefore one copy of the server with a persistent volume, replaced rather than rolled
  during an update. It can't be scaled out.
- The schema is standard Postgres and all access goes through one function (`WithDb`), so moving to a server is
  contained, but queries would need testing with several connections at once.
