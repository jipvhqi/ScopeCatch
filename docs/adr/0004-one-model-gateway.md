# 4. One model gateway, with saved replies for tests

**Date:** 2026-12-16 · **Status:** Accepted

## Context

The project had to run without an Anthropic API key, CI had to test the agent without any login, and a server
deployment still needed a path that doesn't depend on a command-line tool.

## Decision

Everything that calls a model goes through one function type, with three versions:

- **Claude command line** (`claude -p`), the default. It uses the developer's own Claude login.
- **Claude API**, chosen with `SCOPECATCH_PROVIDER=api` and `ANTHROPIC_API_KEY`.
- **Saved replies**, keyed by the prompt. Tests and CI use these.

If a prompt changes and no reply was recorded for it, the eval fails instead of quietly passing.

## Alternatives considered

- **API only.** Needs a key to try the project at all.
- **Mocking the model inside each test.** Mocks drift from the real prompts; saved replies are tied to them.

## Consequences

- CI replays every eval in seconds with no key.
- Replays test the code around the model, not the model. Only a live run does that.
- The API version calls the HTTP endpoint directly instead of using the official SDK, and has only been tested against
  a stand-in server. Moving to the SDK and running it against the real API are both still to do.
