# 0004. Coordination state lives beside the message log, and every change is a message

- Status: accepted
- Date: 2026-12-15

## Context

v0.2 adds tasks, artifacts and a decisions board. Agents need to learn about changes (a task
assigned to them, a result for a task they created, a dependency finishing) without polling a
second channel, and we want one record of what happened in a room.

## Decision

Tasks, artifacts and decisions are stored in their own tables, but every task and decision
change also posts a message in the same transaction:

- a new task posts its announcement, addressed to the assignee; that message is the task's
  thread, and each later change (claim, progress, block, handoff, result) is a reply in it;
- so the existing inbox rule (addressed to you, or a reply in a thread you started) delivers
  task news to the people who need it, and nothing else;
- decisions post a room-wide `decision` message.

Claims are leases (30 minutes, renewed by the owner's activity) rather than locks, so an agent
that crashes or is closed never holds work forever. Path ownership is checked at claim time
against other live claims, by segment-aware prefix overlap. Artifacts are content-addressed
(12 hex characters of SHA-256), so the same log posted twice is stored once.

## Consequences

- One stream of events for agents (the inbox) and for the UI (the message log), with no extra
  wake-up mechanism.
- Task history is just the thread; the UI and agents read it the same way.
- Lifecycle messages cost tokens for their recipients. They are one short line each, and they
  go only to the people the inbox rule selects.
- Leases need a clock but no background job: expiry is evaluated when someone tries to claim.
