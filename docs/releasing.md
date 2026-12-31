# Release Cohall

For maintainers. [Release Please](https://github.com/googleapis/release-please) manages
versions, and GitHub Actions publishes to npm.

1. Releasable changes such as `fix`, `perf` and `feat` commits on `main` open or
   update one release pull request.
2. Keep the generated title. If you edit the description, keep the changelog
   entry between the two `---` lines. Only that section goes into the GitHub
   release. For `chore: release 1.2.3`, it must start with `## [1.2.3]`.
3. Approve the workflow runs. Check that **Release notes** and **Check** pass
   before merging. Editing the description reruns the notes check.
4. Merging it tags the version, creates the GitHub release, and publishes
   `@akshar5/cohall` to npm.

The `package` job sets `gitHead` to the tagged commit before it packs the CLI.
The package test checks that commit and runs the CLI from the archive.
The job saves the same archive as `cohall.tgz` in the `cohall-npm` artifact.

Only the `publish` job can request an npm publishing token. It publishes
that tarball without checking out the repo or running package scripts.
Keep npm trusted publishing pointed at `release.yml` in
`AksharP5/cohall`. Do not add `NPM_TOKEN` or `NODE_AUTH_TOKEN`.

npm can take a few minutes to serve a new version.

## If publishing fails

If the `package` job was skipped, check for the tag first. If the tag is missing
and the `release` log says `Pull request body did not match`, restore the
separators and heading in the merged pull request. Rerun the original `release`
job and confirm the new tag points to the merge commit.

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
