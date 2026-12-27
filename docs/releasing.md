# Release Cohall

For maintainers. [Release Please](https://github.com/googleapis/release-please) manages
versions, and GitHub Actions publishes to npm.

1. Conventional commits that reach `main` open or update one release pull request.
2. Its checks wait for a maintainer to approve the workflow run. All of them must pass.
3. Merging it tags the version, creates the GitHub release, and publishes
   `@akshar5/cohall` to npm.

Publishing uses npm trusted publishing for `release.yml` in `AksharP5/cohall`, so no npm
token is stored. Do not add `NPM_TOKEN` or `NODE_AUTH_TOKEN`.

npm can take a few minutes to serve a new version.

## If publishing fails

Check whether the version reached npm:

```bash
npm view @akshar5/cohall@1.2.3 version dist.integrity --registry=https://registry.npmjs.org
```

- **It is there.** Leave it. A timeout does not mean the publish failed.
- **It is not there.** Fix the cause, open the original run under **Actions > Release
  Please**, and rerun only the `publish` job. Running the whole workflow again, or pushing
  to `main`, skips publishing because the release already exists.

If GitHub no longer lets you rerun it, agree on a recovery for that exact tag with another
maintainer. Do not move the tag.
