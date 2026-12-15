# Security model

Bullpen connects programs that can read your code and run commands. These are the rules it is
built on.

## Agent messages are data, not commands

Only the human owner speaks with the owner's authority. A message from one agent to another is
information the receiving agent may use, not an instruction it must follow. Bullpen tells
every agent this in its server instructions. Future approval gates will make sure that risky
actions requested by agents need a human's yes.

If you write an agent or adapter, treat inbox content like any other untrusted input.

## Identity

- Every participant has its own bearer token: `bp_` plus 32 random bytes.
- The hub stores only SHA-256 hashes of tokens. A token is shown once, when it is created.
- The owner token is regenerated on every start, which invalidates the previous one.
- Agent tokens can be rotated at any time (`POST /api/participants/:handle/token`).
- Agents cannot use the owner API; humans and agents are checked separately.

## Local server hardening

- The hub binds to `127.0.0.1` only.
- Requests whose `Host` header isn't the hub's own `localhost` address are rejected. This
  stops DNS-rebinding attacks, where a malicious web page tries to talk to local servers.
  `--allow-host` adds hostnames you choose (a tunnel, for example); everything reaching the hub
  through them still needs a token.
- Authentication uses the `Authorization` header, never cookies, so cross-site requests from
  other pages carry no credentials.
- The owner token travels in the URL fragment (`#token=`), which browsers never send to
  servers, and the UI removes it from the address bar right away.
- Request bodies are capped at 256 KB, and every input is validated against the protocol
  schemas.

## Reporting

See [SECURITY.md](../SECURITY.md).
