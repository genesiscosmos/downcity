# Publishing Downcity packages to npm

Downcity publishes packages from `genesiscosmos/downcity` through `.github/workflows/publish-packages.yml` using npm Trusted Publishing and GitHub Actions OIDC. Maintainers manually trigger the workflow on `main`. The workflow discovers publishable package manifests dynamically (currently 16 packages), builds and audits the complete graph, and publishes the selected committed versions in dependency order, with CLI last when selected.

## One-time GitHub and npm setup

Create a GitHub Environment named `npm` in `genesiscosmos/downcity`. Configure its deployment branch rules for `main` and any required reviewer approvals. Only the `publish` job uses this environment. The `prepare` job has no environment or `id-token` permission, so preparation does not require release environment approval. The workflow also enforces `main`; select `main` when manually running it.

For every existing npm package, open its npm settings and add this Trusted Publisher:

| Field | Value |
| --- | --- |
| Provider | GitHub Actions |
| Organization or user | `genesiscosmos` |
| Repository | `downcity` |
| Workflow filename | `publish-packages.yml` |
| Environment | `npm` |
| Allowed action | Explicitly allow direct `npm publish` |

The workflow filename has no directory prefix. The environment must match exactly. Allowing staging alone does not authorize the workflow's direct publication. Complete a successful first publication within two days of creating the Trusted Publisher configuration; otherwise, recreate the configuration before publishing.

Only the `publish` job receives `id-token: write`. The workflow pins the OIDC-capable npm CLI 12.2.3 and uses a GitHub-hosted Ubuntu runner. No `NPM_TOKEN`, npm token secret, or `.env` file is required for workflow publishing. Confirm that the environment and all package-level configurations have been saved before the first run.

## Create packages that do not exist yet

`@downcity/icons` and `@downcity/downtown` require initial npm package creation before their package-level Trusted Publisher can be configured. Before any upload, the publisher checks that every package has a Registry record. A missing package fails this preflight and requires the bootstrap below. OIDC publishing requires the package to exist first.

This bootstrap requires explicit user authorization and an authorized npm account. Perform it separately for each missing package:

1. Create a separate temporary directory outside the workspace. Add a minimal `package.json` containing only the package's exact `name` and `"version": "0.0.0"`. Do not change the workspace manifests or copy the real release artifacts into this directory.
2. From that temporary directory, use an npm login or token authorized for staging and run `npm stage publish --access public`. npm automatically creates a public `0.0.0-stage` placeholder record as part of first-package staging.
3. Have the user complete the required 2FA approval for the staged `0.0.0` bootstrap version. Verify that the package exists in the Registry.
4. Save its Trusted Publisher using the table above and complete its first successful trusted publication within two days.

For Icons, the temporary manifest is:

```json
{
  "name": "@downcity/icons",
  "version": "0.0.0"
}
```

For Downtown, use a different temporary directory with `"name": "@downcity/downtown"` and the same bootstrap version `0.0.0`. The prepared real versions, Icons `0.1.0` and Downtown `1.6.16`, remain for CI to publish from its audited artifacts. Do not stage or approve those real release versions during bootstrap. Staging credentials are only for this first-package setup; the release workflow uses OIDC.

## Prepare versions and artifacts locally

Use Node.js 24.22.3 or later and pnpm 10.34.9. Run these commands at the public repository root (`public/` in a combined checkout). Review `CHANGELOG.md` and each package's version before releasing.

Use `patch:build` with the relevant package targets to prepare patch versions and builds. For example, to patch-bump and build the CLI selection without a global CLI installation:

```bash
pnpm patch:build -- --cli --no-global-install
```

Add `--no-bump` when the versions are already prepared. Each package retains its own version; CI never bumps versions, commits, or pushes. Review all manifest changes and keep internal dependency versions consistent.

After changing versions or dependencies, synchronize and check the standalone public lockfile:

```bash
pnpm release:lockfile
pnpm release:check
```

`release:lockfile` resolves dependencies in a temporary standalone workspace and writes back only `pnpm-lock.yaml`. Review the resulting lockfile with the package manifests. `release:check` validates the lockfile against current manifests in an isolated temporary workspace, offline and without install scripts, then runs `release:test`. It does not install dependencies or typecheck applications. Build and typecheck the relevant packages separately.

After building, prepare audited artifacts locally without publishing:

```bash
pnpm packages:prepare -- --output-dir ./release-artifacts
```

For a scoped release, pass the comma-separated exact npm names as data through `NPM_RELEASE_PACKAGES`:

```bash
NPM_RELEASE_PACKAGES='@downcity/downtown,@downcity/services' pnpm packages:prepare -- --output-dir ./release-artifacts
```

An empty selection means all packages. Unknown names, duplicate names, and empty list entries are rejected. Preparation always builds, typechecks and audits every package; `release.json` records `publish_packages` in dependency order alongside the complete audited bundle.

Inspect the tarballs, release manifest, and SHA-512 checksums. Audit covers package identity and version, rewritten workspace dependencies, internal dependency versions, entry files, excluded private files, repository metadata, and integrity. All publishable packages must pass audit before publication. Local preparation checks the release artifacts; actual OIDC authorization is verified by a GitHub workflow publication.

## Run the release workflow

Once the reviewed versions, lockfile, and release implementation are committed to `main`, open GitHub Actions in `genesiscosmos/downcity`, select the workflow defined by `publish-packages.yml`, and run it on `main`. Merging alone does not publish packages. Workflow concurrency prevents overlapping runs of this release workflow. Set the optional `packages` input to comma-separated exact npm names, such as `@downcity/downtown,@downcity/services`, to publish only those packages. Leave it empty to publish all packages. The input passes through an environment variable and must match the scope recorded during preparation.

The two jobs use the same release artifacts:

1. `prepare` installs dependencies using the frozen lockfile, runs `release:check`, builds the complete discovered package graph, typechecks each package, and audits every tarball. It uploads the audited tarballs, release manifest, and SHA-512 checksums as workflow artifacts.
2. `publish` uses environment `npm`, waits for `prepare` and any environment approval, downloads the artifacts, verifies their integrity, and runs Registry conflict preflight for every selected package before any upload. Unselected internal runtime dependencies must already exist at the exact committed version; their Registry artifacts remain in use and are not compared against local rebuilds. Include an unpublished dependency explicitly in the selection. It then publishes only the selected audited tarballs in dependency order, with CLI last when selected. Only this job receives `id-token: write`.

The publishing entry point is restricted to the GitHub OIDC environment:

```bash
pnpm packages:publish -- --artifacts-dir <path>
```

For each audited tarball, it performs publication with these npm options:

```bash
npm publish <tarball> --access public --provenance --ignore-scripts
```

`--provenance` records build provenance. `--ignore-scripts` prevents publication lifecycle scripts from changing the audited artifact. Inspect the workflow's per-package versions and Registry verification results after the run.

## Recover from a failed or interrupted run

Read the job failure and current Registry state before rerunning. A failed workflow may already have published some packages. Registry propagation delays and network errors do not establish that a publication failed; distinguish them from a confirmed 404.

An existing version can only be skipped when its published content and dependency metadata match the audited artifact, its provenance record exists, and its `latest` tag equals the intended version. A same-version content conflict or tag mismatch fails before any upload. If Registry propagation is incomplete, wait and inspect the current version and tags before retrying. npm versions cannot be overwritten, and the workflow does not choose a replacement version automatically. Resolve the conflict, prepare and review any required version changes locally, synchronize the lockfile, and use the resulting committed versions for the next run.

For authorization failures, check the package's Trusted Publisher fields, direct `npm publish` permission, the `npm` environment, the selected `main` ref, and the first-publication deadline. Complete missing package creation or user approval before retrying.

## References

- [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)
- [npm staged publishing](https://docs.npmjs.com/staged-publishing)
- [First-package staged publishing support](https://github.blog/changelog/2026-10-02-npm-staged-publishing-now-supports-creating-new-packages)
