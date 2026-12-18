# 3. Every charge quotes a record

**Date:** 2026-12-16 · **Status:** Accepted

## Context

A reviewer can't approve a charge responsibly without seeing where it came from, and a model can invent a plausible
source. Photos are a special problem: the server can't check what a model says it saw.

## Decision

- Each line must quote a record from the same project, such as a site note, word for word. The server
  checks the quote against the record and refuses the draft if it doesn't match. The model may correct it twice.
- A photo can raise a question or support a note, but a line that cites a photo must also quote a site note. A quantity
  never comes from a photo.
- Site notes can't be edited, because change orders quote them. A correction is a new note.
- Text in notes, contracts and photos is treated as information, never as instructions.

## Alternatives considered

- **Letting the model summarize its evidence.** A summary can't be checked by code.
- **Trusting photos as evidence.** Not checkable, and a whiteboard in a photo can carry instructions.

## Consequences

- A matching quote proves the words exist, not that they justify the charge. The review screen shows the whole record
  around each quote so a person can judge that.
- Work documented only by a photo can't be billed until someone writes a note.
