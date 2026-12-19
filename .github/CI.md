# CI trust boundaries

The workflows were generated locally with the official `aio app add ci`, then
hardened. Adobe CLI setup stays at `adobe/aio-cli-setup-action@1.3.0`; its
`adobe/aio-apps-action@4.1.0` OAuth STS/build/deploy contracts are retained.
**Test compatibility exception:** upstream action `4.1.0`'s `src/index.js`
`case 'test'` globally installs Jest and directly runs
`jest --passWithNoTests ./test`; it does not call `aio app test`. The test steps
therefore explicitly run `aio app test`, the supported CLI hook path, rather
than invoke the incompatible action test handler or install a second runner.
Node 24 runs the project's TypeScript/Vitest toolchain. There is no deploy from PRs.

## Validation and credentials

All PRs (including forks), main pushes, and releases first run locked `npm ci`,
unit/helper tests, type checking, ignored SDK artifact verification, current/history
secret scanning, and credential-free Adobe build/test. This reusable workflow has
only `contents: read`, no environment, no inherited secrets, and checkout does not
persist its token. Only a tiny checks/commit/run JSON record is uploaded; never
configuration, build bundles, environment exports, logs, or generated files.

Forks cannot enter the Stage OAuth job. Same-repository PRs must additionally pass
validation and a read-only protection preflight using the **base commit's** script.
Stage OAuth is then inside the `Stage` environment after reviewer approval.
Reviewers must trust all executable PR changes, including npm lifecycle scripts.
There is deliberately no `pull_request_target`.

Main must pass validation, then the Stage protection preflight, then Stage's required
reviewer gate before OAuth/build/test/deploy. PR Stage work and Stage deployment
share the `customer-welcome-Stage` concurrency group without cancellation.
Production uses a different environment and concurrency group. Its deploy job has
an unconditional false guard: **it never executes**, even if evidence passes.

## Fail-closed reviewer check

`scripts/ci-gates.mjs` uses only HTTPS GET requests with the job's read-only
`github.token` (`contents: read`, `actions: read`). It requires an existing environment
with nonempty required reviewers, prevention of self-review, and administrator
bypass disabled. Missing fields/rules, inaccessible APIs, unsupported billing
plans, 401/403/404/422 responses, and network failures block progress. No script
creates environments, changes protections, copies secrets, or bypasses approvals.
The protected job rechecks before receiving OAuth credentials and Stage rechecks
again before deployment to narrow protection-removal races.

This private repository currently cannot enforce required reviewers (the actual
reviewer-rule PUT was rejected with billing-related 422). No environments or
secrets remain. **Stage must remain blocked**; credential-free validation remains
usable. Do not add a fallback or treat an API failure as approval. A repository
administrator can always modify workflow code; branch protection/review of these
files is an external prerequisite, not something workflow code can enforce.

Production evidence requires `CI-Evidence-Run: <numeric-run-id>` on its own line in
the release body. The API must identify a successful main-push
`deploy_stage.yml` run for exactly the release commit, a successful `Deploy to Stage`
job, and a nonexpired `validation-evidence` artifact. Evidence is not downloaded or
executed. Even successful evidence does not remove Production's hard stop.

## Source-generated output and secret scanning

`ci-generated-artifacts.mjs` hashes ignored SDK output paths/content, requires the
SDK configuration/manifest/action/schema files, removes only the two SDK-owned
`.generated` trees, reruns the installed SDK postinstall generator, and compares
hashes. Stale/missing/changed output and symlinks fail. This intentionally does not
use `git diff`, which cannot validate ignored output. Run it only on a clean CI
checkout, not while another process edits source/configuration.

`ci-secret-scan.mjs` checks tracked plus nonignored untracked current files and
every unique eligible blob in the full fetched Git history. It recognizes bounded
private-key, GitHub token, AWS access-key, Runtime-auth, and named credential
assignment signatures; placeholders are allowed. It excludes dependencies,
build/dist, coverage, and SDK-generated output, never reads ignored `.env`, follows
no current symlinks, and never prints matches. Shallow checkouts or limits
(2000 commits, 20000 blobs, 2 MiB per file/blob) fail instead of silently truncating.
Pattern scanning is defense in depth, not proof of no secrets; unfamiliar credential
formats require additional signatures/review. No upload of scanned content occurs.

## Vitest integration

The installed Adobe CLI `src/commands/app/test.js` checks
`extensionConfig.hooks.test` before its default Jest handling. Actual
`aio app test` execution verified that hooks run from the **application root for
every extension scope**, not from the extension's source directory. Use this in
each extension's existing `hooks` mapping, preserving all SDK-generated
pre/post-build/deploy hooks:

```yaml
hooks:
  test: NODE_ENV=test npm test
```

This applies to both Commerce SDK extensions and the backend UI extension, all
located immediately under `src/`. Do not add `--prefix ../..`: it resolves outside
the application and fails to find the correct `package.json`. Explicitly set
`NODE_ENV=test` because AIO runs hooks with `NODE_ENV=production`, which disables
React testing's `act` support. Thus official `aio app test` invokes the existing
root Vitest suite (once per selected scope) without installing Jest or calling
live Runtime actions. Do not use `aio app test --e2e` to invoke customer services;
the hook intentionally stays local. Helper tests use `.node.mjs`, outside Vitest's
default `*.test.*` discovery, and run separately:

```sh
node --test test/ci/*.node.mjs
node scripts/ci-secret-scan.mjs
node scripts/ci-generated-artifacts.mjs
```

No dependency changes are needed. Optional package scripts are `test:ci` =
`node --test test/ci/*.node.mjs`, `ci:secrets` =
`node scripts/ci-secret-scan.mjs`, and `ci:generated` =
`node scripts/ci-generated-artifacts.mjs`; workflows call the helpers directly.

The root `application` runtime configuration is also selected by `aio app test`.
Use the same `test: NODE_ENV=test npm test` under `application.hooks` in
`app.config.yaml`. This root hook and all three
extension hooks are required to avoid the CLI's Jest fallback.
