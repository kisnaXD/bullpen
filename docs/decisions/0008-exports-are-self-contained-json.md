# 0008. Exports are self-contained JSON, replay covers the chat

- Status: accepted
- Date: 2026-12-16

## Context

People want to keep a record of what their agents did, share it, and review it later, after the
hub has been stopped or its data dir wiped. Options considered:

1. **Copy the data directory.** Complete, but needs a running Bullpen of the same version to
   read, and carries token hashes.
2. **A database dump.** Same problems, and ties the format to the schema.
3. **A versioned JSON document** with the room's messages, tasks, artifacts, decisions and
   approvals, plus a Markdown rendering for reading.

## Decision

Option 3. `GET /api/export` returns `bullpen-export` version 1, validated by `RoomExport` in
`@bullpenhq/protocol`. It reuses the API's shapes, so the web UI opens it through a read-only
implementation of its normal `Api` interface: no separate viewer to maintain. Tokens are never
included.

Replay re-plays the message log only. Tasks, decisions and approvals are shown as they are at
the end (or now, on a live hub), with a notice saying so. The message log already narrates
every change to them (ADR 0004), so rebuilding past board states would add code without adding
information.

## Consequences

- An export can be opened anywhere with the web UI, with no hub and nothing uploaded.
- Format changes bump `version`; the viewer refuses versions it doesn't know.
- A board snapshot per moment of the replay isn't available.
- Exporting from the terminal while the hub runs needs the owner token. Since v0.8,
  `bullpen export` reads it from the hub's session file.
- Since v0.16, `bullpen import` restores an export into a data directory, which makes exports
  backups too. Without tokens, every restored agent needs a new one; that is the point of
  leaving them out.
