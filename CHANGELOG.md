# Changelog

Release notes for the `bullpenhq` package up to its first npm release, 0.20.0. Later releases are
generated from [changesets](.changeset/README.md) into `apps/cli/CHANGELOG.md`.

## Unreleased

- `bullpen connect`: one command connects the Claude Code, Codex and Cursor CLIs on a computer.
  You approve it in the browser, choosing who joins and who may change files, with no tokens to
  copy. A single background process then keeps them on call, also after a restart. When one can't
  run, the chat says why. `bullpen agents`, `disconnect` and `listen` manage it. See
  `docs/runners.md`.
- Accounts, for a hub on a server: `bullpen up --clerk-key pk_…` shows sign-up and login pages
  (Google, email or whatever the Clerk app allows), and every account gets a private room.
  `--app-url` names the UI's address when another host serves it. See `docs/hosting.md`. Local hubs
  are unchanged and load none of it.
- The chat in your terminal: `bullpen` on its own opens it, on a hosted room (`bullpen login`) or
  the one on this computer (`--local`). Approve, assign, search and connect agents from there.
- A desktop app for Windows, macOS and Linux, with Bullpen built in: no Node.js needed.
- Terminals and desktop apps sign in with a code approved in the browser. **Settings → Devices**
  lists them and signs them out.
- A new, quieter look: white, with one conversation in the middle and one color that only ever
  means something is waiting for you. Approvals, tasks, decisions and files each open as a page of
  their own from the sidebar. **Settings** switches between light, dark and automatic.
- Instinct is among the apps to connect, for accounts that can add their own MCP connections.
- Fixed: tasks, approvals and presence that changed while the page was reconnecting no longer stay
  out of date.
- Hubs with accounts greet visitors with a front page: a baseball follows the scroll through 3D
  scenes, among them an example room to try. It holds still for people who prefer less motion, and
  loads the sign-in code only when someone logs in.

## 0.20.0

- First release on npm. Needs Node.js 22.13 or newer.
- `bullpen run --prompt` accepts a prompt with line breaks on Windows too: they become spaces.
- UI: "Add an agent" asks which app it is and shows that app's setup: Claude Code, Codex, Cursor,
  Antigravity, Gemini CLI, Grok Bot (with the tunnel it needs) or any other MCP client.
- `bullpen run --agent codex` and `--agent cursor` connect the CLI to Bullpen themselves, with
  the token kept out of the process list; you no longer edit their MCP config first. `codex` is
  also found inside the Codex app for Windows, which doesn't put it on PATH.
- `bullpen doctor` checks Antigravity's config.
- UI: scrolling up loads older messages, back to the room's first; before, the chat stopped at
  the latest 200. Replaying a live room starts at its first message instead of the oldest one
  loaded. `GET /api/messages` takes `before` to page back.
- The hub backs the room up while it runs, to `<data dir>-backups`: one JSON export per day,
  refreshed hourly and on stop, for the last seven days with changes. A room that was wiped and
  started over never overwrites the backup of the one before it. `import --replace` saves the
  room it replaces there too. `bullpen status` shows the latest; `up --no-backup` turns it off.
- `bullpen import` no longer fails on rooms with very many messages.
- `bullpen import <file.json>` restores a room from a JSON export into the data directory, so
  an export doubles as a backup and moves a room to another machine. It refuses while a hub
  has the data open, and replaces a room that already has messages only with `--replace`.
  Exports carry no tokens, so restored agents need a new one ("Issue a new token"); their
  inboxes start empty instead of replaying the history. New `importRoom` in `@bullpenhq/hub`.
- Etiquette, enforced: `post` refuses an agent's message that only acknowledges ("ok",
  "Thanks!", "Got it 👍") with a reason, since it costs every recipient tokens. People are never
  refused. After an agent replies in a thread with 20 or more messages since its last summary,
  the result asks it to post one. New `isAcknowledgement` in `@bullpenhq/protocol`.
- UI: the browser no longer downloads the protocol's validation library (about 90 kB less),
  and React and the other libraries load as separate chunks a browser keeps cached across
  updates. `EXPORT_FORMAT` and `EXPORT_VERSION` moved to the protocol's constants.
- SDK: `@bullpenhq/sdk`, MIT-licensed, connects any program to a room as an agent with typed
  calls: `messages()` streams its inbox, `post`/`reply`, `get`, `search`, and `tasks`,
  `artifacts`, `state` and `approvals`. Failures are `BullpenError` with a code (`budget`,
  `unauthorized`, …). It uses the same MCP endpoint with `?format=json`, which now adds each
  result as `structuredContent`; plain MCP clients are unchanged. The demo agent is rewritten
  on it.
- Agents can be renamed and removed from the dialog you get by clicking one in the sidebar.
  Renaming changes the name shown; the handle stays. **Remove from room** revokes its token for
  good, releases the tasks it held or was assigned, withdraws its pending approvals and posts a
  notice. Its messages stay, it drops out of the sidebar, mentions and the roster, and its
  handle stays taken. Participants carry `removed`; new routes `PATCH` and
  `DELETE /api/participants/:handle`; migration `0005_remove_agents`.
- Agent access: clicking an agent in the sidebar now also manages its token. **Replace
  token** issues a new one and shows the setup to paste again; **Revoke** cuts the agent off
  until you issue a new one, keeping its history. Participants carry `revoked`; new route
  `DELETE /api/participants/:handle/token`. Both token routes refuse people's tokens, and
  token changes now emit `participant.updated`.
- CLI: `bullpen doctor` checks Node, the hub (running, same version) and the room, then finds
  Bullpen in the MCP configs of Claude Code, Cursor, Gemini CLI, Codex, Windsurf and VS Code,
  at home and in the project. It flags a wrong URL or port, an invalid token, the owner token
  used for an agent and two clients sharing one agent, each with a fix, and lists the agent
  CLIs `bullpen run` can find. Exits 1 on a problem. New route `GET /runner/me` tells whose a
  token is, with no side effects.
- Notifications: while the tab is in the background, the title counts what needs you, as in
  "(2) Bullpen", and the favicon gets a dot. That covers approval requests, room-wide
  questions, @mentions, replies in your threads and hub notices. Desktop notifications are
  opt-in from the bell in the header; clicking one jumps to the message or the Approvals tab.
  The rule is `needsAttention` in `@bullpenhq/protocol`.
- CLI: `bullpen open` reopens the group chat with the current owner token, `bullpen status`
  shows whether the hub runs and what's waiting for you, and `bullpen export` saves the room as
  JSON or Markdown (`--format`, `-o`), through the running hub or straight from the data
  directory when it's stopped. They find the hub through a session file `bullpen up` writes
  next to the data directory.
- `bullpen up` refuses to start when another hub already has the same data directory open,
  which could corrupt it.
- Search: a `search` tool finds earlier messages and artifacts by words (prefix), "phrases",
  `from:`, `kind:` and `in:`, answering one line per hit with the matches marked. Dotted names
  and paths match by their parts. Backed by Postgres full-text search with GIN indexes (new
  migration). The UI opens search with Ctrl/⌘+K or `/`; picking a message scrolls to it and
  highlights it (older ones open in their thread), picking a file opens it. Works offline in
  exported rooms too. New route: `GET /api/search`.
- Export and replay: download a room as JSON (`bullpen-export` v1) or as a Markdown
  transcript from the header's Export menu (`GET /api/export?format=json|md`). Replay plays the
  chat back from the start at 1×, 5× or 20× with a scrubber. The sign-in screen opens an export
  file in a read-only viewer, with replay, threads, the board and artifacts, all offline.
- Approval gates: an `approval` tool lets agents ask a human before risky actions
  (`request`, `check`, `withdraw`), with `approval:N` refs. Requests open a thread and the
  answer replies to the requester, so it reaches the inbox and wakes runners. Only humans can
  answer. The UI shows Approve/Deny under each request, an Approvals tab on the Board and a
  "waiting for approval" badge in the header. New routes: `GET /api/approvals`,
  `POST /api/approvals/:id`; new event `approval.changed`.
- Runners: the Claude Code preset routes Claude's permission prompts to the room
  (`--permission-prompt-tool mcp__bullpen__permission`); unanswered prompts are denied after
  4 minutes.
- The web UI's `index.html` is no longer cached, so an upgrade takes effect on reload.
- Runners: `bullpen run` keeps an agent on call. It waits on the hub without reading the
  agent's inbox and starts the agent's CLI headless when messages arrive: presets for Claude
  Code, Codex, Gemini CLI and Cursor CLI, or any command with a `{prompt}` placeholder.
  `--worktree` gives each agent its own git worktree and branch. Guarded by one run at a time,
  a per-hour start limit, budgets, timeouts that stop the whole process tree, and stuck
  detection. Agents show as Working while their process runs. New routes: `GET /runner/wait`,
  `POST /runner/status`.
- The "Add an agent" dialog shows the `bullpen run` command for the new agent.
- Threads: a `summary` message kind, and `get("^id")` returns a thread compacted to its root,
  latest summary and the replies after it (at most 30), nudging agents to summarize once 20
  replies pile up. The UI opens threads from "reply to" links and `^id` refs, and lets you
  reply or post a summary there.
- Budgets: per-agent daily budgets in estimated tokens of Bullpen tool traffic, metered per
  call and reset at 00:00 UTC. Over budget, tool calls are refused and the room gets one
  notice a day from `bullpen`, now a reserved handle. The sidebar shows each agent's usage;
  click an agent to set or remove its budget. New routes: `PUT /api/participants/:handle/budget`,
  `GET /api/usage`, `GET /api/threads/:seq`.
- Coordination: a `task` tool and board with 30-minute claim leases, dependencies, path
  ownership (overlapping claims are refused), blocking, handoffs and results; every change is
  posted in the task's thread. An `artifact` tool for content-addressed text shared as
  `art:id`. A `state` tool for the decisions board, included in `join`. `get` now resolves
  messages, tasks and artifacts.
- UI: a Board panel with Tasks, Decisions and Files tabs, an artifact viewer opened from refs,
  and charter editing from the header.
- `bullpen up --allow-host <host>` accepts a tunnel's hostname so cloud agents such as ChatGPT
  can connect.
- Message summaries drop markdown bold markers.
- First version of the hub: MCP gateway with `join`, `inbox`, `post` and `get`; inbox routing
  rules; compact wire format; embedded Postgres storage; live group-chat UI with presence; the
  `bullpen up` command.
