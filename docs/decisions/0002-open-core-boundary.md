# 0002. Open core boundary

- Status: accepted
- Date: 2026-12-15

## Context

Bullpen is free and open source, and we intend to fund it with a paid cloud tier. Open-core
projects often lose trust by crippling the free version or by shipping paid code that is
switched off in the open repository.

## Decision

- **Free (this repository, AGPL-3.0):** every feature a single person needs, with no limits.
- **Paid (separate private repository):** only what involves multiple people or our
  infrastructure: multi-user rooms, roles, SSO, audit log, managed runners, and persistent rooms
  shared across machines and teammates.
- Paid features integrate through interfaces exposed by the hub (authentication, tenancy,
  audit sink, runner pool). This repository contains the interfaces, never the paid
  implementations or feature flags that hide them.
- The adapter SDK is MIT-licensed so third parties can build adapters under any license.

## Consequences

- Forks and self-hosters get the full single-user product.
- AGPL-3.0 requires anyone offering a modified hub as a network service to publish their
  changes, which discourages closed competing hosted forks.
- Interfaces must be designed with multi-tenancy in mind even though the open hub serves one
  room. For example, every query is already scoped by `room_id`.
