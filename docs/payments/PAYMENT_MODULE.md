# PhonePe payment module: authoritative implementation guide

This guide describes the live repository after Phases 1–6. Code takes precedence over historical plans. See [PHONEPE_IMPLEMENTATION_LOG.md](PHONEPE_IMPLEMENTATION_LOG.md) for append-only history, [PHONEPE_GO_LIVE_GUIDE.md](PHONEPE_GO_LIVE_GUIDE.md) for deployment/rollback and the manual matrix, and [PHONEPE_SWAGGER_REFERENCE.json](PHONEPE_SWAGGER_REFERENCE.json) for the generated payment-only OpenAPI reference. Runtime Swagger is at `/docs`. Provider/Mongo production validation remains external; mock-based tests do not certify those systems.

## Compatibility and money boundary

Live checkout uses permanent `variantSku`, immutable `variantSnapshot` and per-item customization. Order money is integer INR **rupees**; shipping is 40 rupees below pre-discount subtotal 999, otherwise zero. Discounts remain the existing signed-quote workflow. Historical product-ID/variant-ID checkout and configurable paise shipping descriptions are superseded.

The public payment methods are `cod`, `partial_cod`, and `upi`. UPI is a full online payment implemented using PhonePe. Partial COD charges 30% online through PhonePe; the remaining 70% is collected on delivery. COD sends nothing online. New Orders persist `payment.onlineAmount` and `payment.codAmount` in INR without changing `pricing.grandTotal`; the payment attempt stores and sends the selected online amount as integer **paise**, minimum 100. A saved 1198-rupee UPI Order sends 119800 paise; partial COD sends 35940 paise and preserves 838.60 rupees for delivery. Node 22 built-in fetch/crypto and existing dependencies are used; no new runtime dependency was added.

## Architecture

```mermaid
flowchart TD
    App[AppModule] --> PM[PaymentsModule]
    PM --> Orders[OrdersModule]
    PM --> Models[Mongoose Payment and WebhookEvent]
    Customer[PaymentController] --> PS[PaymentService]
    Webhook[PhonePeWebhookController] --> Sig[PhonePeSignatureService]
    Sig --> Keys[PHONEPE_WEBHOOK_KEY_LOOKUP]
    Webhook --> Events[WebhookEventRepository]
    Webhook --> PS
    Runner[One-shot maintenance runner] --> Ops[PaymentOperationsService]
    Ops --> PS
    Ops -->|receipt recovery via ModuleRef| Webhook
    PS --> OS[exported OrderService methods]
    OS --> Access[OrderAccessService.require]
    OS --> OR[OrderRepository]
    PS --> PR[PaymentRepository]
    PS --> Client[PhonePeClientService]
    Client --> Token[internal PhonePeTokenService]
    Client --> Provider[PhonePe]
    Token -->|endpoint supplied by Client| Provider
    PR --> DB[(MongoDB)]
    Events --> DB
    OR --> DB
```

PaymentsModule imports OrdersModule, registers both schemas, and exports PaymentService, PaymentOperationsService, PhonePeClientService and PhonePeSignatureService. TokenService is internal. Operations resolves the existing receipt engine through ModuleRef rather than duplicating reconciliation.

```text
src/modules/payments/
  constants/       timings, bounds, event/header vocabulary
  controllers/     customer, signed callback, route-free admin
  dto/             strict initiation/path and data-only responses
  enums/           attempt states, environment, signature mode
  http/            raw-body JSON parser setup
  interfaces/      contracts and rotation-ready key lookup
  mappers/         explicit public allowlists
  operations/      internal batch service and one-shot runner
  repositories/    CAS queries, durable markers and receipt leases
  schemas/         Payment and WebhookEvent with eight indexes
  payment.service.ts
  phonepe-{client,token,signature}.service.ts
  phonepe-provider.errors.ts
  payments.module.ts
  *.spec.ts        colocated unit/controller/security/recovery tests
```

| Component                      | Responsibility                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| PaymentController              | Strict customer input, guest-header delegation, allowlisted initiation/status responses and safe unexpected failures                  |
| PhonePeWebhookController       | Signature/raw Buffer checks, tolerant required-field parsing, durable receipts, dedupe/lease processing and internal receipt recovery |
| AdminPaymentController         | Reserved internal dashboard structure; no route                                                                                       |
| PaymentService                 | Amount/state validation, active reuse/reservation, single dispatch claim, canonical monotonic reconciliation and Order recovery       |
| PhonePeClientService           | Sole runtime owner of provider URLs, pay/status transport/validation, bounded 401 retry and safe errors                               |
| PhonePeTokenService            | Internal Client Credentials OAuth and per-process token lifecycle                                                                     |
| PhonePeSignatureService        | SHA or provisional HMAC with timing-safe digest comparison                                                                            |
| PaymentOperationsService       | Validated bounded batches, per-process single flight and independent recovery stages                                                  |
| PaymentRepository              | Unique reservation, latest/token lookup, dispatch/state CAS, oldest recovery candidates, Order acknowledgement                        |
| WebhookEventRepository         | Create/dedupe receipts, hidden payload recovery, oldest selection, owner-guarded leases/markers                                       |
| OrderService / OrderRepository | Existing authorization and guarded PhonePe link/completion/failure methods; customer controllers never query Orders directly          |

## Data model

### Order.payment: orders

| Field                                  | Contract                                                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| method                                 | Public values `cod`, `partial_cod`, `upi`; UPI is implemented using PhonePe                                  |
| status                                 | `pending`, `partially_paid`, `paid`, `failed`, `refunded`                                                     |
| onlineAmount, codAmount                | Persisted INR split; COD 0/100%, UPI 100%/0, partial COD 30%/70%; original `pricing.grandTotal` remains intact |
| transactionId, merchantOrderId, paidAt | Internal reconciliation fields, hidden by the Order mapper                                                    |

Historical Orders saved with method `phonepe` remain readable and recoverable as full online payments. DTO validation and Swagger never accept or expose that retired value; mapped Order responses report `upi`. Historical rows without amount splits derive them from the unchanged saved total. An optional offline migration may backfill `phonepe` to `upi` and the two split fields, but deployment does not require a destructive migration.

### Payment: payments

One document per attempt, timestamps enabled, no version key or TTL deletion. No refund fields or provider discriminator.

| Fields                                       | Constraints / purpose                                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| _id, createdAt, updatedAt                    | Mongo ID and timestamps                                                                              |
| orderId                                      | Required immutable Order ObjectId reference                                                          |
| orderNumber                                  | Required immutable existing ORD-YYYYMMDD-12-uppercase-hex identifier                                 |
| merchantOrderId                              | Required immutable `{orderNumber}-{attempt}`, alphanumeric/underscore/hyphen, maximum 63             |
| attempt                                      | Required immutable safe integer ≥1                                                                   |
| amount, currency                             | Required immutable safe integer paise ≥100, INR                                                      |
| state                                        | Required CREATED/PENDING/COMPLETED/FAILED/EXPIRED, default CREATED                                   |
| phonepeOrderId, expireAt                     | Provider identity and expiry Date                                                                    |
| tokenUrl                                     | select:false temporary checkout capability; initiation-only response; erased on terminal transitions |
| paymentMode, transactionId, utr              | Internal detail; genuine completed transactionId required for paid effect                            |
| errorCode, detailedErrorCode                 | Sanitized code fields, not public response fields                                                    |
| lastProviderSnapshot                         | select:false Mixed; engine stores only orderId/state/amount                                          |
| reconciledAt, dispatchStartedAt, completedAt | Canonical check, one-shot dispatch marker, stable winning completion time                            |
| active                                       | Required default true, retained until terminal Order effect is durable                               |
| orderApplied                                 | Required default false; acknowledgement releases active reservation                                  |

### WebhookEvent: payment_webhook_events

| Fields                    | Constraints / purpose                                                                  |
| ------------------------- | -------------------------------------------------------------------------------------- |
| _id, createdAt, updatedAt | Mongo ID/timestamps, no version key                                                    |
| dedupeKey                 | Required immutable SHA-256 of retained raw-body bytes                                  |
| event                     | Required immutable event name                                                          |
| payload                   | Required select:false Mixed provider payload, used for recovery, never logged/returned |
| signatureMode             | Required sha/hmac; authentication headers/signatures are not stored                    |
| processed                 | Required default false                                                                 |
| processingError           | Sanitized code only                                                                    |
| processingOwner           | select:false lease owner                                                               |
| processingLeaseUntil      | Owner-guarded 120-second lease expiry                                                  |
| receivedAt                | Required immutable receipt time                                                        |

select:false is not encryption or retention. Mappers additionally hide internal Mongo fields, attempt/poll metadata, snapshots, transaction detail, guest hashes and event internals. Protect database/backup access to checkout URLs and payloads. No automatic audit deletion exists.

### Indexes

Production disables autoIndex. Provision all eight indexes before initiation; [reviewed commands and legacy-row preflight](PHONEPE_GO_LIVE_GUIDE.md#mongo-production-validation-and-index-provisioning) are in the go-live guide. Automatic _id indexes are additional.

| Collection / name                                      | Ordered keys                         | Options                         |
| ------------------------------------------------------ | ------------------------------------ | ------------------------------- |
| payments / payment_merchant_order_id_unique            | merchantOrderId:1                    | unique                          |
| payments / payment_order_attempt_unique                | orderId:1, attempt:1                 | unique                          |
| payments / payment_order_listing                       | orderNumber:1, createdAt:-1          | —                               |
| payments / payment_state_reconcile                     | state:1, createdAt:1                 | —                               |
| payments / payment_one_active_order_unique             | orderId:1                            | unique, partial `{active:true}` |
| payments / payment_order_recovery                      | orderApplied:1, state:1, createdAt:1 | —                               |
| payment_webhook_events / payment_webhook_dedupe_unique | dedupeKey:1                          | unique                          |
| payment_webhook_events / payment_webhook_processing    | processed:1, receivedAt:1            | —                               |

Unique constraints/CAS are essential. No multi-document transaction is used: durable markers plus replay-safe Order effects repair partial writes. Connection write concern is inherited, not forced to majority per write; validate production durability externally. Defaults do not backfill legacy active/orderApplied fields.

## Environment configuration

Both API and runner require shared Mongo/Firebase/Order/PORT/FRONTEND_URL configuration. Joi startup errors contain field/rule identifiers without values. Secret bytes are not trimmed. `.env.example` is a placeholder template.

| Variable                                 | Requirement / default | Validation / behavior                                 |
| ---------------------------------------- | --------------------- | ----------------------------------------------------- |
| PHONEPE_ENV                              | Required              | sandbox/production, independent of NODE_ENV           |
| PHONEPE_CLIENT_ID, PHONEPE_CLIENT_SECRET | Required              | Nonblank credentials                                  |
| PHONEPE_CLIENT_VERSION                   | Default 1             | Positive-integer string matching issued version       |
| PHONEPE_WEBHOOK_AUTH_MODE                | Default sha           | sha/hmac, selected mode only                          |
| PHONEPE_WEBHOOK_USERNAME                 | Required for sha      | Nonblank                                              |
| PHONEPE_WEBHOOK_PASSWORD                 | Required for sha      | Nonblank, min 16 when supplied                        |
| PHONEPE_WEBHOOK_KEY_ID                   | Required for hmac     | Alphanumeric/underscore/hyphen, max 128               |
| PHONEPE_WEBHOOK_SECRET                   | Required for hmac     | Nonblank, provisional UTF-8 key                       |
| PHONEPE_REDIRECT_URL_BASE                | Required              | HTTPS; HTTP only development+sandbox; no URL userinfo |
| PHONEPE_PAYMENT_EXPIRY_SECONDS           | Default 900           | Integer 300–3600                                      |
| PHONEPE_HTTP_TIMEOUT_MS                  | Default 15000         | Integer 1–60000 ms per OAuth/API request              |
| PHONEPE_MAX_ATTEMPTS                     | Default 5             | Integer 1–1000                                        |

Redirect ownership/reachability/query sensitivity need operator review. The service sets orderNumber/merchantOrderId query parameters. FRONTEND_URL validation does not populate the hardcoded frontendOrigins list in configuration.ts; verify the deployed frontend is allowed. Preserve Order money/shipping/discount behavior and guest-secret versions across rollout.

## OAuth lifecycle and transport

The client supplies the OAuth endpoint. Form data is client_id, client_secret, client_version and grant_type=client_credentials. The helper validates future epoch-second expires_at and converts to milliseconds. Cache and shared refresh promise are per process only, with no Redis/database token storage.

```mermaid
flowchart TD
    Need[Client needs token] --> Valid{Cached before expiry minus 120 seconds?}
    Valid -->|yes| Cache[Return cached token]
    Valid -->|no| Flight{Refresh promise exists?}
    Flight -->|yes| Share[Join promise]
    Flight -->|no| OAuth[Client Credentials request]
    OAuth --> Check[Validate response and future expiry]
    Check --> Store[Cache if generation still current]
    Store --> Return[Return token; clear own flight]
    Unauthorized[Provider 401] --> Invalidate[Increment generation; discard cache/flight]
    Invalidate --> Need
```

invalidate() prevents an old flight from repopulating or clearing a new generation. Already-waiting callers can receive the old token; bounded client 401 handling covers rejected tokens. Credential rotation requires restarting affected API/job processes.

PhonePeClientService implements only createPayment and getOrderStatus; it alone owns runtime sandbox/production URLs and OAuth/pay/status paths. Order IDs are encoded, API Authorization is O-Bearer. The first 401 invalidates and retries exactly once; a second invalidates and fails. OAuth itself and other provider errors are not independently retried.

Native fetch uses redirect:error and a fresh AbortSignal.timeout per OAuth/API request, including body consumption. Whole operations may span OAuth plus retry intervals; callback waiting has a separate budget. Joi response validation disables coercion while allowing extra provider fields.

| Failure                            | Customer HTTP | Code                              |
| ---------------------------------- | ------------- | --------------------------------- |
| Provider 4xx, including second 401 | 502           | PAYMENT_PROVIDER_REQUEST_ERROR    |
| Provider 5xx / other non-OK        | 502           | PAYMENT_PROVIDER_ERROR            |
| Timeout                            | 504           | PAYMENT_PROVIDER_TIMEOUT          |
| Network/redirect transport         | 502           | PAYMENT_PROVIDER_NETWORK_ERROR    |
| Invalid JSON/response shape        | 502           | PAYMENT_PROVIDER_RESPONSE_INVALID |

Provider bodies, OAuth responses and credentials are absent from public errors/logs. Transport failure is not proof that a pay request was rejected.

## Payment lifecycle and reconciliation

Initiate/status call exported OrderService.getAuthorizedForPayment, reusing OrderAccessService.require and OrderRepository.findAuthorized. Initiation accepts the UPI payment method (full saved Order total) and partial COD (the persisted/calculated 30% online portion). COD is rejected. The Order must be pending with pending/failed payment status; paid or partially paid conflicts. No client amount or Firebase identity substitutes for guest scope.

Allocation inserts latest ordinal +1 under unique ordinal and active-order indexes; there is no separate mutable counter. Losing insertions reread boundedly. IDs are `{orderNumber}-{attempt}`; default cap five. Unexpired PENDING with saved tokenUrl is reused; retries follow only acknowledged terminal/known-expired attempts. Dispatch links the Order through its guarded exported method, then claims CREATED/no dispatchStartedAt before /pay. Provider ID, expiry and URL are immediately recorded under a state/identity guard that cannot resurrect terminal state.

```mermaid
stateDiagram-v2
    [*] --> CREATED: unique reservation
    CREATED --> PENDING: checkout or canonical pending
    CREATED --> COMPLETED: valid canonical completion
    CREATED --> FAILED: canonical failure or amount mismatch
    CREATED --> EXPIRED: canonical pending and known elapsed expiry
    PENDING --> COMPLETED: matching amount and real transaction
    PENDING --> FAILED: canonical failure or amount mismatch
    PENDING --> EXPIRED: canonical pending and known elapsed expiry
    COMPLETED --> [*]: durable paid effect acknowledged
    FAILED --> [*]: durable retryable effect acknowledged
    EXPIRED --> [*]: durable retryable effect acknowledged
```

Poll/webhook/sweep share reconcile(merchantOrderId,path). Detailed canonical status, not webhook state/amount, is authoritative. Known provider ID must match. Completion root amount and completed-detail amount when present must equal saved paise; genuine COMPLETED detail transactionId is required. Mismatch becomes FAILED and never paid; missing detail remains unresolved with 502. Expiry is recognized only with canonical PENDING and known elapsed expiry, not after a timeout.

State CAS accepts only observed CREATED/PENDING. Losers reread winners before effects. Terminal states never regress; terminal replay repairs the Order without another provider read. FAILED/EXPIRED leave Order pending/payment failed and retryable subject to cap. Discrepant late success after a persisted terminal failure/expiry is not automatically promoted; escalate it operationally.

### Atomic Order effect

```mermaid
sequenceDiagram
    participant C as Customer
    participant P as PaymentService
    participant O as exported OrderService
    participant R as PaymentRepository
    participant PP as PhonePeClientService
    C->>P: Order number and guest token
    P->>O: Existing authorized lookup and payable checks
    alt unexpired pending checkout exists
        P-->>C: Same merchant ID and checkout URL
    else new attempt permitted
        P->>R: Unique ordinal and active reservation
        P->>O: Guarded attempt link
        P->>R: Claim first dispatch
        P->>PP: Create payment from saved paise
        P->>R: Persist provider ID, expiry and URL
        P-->>C: Pending checkout
    end
    C->>P: Authorized status polling
    P->>PP: Detailed canonical status
    P->>R: CAS completion with real transaction and timestamp
    P->>O: Conditional paid effect and one timeline entry
    P->>R: Acknowledge Order effect; release reservation
    P-->>C: Allowlisted canonical state
```

The conditional payment update requires a matching merchant link, UPI/partial-COD method, pending Order, pending/failed payment and unchanged saved total/split. It confirms the Order, sets UPI to `paid` or partial COD to `partially_paid`, persists the real transactionId and stable paidAt, and appends one confirmation timeline entry. `modifiedCount=1` proves application; zero requires rereading and proving the identical method/status/identity/link/timestamp, otherwise conflict.

Completion is persisted before the Order write. Only after durable effect acknowledgement does orderApplied become true and active false. Replay preserves the winning completedAt/paidAt and avoids another timeline entry. This reservation remains active during partial terminal reconciliation.

### Crash recovery and holds

| Interrupted point                            | Recovery                                                                     |
| -------------------------------------------- | ---------------------------------------------------------------------------- |
| CREATED before dispatch claim                | CAS permits first dispatch of that saved attempt                             |
| Dispatch marked, acceptance/response unknown | Query canonical status; no blind resend/new active attempt                   |
| Provider not-found after ambiguous dispatch  | CREATED reservation held for operator/provider-assisted diagnosis            |
| Canonical PENDING but checkout URL lost      | Status reports PENDING; initiate conflicts; hold until terminal/known expiry |
| Terminal Payment before Order effect         | Replay repairs effect, then marker                                           |
| Order paid before Payment acknowledgement    | Prove prior identity/timestamp and repair marker only                        |
| Stored receipt interrupted                   | Lease release/expiry permits recovery                                        |

Sweep selects stale CREATED/PENDING by createdAt plus all unapplied terminal rows regardless of age, ordered createdAt/_id ascending, bounded and tolerant of individual failures. Webhook delivery is never assumed.

## HTTP, response contracts and authentication

| Endpoint                                  | Controller / authority                                         | Success data                                                                       |
| ----------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| POST /payments/phonepe/initiate           | PaymentController, Public + required guest token               | merchantOrderId, tokenUrl, selected online amount in paise, currency INR, expireAt ISO, state PENDING, paymentStatus PENDING |
| GET /payments/phonepe/status/:orderNumber | PaymentController, Public + required guest token               | merchantOrderId, amount, currency, optional expireAt, attempt state, canonical paymentStatus (including PARTIALLY_PAID)       |
| POST /payments/phonepe/webhook            | PhonePeWebhookController, exact Firebase exemption + signature | received:true after durable receipt                                                |
| admin/payments                            | Reserved internal dashboard controller                         | No route                                                                           |

Initiation accepts only `{orderNumber}`; strict body/path DTOs enforce `ORD-\d{8}-[A-F0-9]{12}`. Amounts/unknown fields are rejected. Status never returns tokenUrl. ResponseInterceptor supplies one `{success:true,timestamp,data}` envelope. Payment Swagger DTOs describe data only; existing Order wrapper DTOs are unchanged. Errors retain `{success:false,timestamp,path,statusCode,message,errorCode}`.

Customer failures: 400 validation; 401 token/Firebase-header failure; 404 absent/out-of-scope Order/no attempt; 409 paid/nonpayable/cap/in-progress/conflict; 422 method/saved amount; 502 provider error; 503 unavailable mapped checkout; 504 timeout; generic 500 unexpected persistence failure.

| Request                        | Firebase behavior                        | Additional authority                       |
| ------------------------------ | ---------------------------------------- | ------------------------------------------ |
| Customer without Authorization | Public permits controller                | Existing X-Order-Access-Token required     |
| Customer with Authorization    | Existing guard validates Firebase Bearer | Guest token still required                 |
| Exact callback class/handler   | Exempt by identity, not URL pattern      | Configured signature required              |
| Other existing routes          | Existing Public/protected behavior       | Existing feature authorization             |
| Maintenance                    | No HTTP listener/route                   | Trusted application context + platform IAM |

The [OpenAPI reference](PHONEPE_SWAGGER_REFERENCE.json) is generated from compiled controllers/DTOs with stubbed dependencies and main.ts DocumentBuilder settings. It is payment-only, not the full application specification. Controller tests also assert headers, data-only schemas, tolerant callback body and absent refund routes. OAuth/admin/refund operations are not exposed.

The initiation response inherits the general attempt-state and canonical payment-status enums from `PaymentStatusResponseDto`, while a successful initiation is always attempt `PENDING` with payment status `pending`. Status polling preserves the existing attempt `state` field and additively returns `paymentStatus`, so partial-COD completion can report `partially_paid` without breaking state consumers. Callback authentication headers are marked individually optional because the configured SHA/HMAC mode decides which set is mandatory; their descriptions state that requirement.

## Webhooks

SHA default compares SHA256(username:password) with Authorization hex. Optional case-insensitive `SHA256 ` prefix and hex case are accepted. SHA authenticates credentials, **not body integrity**. HMAC is configured opt-in: provisional HMAC-SHA256 of raw Buffer, UTF-8 secret, hex digest, with x-phonepe-checksum-key-id/signature. PHONEPE_WEBHOOK_KEY_LOOKUP permits future rotation; current configuration maps one key and resolver failures fail closed. Both modes validate 64 hex characters and use equal-length timingSafeEqual. HMAC has no automatic SHA fallback and must remain disabled until a genuine sandbox sample verifies its wire format.

App rawBody:true and the supported Nest JSON parser retain a Buffer under the existing 100 KiB limit. Controller/signature checks independently reject missing/empty Buffer; parsed JSON is never a verification fallback. Duplicate raw signature headers are rejected even if Node normalization hides them. Middleware parses JSON before controller entry; semantic parsing after authentication accepts extra fields. Compressed on-wire HMAC compatibility remains unverified.

```mermaid
sequenceDiagram
    participant PP as PhonePe
    participant W as Webhook controller
    participant E as WebhookEvent repository
    participant P as PaymentService
    participant O as exported OrderService
    PP->>W: JSON and configured signature
    W->>W: Raw Buffer/header checks; digest verification
    W->>E: Durable raw-body dedupe receipt
    alt processed duplicate
        W-->>PP: 200 received
    else new/unprocessed receipt
        W->>E: Claim owner lease
        W->>P: Canonical reconciliation for known merchant ID
        P->>O: Guarded effect if terminal
        W->>E: Owner-guarded marker or deferred code
        W-->>PP: 200 after storage, even if processing deferred
    end
    Note over E,P: External maintenance repairs receipts and partial effects
```

Supported events are checkout.order.completed/failed. Signed unsupported events/unknown merchant IDs are stored and safely ignored without creating Payment. Exact-byte duplicates share one receipt; different encodings can create separate receipts but not repeated financial effects. Processing uses 120-second owner leases.

Application wait budget is 2500 ms from controller entry. Unconfirmed receipt persistence/storage-budget expiry returns 503 PAYMENT_WEBHOOK_STORE_FAILED; invalid signature returns 401 before writes; missing required event fields returns 400. Confirmed receipts acknowledge processing failure/slow work with 200; future recovery does not depend on post-response execution. A processed receipt that reconciled PENDING does not replace sweeping.

## Operations and observability

Internal PaymentOperationsService.runBatch({limit:50,olderThanMs:300000}) runs attempt sweep then receipt recovery, tolerating either stage failure. Single flight is per process, not a global lock. Limits are 1–1000, age nonnegative safe integer; limit applies to each stage. Other processes rely on DB constraints/CAS/leases and may duplicate status reads.

Runner: `node dist/modules/payments/operations/reconcile-payments.js --limit=10 --older-than-ms=300000`. It validates flags before AppModule import without echoing them, starts a shared application context without HTTP, emits safe JSON payment.maintenance.result and closes connections. Exit 1 includes failed attempts/stages/deferred receipts or startup/run/close failure. Exit 0 concerns only that bounded batch, not backlog emptiness or universal completion. Succeeded means reconciliation returned; payment may stay pending.

Use a private Cloud Run Job with an OAuth-authenticated external Cloud Scheduler Jobs API trigger, or existing Cron with injected secrets/external serialization. [Exact setup](PHONEPE_GO_LIVE_GUIDE.md#external-reconciliation-runner) is documented for operators; no scheduler/maintenance route is implemented. No webhook or customer URL triggers maintenance.

Logs include persisted orderNumber/merchantOrderId, ordinal, provider/current state, poll/webhook/sweep path and duration when available; every sweep candidate has an outcome. Token logs are operation/method/status/duration only. Client attempt means HTTP try 1/2, orchestration attempt means saved ordinal. Error codes are sanitized. Payment paths do not log OAuth/guest tokens, credentials, signatures/secrets, authorization headers, provider bodies/snapshots, checkout URLs or native exception diagnostics.

Payment request logs use declared route templates without query/raw client values and record actual error statuses. Payment native-error logs are redacted; unrelated-route legacy logging is unchanged. API JSON logging uses NODE_ENV=production; maintenance safe JSON is independent. Review proxy/APM/body/header log redaction externally.

Monitor oldest CREATED/PENDING age, terminal orderApplied=false, unprocessed/deferred receipt age, holds, provider failures/401s, callback 401/503 and end-to-end acknowledgement latency, maintenance failedStages/failed counts and job execution exit status. Scheduler success means job launch, not completed reconciliation. Alert on amount/identity/transaction-detail discrepancies; never put hidden fields in dashboards/log queries.

## Troubleshooting and known limitations

| Symptom                               | Action                                                                                         |
| ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Configuration failure                 | Check field/rule and injected secret version; do not print values                              |
| Customer 401/404                      | Check independent guest scope/header; Firebase is insufficient                                 |
| Callback 401                          | Check mode, exact credentials, duplicated headers and parser/ingress bytes                     |
| Callback 503                          | Check durable storage latency, delivery retry and receipt backlog                              |
| Provider 502/504                      | Check environment/merchant/availability; status before retry decision                          |
| CREATED/lost-URL hold                 | Retain reservation, seek provider evidence; no blind replay/ordinal reset                      |
| Terminal Payment without Order effect | Run recovery and diagnose saved link/amount/Order conflict                                     |
| Maintenance exit 1                    | Check safe counts/stages/leases and bounded external retry                                     |
| Oversized JSON                        | Parser rejects before controller; current global filter maps native size errors to generic 500 |

Real provider/Mongo behavior and HMAC samples require external validation. Unknown dispatch/lost URL can remain held. Terminal monotonicity does not auto-promote discrepant late success. No global maintenance lock or automatic scheduling/deployment exists. Ingress time is outside the callback budget. Existing error envelopes include the client's request path/query; never place secrets in URLs. Payment-path log redaction does not refactor unrelated routes.

## Final implementation audit

Customer routes reuse exported Order authorization. Callback/maintenance operate on persisted merchant IDs and canonical status. Signature failures precede persistence; Firebase exemption is handler-specific. Explicit mappers hide internal data, ResponseInterceptor wraps once, OAuth remains internal and runtime provider URLs are confined to PhonePeClientService. Swagger metadata exposes only the intended three routes. No refund runtime functionality exists; existing Order refunded enum values are retained solely for compatibility.

Historical CODEX_PROMPT_PHONEPE_SERVER.md and earlier implementation-log entries remain historical evidence and do not override the live `COD | PARTIAL_COD | UPI` contract documented here. Technical PhonePe transport, OAuth, webhook, polling and recovery sections remain authoritative for both online methods.

## Out of Scope

Refunds are intentionally handled manually through the **PhonePe Merchant Dashboard** and **not implemented in the server**. No refund API/service/schema/collection/repository/provider method/business logic exists. Dashboard refunds do not automatically update server Order/Payment state; staff use their manual operating process.

There is **no scheduler**, **no automatic deployment**, and **no maintenance HTTP endpoint**. External triggering/IAM/rollout are manual operator tasks. **HMAC must remain disabled until verified with a real sandbox sample**; SHA is recommended. The dashboard controller is route-free.
