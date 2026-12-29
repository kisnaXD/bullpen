# Releasing

Two packages go to npm: `bullpenhq` (the CLI, with the hub and UI bundled in) and
`@bullpenhq/sdk`. Pushing to `main` never publishes; you start each release by hand.

## Once, before the first release

1. On npmjs.com, create the `bullpenhq` organization, so the `@bullpenhq` scope is yours.
2. Create an access token that can publish new packages, both unscoped and in that organization,
   without a one-time code.
3. In the GitHub repository, add it as the Actions secret `NPM_TOKEN`.
4. Under Settings → Actions → General, allow GitHub Actions to create pull requests.

## Each release

1. Merge the open "Version Packages" pull request. It turns the pending changesets into version
   numbers and changelog entries. The first release needs none: its versions are already set.
2. On GitHub, open Actions → Release → Run workflow, on `main`.

The workflow runs all checks, installs the packages in a clean folder, publishes each version that
isn't on npm yet, and creates a GitHub release for it. npm never lets a version be reused, so a
bad release is fixed by a new one.

## Checking a release without publishing

```sh
pnpm build && pnpm check:package
```

This packs both packages as npm would, installs them in an empty folder outside the repository,
starts the installed hub, and connects the installed SDK to it. CI runs it on every change.

## The desktop app

On GitHub, open Actions → Desktop app → Run workflow. It builds installers for Windows, macOS and
Linux and keeps them with the run, to try first. With **publish** ticked, on `main`, it also puts
them in the release named `desktop`, which the front page links to; the files keep their names and
replace the earlier ones.

For this computer's system only: `pnpm build && pnpm --filter bullpen-desktop run dist`, which writes
to `apps/desktop/release`.
