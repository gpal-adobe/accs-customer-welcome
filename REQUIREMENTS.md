# Lab 10 implementation requirements

Scope: the existing SaaS customer-welcome app, synthetic accounts only, Stage
only. This implementation is authorized by the user's request to implement the
remaining local Lab 10 work. It does not authorize bypassing deployment approval.

- Preserve validation, exact timestamp-equality eligibility and synthetic
  allowlisting before configuration, storage or outbound requests.
- Require a positive safe-integer customer `id` and stable Adobe event metadata.
  Add `id` to the declarative subscription, without changing the live tenant.
  Do not invent a creation flag; equal timestamps remain a lab-only heuristic.
- Derive domain-separated HMAC customer and attempt keys; never store the raw
  identity, email, event, credentials, exception text or upstream response.
- Atomically claim each customer before either external POST. A claimed customer
  is never sent again, including distinct events with the same creation timestamp.
  Ambiguous writes/sends fail closed and require manual reconciliation.
- Use Database Storage for immutable history and durable claims, State for the
  current-status projection. Database history is the source of truth; an explicit
  projection failure must not lead to another send.
- Query history using validated scalar customer ID, bounded keyset pagination,
  explicit empty/error responses and server-side authorization.
- Add an Admin UI SDK view using the Checkout Starter Kit's published Admin UI
  library. Use IMS/org headers, Commerce customer-view permission checks, no PII
  display and host-controlled close.
- Fix the supported App Builder test hook to run Vitest. Add focused concurrency,
  failure, privacy, query and UI tests, plus generation and secret checks.
- Preserve Adobe's generated workflow actions; isolate trusted/fork PR credentials
  and Stage/Production deployment gates. Do not execute Production. Do not deploy
  Stage when required reviewer protection is unavailable.
- Owner-approved solo-lab exception: Stage permits owner self-approval through
  the required-reviewer environment gate, with administrator bypass disabled.
  Production retains independent review and remains disabled. This is an explicit
  training deviation, not equivalent two-person release protection.

Verification is local until the real metadata binding, database indexes, installed
Admin view, event delivery and reviewer-gated Stage rollback have been exercised.
No workbook confirmation may stand in for those live checks.
