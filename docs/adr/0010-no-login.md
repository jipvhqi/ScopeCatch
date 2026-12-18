# 10. No login, so no public address

**Date:** 2026-12-16 · **Status:** Accepted, to be replaced for real customers

## Context

This is a portfolio project. Its subject is the agent, the evals and the approval rules. A half-built login would be
worse than none, because it would look like protection.

## Decision

- There is no login. The current user comes from the `SCOPECATCH_USER` setting, and roles are read from the database.
- Because of that, the server listens on `127.0.0.1` by default, and the Kubernetes files define no Service or Ingress.
  Access is through `kubectl port-forward`.
- The web server fixes who the user is for every request, refuses requests from other sites, and can't be framed.

## Alternatives considered

- **A simple shared password.** Proves nothing about who approved a change order, which is the point of the audit log.
- **A full sign-in service.** Out of scope, and it would be the first thing built for real customers.

## Consequences

- The roles and approval limits are real in code, but "who approved this" is only as true as the setting.
- The app must not be exposed publicly as it is.
- Sign-in is first on the list of what would change for real customers in the [design doc](../design.md).
