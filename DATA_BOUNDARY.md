# Customer Welcome: Data and Retry Boundary

## Status and scope

Reviewed and approved for the Lab 10 documentation step on 2026-12-18.
The user selected: **fail closed on uncertain delivery; require manual
reconciliation; never automatically resend an uncertain attempt**.

This document separates existing behavior from requirements for later
implementation. It does not certify that the current app implements these
requirements or is production-ready.

- Platform: Adobe Commerce as a Cloud Service (SaaS).
- Target: technical project `28gpal`, workspace `Stage`.
- Scope: allowlisted synthetic lab accounts only. The capture service is a lab
  destination, not an approved destination for real customer data.
- Source reviewed: generated baseline `dd7d565` and maintained source at
  `064f51f`; runtime code is unchanged by this review.
- No storage provisioning, credential transfer, action invocation, customer
  creation, capture request or deployment is part of this step.

## Current behavior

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

The official SaaS reference documents customer `id` as an integer, but it is
**not currently subscribed to or validated**. The local starter-kit event-schema
entry differs from the SaaS reference. Resolve that mismatch and verify the
tenant field contract before changing subscriptions or implementing a lookup.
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

The current sender loses the capture ID when a later step throws. Future
hardening must retain enough permitted correlation data to reconcile partial
success without retaining recipient data or leaking raw errors.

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
The workbook's later Admin UI SDK implementation is outside this Integration
Starter Kit scope and requires a separate starter-kit/context decision.

## Implementation gaps and next gate

The review is complete; privacy hardening and retry control are **not implemented**.
In particular:

- Stable event/customer identity, an atomic claim, duplicate handling, history
  persistence and uncertain-outcome handling are absent.
- Tests contain literal synthetic email addresses, contrary to the new fixture
  policy. Replace those in a later attributable code change, not in the preserved
  generated baseline. The previously noted ineffective validator/transformer
  dummy mocks also remain.
- Current configuration/sender logs omit payloads and messages, but log dynamic
  exception names. Replace those with approved fixed categories and test the
  log/output boundary during hardening.
- Storage region, retention/cleanup, collection/index design, key management,
  lifecycle consistency and platform retry behavior are not yet selected or
  verified. Do not assume State TTL provides database-history retention.

Next: agree the storage design and required source/metadata contract, then
document the implementation requirements and architecture before runtime edits.
Validate redelivery/concurrency, partial success, post-send storage failure,
privacy-safe logs/fixtures and explicit query failures before marking those
later workbook steps complete.

No fresh unit tests, build, coverage run or live delivery test was performed for
this documentation-only review.

## References

- [Lab 10: Review the Generated App](https://1244026-practicebuilder.adobeio-static.net/training/workbook-productionize-app.html#review)
- [SaaS event payload reference](https://developer.adobe.com/commerce/extensibility/events/events-reference#customer)
- [Runtime Actions as Webhook: private actions, signature validation and event headers](https://developer.adobe.com/events/docs/guides/runtime-webhooks/)
- [I/O Events webhook retry behavior](https://developer.adobe.com/events/docs/common/retry-doc)
- [Commerce App Builder Database Storage guidance](https://developer.adobe.com/commerce/extensibility/app-development/best-practices/database-storage)
- [Database post-deployment collection/index setup](https://developer.adobe.com/app-builder/docs/guides/app_builder_guides/storage/db-post-deploy-setup)
