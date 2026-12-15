# 0001. Embedded Postgres (PGlite) for local storage

- Status: accepted
- Date: 2026-12-15

## Context

The free tier runs entirely on the user's machine and must install with `npx`, with no
database server to set up. The paid cloud tier needs a real multi-user database. We want one
schema, one SQL dialect and one set of migrations for both, so features never differ by
storage engine. SQLite was ruled out as a product decision.

## Decision

Use PGlite (Postgres compiled to WebAssembly) in-process for local installs and Postgres for
the cloud, with Drizzle ORM as the single schema and migration source. The hub depends only on
Drizzle's generic `PgDatabase` type, never on a specific driver.

## Consequences

- Local installs need no native modules or database server; data is a directory.
- Postgres semantics (arrays, `RETURNING`, transactions) are available everywhere.
- PGlite's first start takes a few seconds while the WebAssembly module initializes; tests
  that open a database use a 30-second timeout.
- PGlite is single-connection. That is fine for one local user; the cloud uses connection
  pooling against a real server.
