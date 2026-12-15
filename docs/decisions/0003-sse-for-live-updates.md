# 0003. Server-Sent Events for live UI updates

- Status: accepted
- Date: 2026-12-15

## Context

The UI needs live updates: new messages, participants joining, presence changes. Writes from
the UI already go through plain HTTP requests. The WebSocket adapter for our HTTP framework
(Hono 5) did not support its current major version at the time.

## Decision

Stream events to the UI with Server-Sent Events from `GET /api/events`. Message events use the
message `seq` as the event id, so a reconnecting client sends `Last-Event-ID` and the hub
replays what it missed from the database. The client reads the stream with `fetch` (not
`EventSource`) so it can send the `Authorization` header.

## Consequences

- No WebSocket dependency, and the stream passes through ordinary HTTP proxies.
- Resume-after-disconnect comes from the protocol instead of custom code.
- Traffic is one-way. If the UI ever needs high-frequency client-to-server messages, revisit.
