# Release operations

Cohall publishes publicly to npm as `@akshar5/cohall`. Releases use Release
Please and npm trusted publishing; no long-lived npm token is stored in GitHub.

Before merging a release:

```bash
bun install --frozen-lockfile
bun run check
npm pack --dry-run
```

The Check workflow runs when manually dispatched or when a non-draft pull
request is opened, reopened, updated, or marked ready for review. New commits
cancel an earlier run for the same pull request and start a fresh check.
Static checks, two halves of the test suite, and two Windows groups run as
separate jobs. All five must pass. The Windows commands job runs the CLI and
platform tests in parallel on one runner. Both suites finish even if one fails,
and a failure in either fails the job. Checks on the release pull request wait
until a maintainer approves the workflow run.

After releasable conventional commits reach `main`, Release Please opens or
updates one release pull request. Merging it creates the version tag and GitHub
release; the same workflow then publishes that exact version to npm through
GitHub Actions OIDC.

The initial `0.2.0` release was published manually and tagged as the automation
baseline. npm trusted publishing is configured for:

- npm package: `@akshar5/cohall`
- repository: `AksharP5/cohall`
- workflow: `release.yml`
- environment: none

Publishing uses GitHub Actions OIDC. Do not add `NPM_TOKEN` or `NODE_AUTH_TOKEN`
to the workflow.

## Recover a failed npm publish

If the GitHub release exists and the `publish` job failed, check the exact
version on npm before retrying. For example, for tag `v1.2.3`, run
`npm view @akshar5/cohall@1.2.3 version dist.integrity --registry=https://registry.npmjs.org`.
If the version exists, verify the published package and leave it in place. A
network timeout or temporary tarball error alone does not mean publication failed.

If the version is absent, check the failure logs and confirm the original run
used the intended release commit. After resolving the failure, open that run
under **Actions → Release Please** and [rerun the failed job](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs)
with approval to publish. Select only `publish` so it keeps the successful
`release` job's output. Check npm again after the job succeeds.

A new push or a rerun of the entire workflow can skip publishing because the
release already exists. If the original run is no longer eligible for a rerun,
stop and arrange a reviewed recovery for that exact tag. Leave the tag and
registry credentials unchanged.
