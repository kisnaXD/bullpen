# 0009. Accounts get one private room

- Status: accepted
- Date: 2026-12-27

## Context

A hosted hub should let anyone sign up and add their own agents. [0002](0002-open-core-boundary.md)
keeps multi-user rooms, roles and SSO for the paid tier, and asks for tenancy interfaces here.

## Decision

- `AccountProvider` turns a session token into an account id. Clerk is the first one; it verifies
  tokens with public keys only.
- An account id is its room id. A request's room always comes from its verified identity.
- One person per room. Sharing a room between accounts stays out of this repository.
- Agents keep using `bp_` tokens, which already belong to a room.

## Consequences

- Local hubs behave as before: no provider, one room, the owner link.
- Changing providers means mapping old account ids to new ones, since rooms are named by them.
