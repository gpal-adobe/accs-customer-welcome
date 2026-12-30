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

Forks cannot enter the PR OAuth job. Same-repository PRs must first pass validation,
then run `aio app test` in the `stage-test` environment, which has no reviewer so
pull requests never wait. Code on a same-repository branch can therefore use the
`stage-test` credential without review: only trusted people may have write access.
There is deliberately no `pull_request_target`.

Main must pass validation, then the Stage protection preflight, then Stage's required
reviewer gate before OAuth/build/test/deploy. Deployments share the
`customer-welcome-Stage` concurrency group without cancellation; PR tests use their
own group, so a deployment waiting for approval does not block them.
Production uses a different environment and concurrency group. Its deploy job has
an unconditional false guard: **it never executes**, even if evidence passes.

## Fail-closed reviewer check

`scripts/ci-gates.mjs` uses only HTTPS GET requests with the job's read-only
`github.token` (`contents: read`, `actions: read`). It requires an existing environment
with nonempty required reviewers, an explicit self-review policy, and administrator
bypass disabled. **Stage only** permits owner self-approval for this solo training
project, explicitly approved by the owner. Production and the helper's default
policy still require prevention of self-review. This is a lab-only governance
deviation, not independent/two-person review. Missing fields/rules, inaccessible APIs, unsupported billing
plans, 401/403/404/422 responses, and network failures block progress. No script
creates environments, changes protections, copies secrets, or bypasses approvals.
The protected job rechecks before receiving OAuth credentials and Stage rechecks
again before deployment to narrow protection-removal races.

The owner changed this repository to **public**, removing the earlier private-plan
reviewer restriction. Configure `Stage` with required reviewer `gpal-adobe`,
allow self-review for the approved solo lab, and disable administrator bypass.
Jobs still wait for a manual environment approval before credentials are available.
Do not add a fallback or treat an API failure as approval. A repository
administrator can always modify workflow code; branch protection/review of these
files is an external prerequisite, not something workflow code can enforce.

## Environments, ownership and rotation

| Environment | Used by | Reviewer | Branches | Contents |
|---|---|---|---|---|
| `stage-test` | PR tests | None | Any same-repository branch | OAuth sign-in values with minimal scopes, placeholder app keys. No Runtime deploy key |
| `Stage` | Main-branch deployment | Required | `main` only | Full Stage contract below |
| `Production` | Disabled job | Required | `main` only | No credentials |

The Adobe lab names the first two `stage` and `stage-deploy`. GitHub environment
names ignore case, so `stage` would be this existing `Stage`: removing its reviewer
would let re-runs of earlier deployment runs skip approval. Keep `Stage` gated.

`stage-test` and `Stage` use the same OAuth client. The scope list limits the token
the tests request, not what the client secret can request, so treat both as sensitive.

| Credential | Owner | Added | Next rotation |
|---|---|---|---|
| OAuth client secret (`Stage`) | `gpal-adobe` | 2026-12-19 | 2027-03-30 |
| OAuth client secret (`stage-test`) | `gpal-adobe` | 2026-12-30 | 2027-03-30 |
| Runtime deploy key (`Stage`) | `gpal-adobe` | 2026-12-19 | 2027-03-30 |

To rotate or revoke the OAuth secret: add a new client secret in Developer Console,
update `CLIENTSECRET_STAGE` in both environments, run a PR test and an approved Stage
deployment, then delete the old secret in Developer Console. If it is exposed, delete
the old one first. Do not rotate `WELCOME_KEY_SECRET` or
`AIO_COMMERCE_CONFIG_ENCRYPTION_KEY` on this schedule; both need a data migration.

## Rollback

Re-run the previous known-good **AIO App Stage** run, approve it, and verify Stage.
Then re-run the current one and verify again. GitHub allows re-runs for 30 days; after
that, revert on `main`. Keep `WELCOME_DELIVERY_ENABLED=false`. Reinstall or upgrade the
app only if its App Management artifacts differ between the two versions.

## Stage configuration wiring

Store credentials in **Stage Environment secrets**, not repository secrets.
The approved build and deployment steps read:

| Environment secrets | Purpose |
|---|---|
| `CLIENTID_STAGE`, `CLIENTSECRET_STAGE`, `TECHNICALACCID_STAGE`, `TECHNICALACCEMAIL_STAGE`, `IMSORGID_STAGE`, `SCOPES_STAGE` | Official Adobe Stage OAuth action inputs |
| `AIO_RUNTIME_NAMESPACE_STAGE`, `AIO_RUNTIME_AUTH_STAGE` | Stage Runtime target and deployment authentication |
| `AIO_PROJECT_ID_STAGE`, `AIO_PROJECT_NAME_STAGE`, `AIO_PROJECT_ORG_ID_STAGE`, `AIO_PROJECT_WORKSPACE_ID_STAGE`, `AIO_PROJECT_WORKSPACE_NAME_STAGE`, `AIO_PROJECT_WORKSPACE_DETAILS_SERVICES_STAGE` | Existing Stage workspace metadata |
| `WELCOME_KEY_SECRET` | Stable HMAC key, at least 32 bytes; never rotate without migrating fences |
| `AIO_COMMERCE_CONFIG_ENCRYPTION_KEY` | Preserve the existing deployed app's managed encryption key; do not replace it casually |
| `LAB_CUSTOMER_ALLOWLIST` | Synthetic-only recipient allowlist; empty means no outbound calls |

Environment variables: `WELCOME_TENANT`, `WELCOME_IMS_ORG_ID`,
`WELCOME_EVENT_PROVIDER`, `WELCOME_EVENT_CODE`, `WELCOME_DELIVERY_ENABLED`,
`LOG_LEVEL`. The log level defaults to `info`; delivery defaults to `false`.
Missing provider/code or allowlist may remain empty during the initial disabled
rollout, but they must be established before any later approved enabling change.
Do not guess event metadata.

`ci-stage-inputs.mjs` runs inside the credential-bearing jobs after dependency
installation, before OAuth/build. It reports missing core input **names**, not
values, verifies the approved namespace/tenant/org, and accepts enabled delivery
only with the event provider/code set and an allowlist of exactly one synthetic
`example.com` address. Build and deploy receive the
same app input mappings; PR tests receive placeholders for the app keys.
Credential-free/fork validation receives no app secrets or variables.
GitHub names alone do not prove credential validity; no live authentication is
performed by local configuration tests.

The post-deploy App Management upgrade hook reads `project.org.ims_org_id` for
its `x-org-id` request header. This is **not** the numeric Console org ID supplied
by `AIO_PROJECT_ORG_ID`. Deployment maps the existing `IMSORGID_STAGE` to
`AIO_PROJECT_ORG_IMS__ORG__ID`: AIO config turns single underscores into path
separators and double underscores into literal underscores. A pre-deploy check
compares the resolved IMS org to the already validated `WELCOME_IMS_ORG_ID`
without printing values. Production carries the equivalent mapping but remains
unconditionally disabled. Never skip the upgrade hook to hide an org mismatch.

Stage deploys with `noPublish: false`. Publishing merges the app's extension
endpoints into the Stage workspace registration; it does not force-overwrite
existing entries or submit the app to Exchange review. Commerce finds the Admin UI
through the `commerce/backend-ui/2` endpoint, so `--no-publish` leaves a newly added
menu undiscoverable even when its actions, web assets and upgrade all succeed.
Publishing uses the numeric `AIO_PROJECT_ORG_ID`. Production keeps `noPublish: true`.

Stage's OAuth scope list must include `adobeio.abdata.read`,
`adobeio.abdata.write`, and `adobeio.abdata.manage` for Database Storage, in addition
to the credential's other required scopes. Use comma-separated identifiers for
`oauth_sts`, not a JSON array. The credential must already have App Builder Data
Services and I/O Management API access; requested scopes do not grant missing
access. A failed post-deploy hook can leave Runtime actions/web assets updated;
do not equate its failure with no deployment or blindly delete storage.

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
