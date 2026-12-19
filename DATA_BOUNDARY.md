# Customer Welcome: Data and Retry Boundary

## Status and scope

Reviewed and approved for the Lab 10 documentation step on 2026-12-18.
The user selected: **fail closed on uncertain delivery; require manual
reconciliation; never automatically resend an uncertain attempt**.

The original review below records the untouched Lab 9 baseline and approved
policy. Lab 10 local code now implements the storage/identity/Admin boundary
described in [Architecture](./ARCHITECTURE.md); it is not deployed or certified
production-ready. The live Stage app remains the Lab 9 version.

- Platform: Adobe Commerce as a Cloud Service (SaaS).
- Target: technical project `28gpal`, workspace `Stage`.
- Scope: allowlisted synthetic lab accounts only. The capture service is a lab
  destination, not an approved destination for real customer data.
- Source reviewed: generated baseline `dd7d565` and maintained source at
  `064f51f`; runtime code is unchanged by this review.
- No storage provisioning, credential transfer, action invocation, customer
  creation, capture request or deployment is part of this step.

## Lab 9 baseline behavior (historical)

The [event configuration](./app.commerce.config.ts) subscribes to
`observer.customer_save_commit_after` with only `email`, `created_at` and
`updated_at`.

The [handler](./src/commerce-extensibility-1/actions/notify-new-customer/index.js):

1. Validates those three fields from `params.data.value`.
2. Skips unequal creation/update timestamps and recipients outside the configured
   synthetic allowlist. Equal timestamps are a heuristic, not proof of creation;
   a same-timestamp update can pass.
3. Resolves the configured HTTPS capture endpoint.
4. Makes an empty POST to create a capture, then posts exactly `email` and
   `created_at` to the returned same-origin HTTPS update URL.
5. Returns a bounded result and, on success, the capture ID.

The [sender](./src/commerce-extensibility-1/actions/notify-new-customer/sender.js)
uses a five-second timeout for each POST, disables redirects, and does not
forward credentials. It has no application retry or external idempotency key.
The app has no delivery ledger, duplicate guard, notification-history storage
or replay implementation. SDK-managed installation/configuration storage is not
notification history.

## Data handling policy

| Surface | Permitted | Prohibited |
|---|---|---|
| Transient handler memory | Required, validated synthetic recipient data and trusted event metadata | Unneeded customer fields or enriching events with complete customer records |
| Outbound lab request | Only the required synthetic `email` and `created_at`, to the approved configured HTTPS service | Names, addresses, payment data, tokens, credentials or full events |
| Future State/Database records | A deterministic event/attempt key, one-way customer key, bounded status, necessary event/completion timestamps, external capture ID and bounded error category | Emails, names, raw customer/entity IDs, raw events, addresses, payment data, tokens, full payloads, response bodies, endpoint/update URLs or unrestricted error text |
| Application logs | Opaque operational correlation IDs, fixed phase/status/error categories and necessary timestamps | Customer identifiers/data, capture IDs, request/response bodies, authorization headers, secrets, URLs containing capabilities, raw exception messages or stacks containing input |
| Committed fixtures and snapshots | Non-identifying metadata and assertions; generate required synthetic email values only in test memory | Persisted email addresses, names, raw customer events or copied live payloads |

No recipient can be reconstructed from the minimal history record. A future
reconciliation process must use an independently authorized, trusted source;
history alone is not a resend payload.

One-way customer keys are **pseudonymous, not anonymous**. They still require
access control, retention and deletion rules. Plain unsalted hashing of an email
or sequential customer ID is not an adequate privacy boundary.

The proposed derivation is a versioned HMAC over the trusted tenant and validated
customer entity ID, using a separately managed secret. The exact encoding,
secret management/rotation and lookup contract remain storage-design decisions.
Never persist the source identity or the secret alongside the key.

A capture ID can enable retrieval of the external payload while valid. Treat it
as restricted operational data, not a public or log-safe identifier. Show it
only to authorized operators; do not make returned capture URLs public.

The existing deployment allowlist remains restricted to synthetic test
addresses in protected configuration, not history, fixtures, logs or Git.
Do not broaden this exception to real customer emails.

This policy covers application-managed data. Adobe event delivery, platform
tracing/activation retention, capture-service access and external retention
need separate review before any real customer data is considered.

## Identity and duplicate-delivery contract

The official SaaS reference documents customer `id` as an integer. It was not
subscribed to or validated in Lab 9. Lab 10 source now declares/validates it,
but the live subscription is unchanged. The local starter-kit event-schema
entry differs from the SaaS reference. Verify the tenant field contract before
enabling the new delivery path.
Do not invent an `_isNew` field or treat timestamps as an authoritative signal.

Adobe documents `x-adobe-event-id` as stable across delivery attempts.
`x-request-id` and `x-adobe-delivery-id` change per attempt and must not be used
as event deduplication keys. Verify the actual trusted metadata binding in this
app's delivery path before implementing an extractor; no live notifier payload
has yet been observed.

Future processing must:

- Require and validate a trusted, stable event identity. Derive a deterministic,
  tenant/provider-scoped attempt key; never generate a new key on redelivery.
- Reject missing/invalid identity before network activity.
- Obtain a durable, atomic claim before any external POST. A State
  `get`-then-`put` check is not sufficient protection against concurrent delivery.
- Suppress already completed or uncertain attempts without another send.
- Keep any mutable current-state record separate from append-only history.
  Finalize claim/lifecycle/history consistency and unique-index semantics in the
  storage design; this review does not choose a database schema.

An event key prevents redelivery duplicates only for the same event. It does not
by itself prevent a second welcome caused by a distinct same-timestamp update.
That business-level creation/uniqueness rule remains an implementation gate.

## Approved failure and retry policy

| Outcome | Required behavior for the hardened app |
|---|---|
| Validation or missing identity | Reject explicitly; no outbound calls |
| Update or non-allowlisted recipient | Explicit skip; no outbound calls |
| Configuration or required storage unavailable before sending | Fail closed; no outbound calls and no success-shaped fallback |
| Concurrent/redelivered claimed attempt | Do not start a second send |
| Confirmed successful external update | Record the result; redelivery must not resend |
| Timeout, connection loss or crash after a POST may have been accepted | Record or reconcile as uncertain; do not automatically resend |
| External rejection or malformed response | Record an explicit bounded failure; do not blindly restart the two-POST flow |
| External success followed by persistence failure | Do not resend to repair storage; reconcile the durable claim and history |

There is no exactly-once guarantee across the database and this external
two-POST protocol. Uncertainty can occur after either POST; after the second,
the recipient data may already have reached the service. State or Database
Storage alone cannot make the remote side effect transactional.

Manual reconciliation means an authorized operator establishes what actually
happened before any further action. It is not a replay button. This review does
not authorize a reconciliation request or a resend.

The Lab 9 sender lost the capture ID when a later step threw. Lab 10 retains
the validated capture ID on an uncertain outcome without retaining recipient
data or leaking raw errors.

## Invocation and result boundary

The [extension manifest](./src/commerce-extensibility-1/ext.config.yaml) declares:

- `welcome-app/notify-new-customer`: `web: no`, with
  `require-adobe-auth: false`. This is a private Runtime action, not an
  unauthenticated public web endpoint. Do not expose it as a web action.
- Generated `app-management/app-config`, `association` and `installation`:
  web actions with `require-adobe-auth: true`; association and installation
  also receive managed IMS credentials.

Adobe's Runtime Action event integration uses a signature-validation sequence
for non-web consumers. Preserve that supported integration; verify this app's
live registration/sequence before claiming end-to-end signature validation.
Do not copy a public webhook signature pattern into this private handler
without verifying the actual transport.

The [result formatter](./src/commerce-extensibility-1/actions/notify-new-customer/post.js)
returns objects containing `statusCode`. A returned `500` or `502` property is
not proof that this private action's event-delivery wrapper sees an HTTP failure
or schedules a retry. Verify wrapper behavior before choosing platform retry
settings; do not apply generic webhook retry rules by assumption.

Any future history query must enforce IMS authentication, tenant/org
authorization, the appropriate operator permission, validated scalar inputs
and bounded pagination server-side. It must distinguish no history from a
failed read and must never return PII, secrets or raw events.
The user switched to Checkout Starter Kit context before authorizing the local
Admin UI SDK implementation; no shipping/payment/tax app was repurposed.

## Local implementation and remaining live gates

Lab 10 now implements versioned tenant/customer/event HMAC identity, a durable
per-customer unique claim, immutable history receipts/outcomes and a separate
30-day State projection. A distinct same-timestamp event cannot bypass the
customer fence. Uncertain attempts never resend automatically; the minimal
history cannot reconstruct a recipient or authorize replay.

Tests generate required synthetic addresses in memory instead of persisting
email literals. Ineffective dummy mocks were replaced with tests of real
collaborators. Application logs use fixed categories, and history/output fields
are explicitly whitelisted. The IMS/org/menu/customer-ACL-protected Admin view
does not retrieve customer records.

Region is explicitly `amer`; inspect the existing workspace before provisioning.
Database receipts, outcomes and fences intentionally have no automatic TTL.
Production retention/deletion/tombstone migration, key rotation and platform
retry interpretation still require operational verification. State expiry must
never make an old welcome eligible again.

Local unit/UI tests, typecheck, official AIO test hooks and the complete actions/
frontend build have passed. These use mocked services, not live proof of
database atomicity, signature/header binding, actual caller ACLs or delivery.
`WELCOME_DELIVERY_ENABLED` defaults disabled until these are verified through
the reviewer-gated Stage rollout. The owner made the repository public and
approved Stage-only solo manual approval, permitting self-review but prohibiting
administrator bypass. This is not independent review; Production retains that
requirement and remains disabled. Trusted-base policy, app configuration and live
verification are still required; deployment/rollback and live smoke/redelivery
evidence remain unverified. No capture request or customer creation
was performed by the local implementation task.

## References

- [Lab 10: Review the Generated App](https://1244026-practicebuilder.adobeio-static.net/training/workbook-productionize-app.html#review)
- [SaaS event payload reference](https://developer.adobe.com/commerce/extensibility/events/events-reference#customer)
- [Runtime Actions as Webhook: private actions, signature validation and event headers](https://developer.adobe.com/events/docs/guides/runtime-webhooks/)
- [I/O Events webhook retry behavior](https://developer.adobe.com/events/docs/common/retry-doc)
- [Commerce App Builder Database Storage guidance](https://developer.adobe.com/commerce/extensibility/app-development/best-practices/database-storage)
- [Database post-deployment collection/index setup](https://developer.adobe.com/app-builder/docs/guides/app_builder_guides/storage/db-post-deploy-setup)
