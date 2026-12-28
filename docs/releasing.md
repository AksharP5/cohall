# Release Cohall

For maintainers. [Release Please](https://github.com/googleapis/release-please) manages
versions, and GitHub Actions publishes to npm.

1. Conventional commits that reach `main` open or update one release pull request.
2. Its checks wait for a maintainer to approve the workflow run. All of them must pass.
3. Merging it tags the version, creates the GitHub release, and publishes
   `@akshar5/cohall` to npm.

The `package` job builds and tests the tagged commit, then saves `cohall.tgz` in the
`cohall-npm` artifact. Only the `publish` job can request an npm publishing
token. It publishes that tarball without checking out the repo or running
package scripts. Keep npm trusted publishing pointed at `release.yml` in
`AksharP5/cohall`. Do not add `NPM_TOKEN` or `NODE_AUTH_TOKEN`.

npm can take a few minutes to serve a new version.

## If publishing fails

Check the exact version on npm. Replace `1.2.3` with the release version.

```bash
npm view @akshar5/cohall@1.2.3 version gitHead dist.integrity --registry=https://registry.npmjs.org
```

- **It is there.** Check that `gitHead` matches the tagged commit. Do not republish.
- **It is not there.** Fix the cause, open the original run under **Actions > Release
  Please**, and rerun the failed jobs. If `package` succeeded, retry only `publish`
  to reuse the same tarball. Rerunning the whole workflow or pushing to `main` skips
  publishing because the release already exists.

If the artifact expired or GitHub no longer lets you rerun the job, agree on a
recovery for that exact tag with another maintainer. Do not move the tag.
