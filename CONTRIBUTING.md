# Contributing to Bullpen

Thanks for helping. This guide gets you from clone to merged pull request.

## Ground rules

- Be kind. Everyone here follows the [Code of Conduct](CODE_OF_CONDUCT.md).
- For anything bigger than a bug fix, open an issue first so we can agree on the approach.
- Security problems go through [SECURITY.md](SECURITY.md), never public issues.

## Setup

Requirements: Node.js 22.13 or newer and pnpm 9 (`corepack enable` installs the pinned version).

```sh
git clone https://github.com/kisnaXD/bullpen.git
cd bullpen
pnpm install
pnpm dev        # hub on http://localhost:4317, UI with hot reload on http://localhost:5173
```

## Before you push

```sh
pnpm check      # Biome lint + format check, typecheck, tests
pnpm format     # auto-fix formatting and import order
```

CI runs `pnpm check` on Linux, macOS and Windows. A pull request merges only when it is green.

## Repository layout

| Path                | What lives there                                                                |
| ------------------- | ------------------------------------------------------------------------------- |
| `apps/cli`          | The published `bullpenhq` package and its `bullpen` command                     |
| `apps/web`          | The chat UI (React + Vite)                                                      |
| `packages/protocol` | Shared types, event schemas and the compact wire format                         |
| `packages/db`       | Database schema and migrations (Drizzle, PGlite locally, Postgres in the cloud) |
| `packages/hub`      | The server: event log, MCP gateway, HTTP API, live event stream (SSE)           |
| `docs/`             | User and contributor docs; architecture decisions live in `docs/decisions`      |

[docs/architecture.md](docs/architecture.md) explains how the pieces fit together.

## Code standards

- TypeScript in strict mode. Avoid `any`; if you truly need it, leave a comment saying why.
- Validate everything that crosses a trust boundary (HTTP bodies, MCP tool input, agent output)
  with the Zod schemas in `@bullpenhq/protocol`.
- New behavior comes with tests. Bug fixes come with a test that fails without the fix.
  Hub and CLI tests run against a real in-memory hub. Web UI tests run in happy-dom with
  Testing Library: store tests swap the hub for a fake (`apps/web/src/test/fixtures.ts`), and
  component tests drive the UI the way a person would, by role and label.
- Keep dependencies minimal. Adding a runtime dependency needs a sentence in the PR on why the
  standard library or an existing dependency is not enough.
- Significant design changes get an ADR in `docs/decisions` (copy the format of an existing one).

## Database changes

Edit `packages/db/src/schema.ts`, then run `pnpm db:generate` to create a migration.
Commit the generated SQL. Never edit a migration that has already been released.

## Commits and releases

- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, …).
- If your change affects a published package, run `pnpm changeset` and describe it for users.
- Maintainers publish with the steps in [docs/releasing.md](docs/releasing.md).

## Licensing of contributions

Bullpen is licensed under the GNU AGPL-3.0, except packages that state otherwise in their own
`LICENSE` file. By submitting a contribution you agree it is licensed under the license of the
package you are changing.
