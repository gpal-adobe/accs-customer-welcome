# Customer Welcome Notifier

Synthetic-only Adobe Commerce SaaS lab app. The reviewed Lab 10 build deployed to
Stage and the installed app is upgraded to 1.3.0, including history-index setup.
The Admin history menu appears only after the Admin UI endpoint is published.
Never send real shopper data to the public capture service.

## Local checks

Use Node 24 and install this app independently:

```sh
npm ci
npm run typecheck
npm test
npx --no-install aio app test
npm run build
node --test test/ci/*.node.mjs
node scripts/ci-secret-scan.mjs
node scripts/ci-generated-artifacts.mjs
```

`npm run build` uses the pinned local CLI, not an arbitrary global version.
The official AIO test hooks run Vitest from the app root with `NODE_ENV=test`.
Unit/UI tests mock external services and never contact Commerce or the capture
service. Tests create an ignored empty UI config when run before a build;
AIO replaces it with workspace-specific action URLs during the build.
A build without workspace credentials verifies bundling only, not usable
deployed URLs. Do not copy its placeholder URL to workbook Environment.

## Configuration and installation

[.env.template](./.env.template) lists deploy-time inputs. Keep values in protected
configuration, not Git. Managed IMS credentials come from the Runtime annotation;
do not add service credentials to the browser. The HMAC secret must be stable,
at least 32 bytes, and must never rotate without a fence-preserving migration.
The business configuration retains the existing configurable HTTPS capture URL.

Delivery is **disabled by default**. Before enabling it through a reviewer-gated
Stage rollout:

1. Inspect existing workspace database provisioning; the source declares `amer`
   for Database and State. Never delete or move an existing database to resolve
   a mismatch.
2. Deploy/install the new version through the protected workflow. Installation
   runs the custom history-index setup and fails on a conflicting index.
   Keep upgrade mode manual and apply the pending plan in Commerce App Management.
   The built-in `_id_` indexes already enforce uniqueness: setup must not supply
   `unique: true` for them. The history lookup index remains
   `customerKey: 1, eventAt: -1, _id: -1`. Setup failures log only the fixed
   phase/category and a valid HTTP status, never raw errors or credentials.
   After the first deployment that publishes `commerce/backend-ui/2`, use
   **Stores > Configuration > Adobe Services > Admin UI SDK > Refresh
   registrations**; an unchanged app version does not create an upgrade plan.
3. Verify the signature-validated private event route and actual binding of the
   stable event ID, provider/code and subscribed customer `id`. The source uses
   only the signed body fields `event_id`, `source` and `type`, not fallback paths.
4. Verify the app's **Welcome delivery history** permission with an allowed user
   and a denied user; direct history requests must also enforce authorization.
5. Under separately approved synthetic test scope, verify creation, duplicate/
   concurrent redelivery, uncertain outcomes, storage outage and reconciliation.
   Capture IDs are restricted operational data and must not enter logs.

There is **no automatic resend or replay button**. A durable per-customer claim
suppresses a second welcome even for a distinct same-timestamp event. After any
uncertain POST, an authorized operator must reconcile externally before any
separately approved action. State expires after 30 days; database fences/history
do not automatically expire. Define retention/deletion/tombstone policy before
production. Do not delete fences to force a test resend.

## Release status

The owner changed the repository to public and explicitly approved solo manual
Stage approval: `gpal-adobe` is the required reviewer, self-review is permitted,
and administrator bypass must stay disabled. This lab-only exception is not
independent review. The Stage policy must be present on the trusted base; jobs
still wait for manual approval and valid app inputs. Stage deployment succeeded;
installation verification and rollback remain pending. CI fails closed without the required reviewer rule; Production
remains disabled and requires independent approval if ever enabled. Do not bypass
these gates with an unprotected or local deploy.
Dependency audit advisories remain open, including development-only CLI
dependencies; successful tests/build do not establish production readiness.

See [CI and release controls](./.github/CI.md),
[requirements](./REQUIREMENTS.md), [architecture](./ARCHITECTURE.md) and
[data/retry policy](./DATA_BOUNDARY.md).
