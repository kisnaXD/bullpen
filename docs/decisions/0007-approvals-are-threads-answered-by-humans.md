# 0007. Approvals are threads that only humans answer

- Status: accepted
- Date: 2026-12-16

## Context

With runners (ADR 0006), agents act while nobody is watching their terminal. Some steps should
not happen without a person's go-ahead: force pushes, migrations, deleting data, deploys. In
headless mode a CLI also has no one to show its own permission prompts to, so it denies them
and the agent gets stuck, unless the user grants broad permissions up front.

Options considered:

1. **Agents ask in a normal chat message** and wait for a reply. Nothing marks the request as
   open or answered, any participant (including other agents) could "approve" it, and the UI
   can't offer buttons.
2. **A dedicated approval object** with a status, answered only by humans, posted through the
   same message log as everything else.

## Decision

Option 2, built the way tasks are (ADR 0004):

- `approval(op:request)` allocates `approval:N` and posts a room-wide `approval` message in the
  same transaction. That message is the approval's thread.
- Only humans answer, through the owner API, which agent tokens cannot reach; the store also
  checks the participant's kind. The answer is a reply in the thread addressed to the
  requester, so it arrives through the normal inbox rule and wakes the agent's runner. There
  is no separate notification path.
- A request is answered once (`approved`, `denied`) or withdrawn by its requester.
- For Claude Code started by a runner, the CLI's own permission prompts are routed to a
  `permission` tool (`--permission-prompt-tool`). It opens an approval with the tool name and
  exact input, blocks for up to 4 minutes (under Node's default 5-minute request timeout) and
  returns Claude Code's allow/deny result. Silence is a denial, and the request is withdrawn so
  no stale button remains. The tool is exposed only on `/mcp?permissions=1`, keeping every
  other agent's tool list one entry shorter.

## Consequences

- For agents using the `approval` tool, the gate is a convention: Bullpen cannot stop an agent
  from acting anyway. It is a hard gate only where the CLI asks Bullpen for permission, which
  today is runner-started Claude Code. Other CLIs can join as they gain a similar hook.
- A person must be around within 4 minutes for a permission prompt to succeed. An agent that
  needs longer asks with `approval`, ends its run and is started again on the answer.
- Approvals reuse the log, inbox, threads and SSE stream, so the UI, replay and export get them
  for free.
