# Contributing to Cohall

Issues and focused pull requests are welcome.

For security concerns, [report the vulnerability privately](docs/security.md#report-a-vulnerability).

## Before opening an issue

- Search existing issues and confirm the problem still occurs on the latest
  Cohall release.
- Include the operating system, Node.js version, Cohall version, relevant
  command, expected behavior, and redacted output.
- Remove relay URLs, device names, workspace paths, tokens, provider session
  IDs, and other private information.

## Development

Requirements:

- Node.js 24 or newer
- [Bun](https://bun.sh/) 1.4.4

Install dependencies and run the full local validation suite:

```bash
bun install --frozen-lockfile
bun run check
```

`bun run check` checks types, lint and formatting, runs the tests and validates the
npm package. After renaming a guide or heading, run `bun run package:check` on a
built checkout to catch broken links in the shipped guides and agent skill.

Format changed files with `bunx oxfmt <files>` and verify the patch with `git
diff --check`. Do not hand-edit generated files in `bin/`.

## Pull requests

- Keep each pull request focused on one problem.
- Add high-signal tests for behavior changes and meaningful edge cases.
- Update relevant documentation when behavior or commands change.
- Do not include credentials, personal paths, service logs, or unrelated files.
- Use a Conventional Commit title such as `fix(device): reconnect after sleep`
  or `feat(cli): add task filtering`.
- Explain the user problem first, then the solution and local validation.

Maintainers handle version bumps, changelog entries, tags, and npm publishing
through the Release Please pull request. Contributors should not edit them for a
normal change.
