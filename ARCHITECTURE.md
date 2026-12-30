# Customer welcome hardening architecture

## Environment and rollout

SaaS, App Builder Runtime Node 26, existing six-stage notifier. The Checkout
Starter Kit is a pattern reference; runtime imports stay inside this app or use
published Adobe packages. No code imports a sibling checkout app.

The reviewed Lab 10 build is deployed to Stage and the installed app is upgraded
to 1.3.0, including history-index setup. A deployment
must explicitly set `WELCOME_DELIVERY_ENABLED=true` only after verifying the
signature-validated event path and body mapping described below.
Default disabled is a deliberate fail-closed rollout change, not a legacy-send
fallback. Production remains disabled. The Stage deployment provisioned Database
in `amer`; setup verification created only the declared indexes, not customer data.

## Identity and invocation

`data.value.id` is a positive safe-integer entity ID documented by the SaaS
[event reference](https://developer.adobe.com/commerce/extensibility/events/events-reference#customer).
The generic starter-kit schema differs; live subscription/reachability still
requires verification. Event identity comes from the signed CloudEvents body:
`event_id`, `source` (`urn:uuid:<provider ID>`) and `type`. In live Stage traces
`event_id` equals the `x-adobe-event-id` header, which is
[stable across delivery attempts](https://developer.adobe.com/events/docs/guides/runtime-webhooks/);
the body's plain `id` is the publisher's and differs. The delivery headers were not
present in `__ow_headers` for this private action. Unknown/missing metadata fails
before send and reports only whether an ID arrived plus the received source and type.
Commerce emits one save event before the new customer has an ID; it is skipped.

Versioned HMAC-SHA256 keys include tenant, customer ID, and domain separation;
attempt keys also include provider and stable event ID. The secret is deployment
configuration, at least 32 bytes, never generated per invocation. Rotation requires
an explicit migration preserving customer fences; changing it without migration
can defeat deduplication. No automatic expiry/deletion of fences is allowed.

## Storage and failure contract

Use explicit `amer` throughout the manifest and clients, matching the North
American SaaS deployment for this synthetic lab. The Stage Database and corrected
index setup were verified in this region; inspect existing provisioning
before deployment, never delete/move a workspace database automatically.

Database collections:

| Collection | Immutable key/content | Index |
|---|---|---|
| `welcome_claims` | `_id=customerKey`, attempt ID, event/receipt times | unique `_id` |
| `welcome_history` | `_id=attemptId`, customer key, event/receipt times, `received` status | customer key + event time descending + attempt ID descending |
| `welcome_outcomes` | `_id=attemptId`, delivered/failed/uncertain, completion time, bounded error category, optional capture ID | unique `_id` |

Claims are durable **atomic unique inserts**, never State get-then-put locks.
History and outcomes are separate append-only facts so a history attempt has one
immutable receipt and at most one immutable result, not a mutable audit row.
The read action composes these into one deterministic logical attempt. Missing
outcome means in-flight or uncertain, never permission to resend.

Flow: validate -> eligibility -> rollout/identity/config -> insert customer claim
-> append receipt -> write State received -> two POSTs -> append outcome -> write
State terminal. Any pre-send storage failure stops the send. Any possibly accepted
POST is uncertain on failure; no automatic retry. Terminal-outcome write failure
leaves the customer fence intact. Redelivery never sends: it repairs a missing
receipt and, when an immutable outcome exists, the State projection. Failed
projection returns an explicit storage error. Only permitted metadata crosses
these boundaries.

State key `welcome-<customerKey>` has a 30-day TTL; it is a rebuildable projection,
not a deduplication fence. Immutable database metadata and fences have no automatic
TTL in this Stage implementation: the lab lacks a safe policy for deleting
fences while rejecting old replays. An operator must define retention/deletion
and tombstone migration before production. Files are not used (no blobs needed).

## Protected Admin view

The notifier stays non-web. The history action is a final IMS-protected web action
with managed database credentials. It validates expected org and caller headers,
forwards the caller's IMS token with the published Commerce SDK to the app's
associated Commerce instance, and uses the published Admin UI permission client
to require the generated menu ACL, granted per role in Commerce User Roles.
That client evaluates only resources created by the Admin UI SDK and always denies
core ones, so `Magento_Customer::manage` cannot be checked there. Viewing history
therefore needs the app permission only; the response holds no customer details.
The page calls the action through the static host, whose CDN replaces a 403 with a
generic 503 page; call the Runtime host directly to see the real status.
Permission caching is disabled and any authorization/service error denies access.
Only success permits a DB query; no customer record or PII is fetched.

History returns explicit whitelisted fields, maximum 50 records, newest first,
and HMAC-authenticated customer-bound keyset cursors. No client filter object
reaches storage. The UI uses the published Admin UI connection/IMS hooks, clears
stale results before every request, distinguishes empty/error/loading and closes
through the host modal connection. Server authorization remains mandatory even
when the menu ACL hides the view.

## Setup, tests and release

A custom installation step and private setup action create all required indexes.
The built-in `_id_` indexes enforce uniqueness without a `unique` option; adding
that option is rejected by the Database service. Both setup entrypoints log a
fixed failure phase/category and an optional bounded HTTP status, not raw errors.
The database service must accept their exact definitions; index conflicts and
missing configuration are fatal. Every database-opening action receives
`include-ims-credentials: true`; database provisioning is declarative but never
executed locally. Setup must complete before enabling delivery.

Local tests use generated synthetic addresses in memory, mocked Adobe storage
adapters and mocked outbound fetch. Cover atomic concurrent claims, duplicate and
distinct events, uncertain sends, partial success, read/index/State/DB failures,
cursor tampering/customer binding, authorization, privacy and UI request behavior.
Local mocks do not prove live database atomicity, ACL installation or metadata
mapping. Preserve explicit evidence limitations.

CI uses Adobe scaffold/actions, fork-isolated validation and reviewer-gated
Stage/Production jobs with workspace concurrency. The owner made the repository
public and approved solo manual Stage approval with administrator bypass disabled.
This Stage-only lab exception permits self-review; Production still requires
independent review and remains unconditionally disabled. The trusted base must
contain the approved policy before Stage can proceed. No local implementation
may bypass these gates or claim deployed/rollback verification.

The project pins a local AIO CLI for reproducible builds. Parcel package exports
are enabled for the published Admin UI SDK. A scoped compatibility override
pins only `@mischnic/json-sourcemap`'s `@lezer/lr` to 1.4.8: its JSON parser
requests a nonexistent `json` dialect, which newer LR versions reject.
Both the global CLI 11 and local CLI 12 reproduced the failure without the
override. No global installation or generated dependency source is patched.
Remove the override once the upstream JSON parser supports newer LR versions.
The CLI adds development-only dependency advisories; a passing build is not
a clean dependency-audit result.

## References

- [Data boundary](./DATA_BOUNDARY.md)
- [Requirements](./REQUIREMENTS.md)
- [Database initialization and region](https://developer.adobe.com/app-builder/docs/guides/app_builder_guides/storage/database)
- [Indexes and setup](https://developer.adobe.com/app-builder/docs/guides/app_builder_guides/storage/db-post-deploy-setup)
