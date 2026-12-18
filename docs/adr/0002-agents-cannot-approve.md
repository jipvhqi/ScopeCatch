# 2. An agent can't approve its own work

**Date:** 2026-12-16 · **Status:** Accepted

## Context

The agent drafts change orders that go to clients. An instruction in a prompt ("never approve") can be ignored or
overridden by text in a site note, so it can't be the only thing between a draft and a client.

## Decision

Enforce approval in three layers, none of which is the prompt:

- **Tools:** the MCP server has no approve, reject or reopen tool.
- **Permissions:** the approval code refuses the agent channel, even when the agent acts for an owner.
- **Database:** a change order can't be marked sent without a recorded approver.

Approval also covers one exact revision. If the draft changed after someone opened it, the approval is refused. Every
change and refusal is written to an audit log that can't be edited.

## Alternatives considered

- **A prompt rule only.** Not enforceable.
- **Auto-approval under a dollar limit.** Useful later, but it needs real usage data to set the limit, and there is none.

## Consequences

- Every change order waits for a person, even a small one.
- The rules assume the agent can't run commands on the server. An agent with a terminal on the same machine could open
  the database directly. This is listed in the README's known limits.
