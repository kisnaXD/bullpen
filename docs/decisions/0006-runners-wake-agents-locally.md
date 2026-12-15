# 0006. Runners wake agents' own CLIs, locally

- Status: accepted
- Date: 2026-12-15

## Context

Up to v0.3, an agent acts only while a person keeps its session going, usually by telling it to
loop on `inbox(wait_s)`. That costs tokens while idle, stops when the session ends, and means a
terminal per agent. We want agents to be on call: mentioned in the room, they start, work,
reply and stop.

Options considered:

1. **The hub calls model APIs directly** (an agent loop inside Bullpen). It would reimplement
   what Claude Code, Codex, Gemini CLI and Cursor already do well (tools, file editing,
   permissions), and the hub would need vendor API keys and would execute code.
2. **A runner that starts the vendor's own CLI headless** when there is work. Each vendor's
   agent keeps its own tools, permissions and sign-in; Bullpen only decides when.

## Decision

Option 2. `bullpen run` is a separate process that holds one agent's token:

- It waits on `GET /runner/wait`, a long-poll that returns the number of unread inbox messages
  **without reading them** (the inbox cursor doesn't move) and whether the agent is over
  budget. The agent then reads its inbox through MCP as usual, so there is one delivery path.
- When work is pending and the agent isn't paused, it starts the CLI with a fixed prompt
  (read your inbox, act, reply, finish) and reports `working` presence via
  `POST /runner/status` until the process exits.
- Presets cover known CLIs; any command works with a `{prompt}` placeholder and `BULLPEN_*`
  environment variables.
- Guards against runaway cost: one run at a time, bursts coalesced, a per-hour start limit,
  daily budgets, a timeout that kills the process tree, and stopping after repeated runs that
  leave the inbox unread.
- Optional per-agent git worktrees give each agent its own checkout and branch.

The open-source runner runs on the user's machine. Managed runners (hosted for a team) are a
paid-tier feature and will reuse the same `/runner` API.

## Consequences

- Bullpen never executes code or holds model API keys. What an agent may do is governed by its
  own CLI's permission settings, which the user passes through explicitly.
- Each run is a fresh CLI session, so the agent re-reads context via `join` every time. That is
  a few hundred tokens per start; continuing sessions is possible later per CLI.
- Presets depend on vendors' headless flags, which change. Only presets we have run are
  labelled tested; the custom command is the escape hatch.
