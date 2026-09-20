# PhonePe go-live and manual verification guide

This is an operator checklist for the implemented integration. No deployment, index migration, merchant-dashboard change, live provider request or scheduler registration was performed during implementation. Read [PAYMENT_MODULE.md](PAYMENT_MODULE.md) for the authoritative code contracts and [PHONEPE_IMPLEMENTATION_LOG.md](PHONEPE_IMPLEMENTATION_LOG.md) for verification history. Record environment, approved image digest, operator, time, saved identifiers and redacted evidence for each check.

## Before deployment

- [ ] Use Node 22 and the lockfile-resolved dependencies. Build the existing Dockerfile; pin the approved image for the API and maintenance job.
- [ ] Review final build, payment/regression tests and the separately recorded pre-existing full-repository lint/auth-test failures. Do not describe the entire CI suite as green.
- [ ] Inject all `.env.example` application settings, including MongoDB, Firebase, `ORDER_ACCESS_SECRET`, `PORT` and `FRONTEND_URL`. Preserve the existing Order secret across rollout and rollback.
- [ ] Use a separate sandbox database and merchant. For live deployment set `NODE_ENV=production`, `PHONEPE_ENV=production` and matching merchant OAuth client ID, secret and positive-integer client version. Do not switch merchant/environment for a database containing unresolved attempts.
- [ ] Obtain the merchant-issued OAuth credentials through PhonePe onboarding/approved dashboard access and bind their exact bytes to secret-manager versions. Confirm Client Credentials access against the [official authorization reference](https://developer.phonepe.com/payment-gateway/website-integration/standard-checkout/api-integration/api-reference/authorization). OAuth has no controller; do not expose a token endpoint for testing. Restart API/job instances after a credential rotation.
- [ ] Keep `PHONEPE_WEBHOOK_AUTH_MODE=sha`; configure matching webhook username/password, with password at least 16 characters. Keep HMAC disabled until a genuine sandbox sample verifies its algorithm, encoding, key ID and parser-retained bytes.
- [ ] Set an owned, reachable HTTPS `PHONEPE_REDIRECT_URL_BASE`; no URL username/password. Confirm the return page polls server status and never treats a browser redirect as proof of payment. The server adds `orderNumber` and `merchantOrderId` query parameters.
- [ ] Review integer timeout 1–60000 ms, expiry 300–3600 seconds and attempt cap 1–1000. Defaults are 15000 ms, 900 seconds and five attempts. Credential bytes are not trimmed.
- [ ] Check the live `frontendOrigins` allowlist in `src/config/configuration.ts`. `FRONTEND_URL` is validated but does not populate that hardcoded list. Review ingress/proxy/APM log redaction and callback access independently of CORS.
- [ ] Validate configuration inside the intended image/environment without printing values or connecting to Mongo/provider:

```sh
node -e 'require("./dist/config/validation").validateEnvironment(process.env); console.log("Configuration valid")'
```

### Mongo production validation and index provisioning

Production `autoIndex` is disabled. Through an approved authenticated migration connection, confirm the correct database, backups, replica set, write concern and journaling. The application uses connection write concern; it does not force majority durability per write. Hidden fields are not encrypted.

Before creating indexes, group/count duplicates for `merchantOrderId`, `(orderId, attempt)`, active `orderId` and webhook `dedupeKey`. Investigate incompatible rows and missing `active`/`orderApplied`; schema defaults do not backfill old records. Do not delete financial audit rows or release unknown-outcome reservations to make a unique index succeed.

```javascript
db.payments.aggregate([
  { $match: { active: true } },
  { $group: { _id: '$orderId', count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } },
]);
db.payments.countDocuments({ active: { $exists: false } });
db.payments.countDocuments({ orderApplied: { $exists: false } });

db.runCommand({
  createIndexes: 'payments',
  indexes: [
    {
      key: { merchantOrderId: 1 },
      name: 'payment_merchant_order_id_unique',
      unique: true,
    },
    {
      key: { orderId: 1, attempt: 1 },
      name: 'payment_order_attempt_unique',
      unique: true,
    },
    { key: { orderNumber: 1, createdAt: -1 }, name: 'payment_order_listing' },
    { key: { state: 1, createdAt: 1 }, name: 'payment_state_reconcile' },
    {
      key: { orderId: 1 },
      name: 'payment_one_active_order_unique',
      unique: true,
      partialFilterExpression: { active: true },
    },
    {
      key: { orderApplied: 1, state: 1, createdAt: 1 },
      name: 'payment_order_recovery',
    },
  ],
});
db.runCommand({
  createIndexes: 'payment_webhook_events',
  indexes: [
    {
      key: { dedupeKey: 1 },
      name: 'payment_webhook_dedupe_unique',
      unique: true,
    },
    {
      key: { processed: 1, receivedAt: 1 },
      name: 'payment_webhook_processing',
    },
  ],
});
db.payments.getIndexes();
db.payment_webhook_events.getIndexes();
```

- [ ] Compare all eight declared indexes, names, key order, uniqueness and partial filters to the live schemas. Automatic `_id` indexes are additional. Retain unrelated indexes; do not run `syncIndexes()` during live processing.
- [ ] Validate query plans and real Mongo concurrency/write-failure/crash behavior in staging. Unit tests use persistence doubles and cannot certify production contention or durability.

### Webhook and PhonePe dashboard configuration

- [ ] Register a publicly reachable HTTPS `POST /payments/phonepe/webhook` in the correct merchant and Test/Live Mode. In Developer Settings configure SHA and the matching username/password. See the [official webhook reference](https://developer.phonepe.com/payment-gateway/website-integration/standard-checkout/api-integration/api-reference/webhook).
- [ ] Select checkout completion/failure events (`checkout.order.completed`, `checkout.order.failed`). This server does not process refunds; use the Merchant Dashboard manually.
- [ ] Preserve JSON bytes and signature headers through ingress. PhonePe does not send Firebase Bearer authentication; make this callback reachable through platform IAM/network policy without opening unrelated protected routes.
- [ ] Send normal uncompressed JSON for signed sample verification. Verification uses Nest's retained raw-body Buffer, with no parsed-JSON fallback; compressed-wire-byte HMAC compatibility has not been established.
- [ ] Confirm real callback 200 means a stored receipt, not necessarily completed reconciliation. Confirm transient receipt storage failure produces 503 so delivery can retry. Measure end-to-end latency; middleware/network time is outside the 2500 ms application budget.

### External reconciliation runner

- [ ] Provision a private Cloud Run Job or equivalent maintenance runner using the same image, environment, secrets, Mongo network access and merchant as the API. Override its command with:

```sh
node dist/modules/payments/operations/reconcile-payments.js --limit=10 --older-than-ms=300000
```

It creates an application context without an HTTP listener, processes a bounded oldest-first batch, emits safe JSON results and closes connections. Defaults are limit 50/stale age five minutes. Limits 1–1000 and nonnegative safe-integer age are supported. Exit 1 includes failed attempts/stages, deferred receipts and startup/cleanup failure; exit 0 does not prove the backlog is empty. Unprocessed receipts can be deferred while their 120-second lease is active.

- [ ] Start with one task/parallelism one, a measured task timeout and no immediate retry loop. OAuth and a 401 retry can span multiple HTTP timeout intervals. Avoid overlap across separate executions through external serialization or an appropriate batch size/cadence.
- [ ] Execute one approved batch manually and inspect counts, states and oldest backlog age:

```sh
gcloud run jobs execute JOB_NAME --region=REGION --wait
```

- [ ] For Cloud Scheduler, grant the dedicated service account `roles/run.invoker` on the job and POST with OAuth to the Jobs API. Follow the [Cloud Run Jobs scheduling guide](https://docs.cloud.google.com/run/docs/execute/jobs-on-schedule). Example for operator review only:

```sh
gcloud scheduler jobs create http phonepe-recovery \
  --location=SCHEDULER_REGION \
  --schedule="*/5 * * * *" --time-zone="Etc/UTC" \
  --uri="https://run.googleapis.com/v2/projects/PROJECT_ID/locations/REGION/jobs/JOB_NAME:run" \
  --http-method=POST \
  --oauth-service-account-email=SCHEDULER_SERVICE_ACCOUNT_EMAIL
```

Scheduler delivery success confirms job launch, not reconciliation success. Monitor job execution and the maintenance result. An existing Cron runner can inject secrets, change to the server directory and run the same Node command with an external lock. No server scheduler or maintenance HTTP endpoint exists. Do not trigger maintenance through customer or webhook URLs.

## Sandbox verification: first complete payment

Use staging HTTPS API/frontend, a real available catalog SKU and a fresh UUID v4 idempotency key. The example SKU must be replaced with a real one that does not require customization; otherwise supply its required customization fields. Keep access tokens, checkout URLs and signature credentials out of tickets, screenshots and logs.

1. Create an Order with `POST /orders`, `Content-Type: application/json` and `Idempotency-Key: <fresh UUID v4>`. Omit Firebase Authorization for a guest test. This is the live body shape:

```json
{
  "customer": { "name": "Sandbox Guest", "phone": "+919876543210" },
  "shipping": {
    "fullName": "Sandbox Guest",
    "phone": "+919876543210",
    "addressLine1": "One Street",
    "city": "Delhi",
    "state": "Delhi",
    "postalCode": "110001",
    "country": "IN"
  },
  "items": [{ "variantSku": "REPLACE-WITH-AVAILABLE-SKU", "quantity": 1 }],
  "paymentMethod": "upi"
}
```

2. Expect 201 with `data.order` and `data.accessToken`. Retain the token privately. Record `data.order.orderNumber`, unchanged `pricing.grandTotal`, and `payment.onlineAmount`/`payment.codAmount` in **rupees**. For UPI the split is 100%/0; for COD it is 0/100%. Partial COD charges 30% online through PhonePe; the remaining 70% is collected on delivery. Existing shipping is 40 rupees below subtotal 999, otherwise zero; discount behavior stays in Orders. For a discounted test first use the live `POST /orders/validate-discount` quote contract.
3. Initiate with `POST /payments/phonepe/initiate`, required `X-Order-Access-Token`, JSON `{ "orderNumber": "<saved number>" }`. Expect 200: `data.merchantOrderId=<orderNumber>-1`, `data.amount=payment.onlineAmount*100` **paise**, currency INR, state PENDING, paymentStatus `pending`, expiry and private `tokenUrl`. For UPI this equals `grandTotal*100`; for partial COD it is exactly 30%. Confirm one Payment row, saved `phonepeOrderId` and Order link. Never send an amount.
4. Repeat initiation before expiry. Expect the same merchant ID/URL and one attempt, with no extra provider payment. Open the URL and complete a payment using the [official sandbox/UAT instructions](https://developer.phonepe.com/payment-gateway/uat-testing-go-live/uat-sandbox). Do not use real funds in sandbox.
5. Verify the genuine SHA callback is accepted without Firebase. Expect 200 envelope `data.received=true` and a durable event; wait for reconciliation if it was deferred. Verify exactly one confirmed timeline effect, Payment COMPLETED, internal real transaction ID and stable paidAt. The Order payment status is `paid` for UPI and `partially_paid` for partial COD. After Order acknowledgement, `active=false`, `orderApplied=true` and no saved token URL.
6. Poll `GET /payments/phonepe/status/<orderNumber>` with the same guest header. Expect 200 data with attempt state COMPLETED, canonical `paymentStatus` (`paid` or `partially_paid`), amount/currency/merchant ID and optional expiry; no transaction ID, URL, Mongo fields, snapshot or credential. Repeated polls/callbacks must not change paidAt or append another confirmation.
7. In a separate test deliberately withhold callback delivery and avoid polling. Run the internal maintenance batch after the stale age. Confirm canonical provider status alone completes the Order. Re-deliver the callback afterward and verify no repeated Order effect.
8. Repeat the flow with `paymentMethod: "partial_cod"`. Verify the provider amount is exactly 30%, the Order total is unchanged, the 70% COD amount remains persisted, and webhook, poll, duplicate callback and recovery paths all converge on `partially_paid` once.
9. Execute the full matrix below, including crash points and real Mongo races. Save redacted evidence and obtain operational sign-off; synthetic unit tests are not provider certification.

## Production verification and controlled rollout

- [ ] Confirm matching live merchant/OAuth/SHA credentials, HTTPS callback/redirect, production database indexes/durability and external recovery job. Keep HMAC disabled.
- [ ] Repeat sandbox steps 1–8 using operator-approved low-value **live** UPI and partial-COD Orders with controlled real payments. Confirm the full/30% rupees-to-paise amounts, genuine live callback, polling and oldest-first job recovery.
- [ ] Repeat authorization/invalid-signature/duplicate checks against the live ingress. Use staging for forced crashes, timeouts and destructive fault injection; production failure/expiry checks must be approved and controlled.
- [ ] Confirm dashboard transaction and internal transaction ID agree. Confirm the response/log redaction and one Order timeline effect.
- [ ] Enable checkout gradually after sign-off. Monitor provider errors, callback latency/503s, pending/CREATED backlog age, terminal `orderApplied=false`, deferred receipts and job failures. Keep support contacts and a compatible previous image available.
- [ ] Record any manual dashboard refund separately; this server will not synchronize its Order or Payment state.

## Manual verification matrix

HTTP expectations refer to the named call **after canonical reconciliation** unless noted. Success always uses `{success,timestamp,data}`. Terminal Payment effects finish with `orderApplied=true, active=false`; an interrupted effect retains the reservation until recovery. A webhook 200 means durable receipt, so immediate database state can still be nonterminal.

| Scenario / action                                                          | Expected HTTP response                                                          | Expected database state                                                                           | Expected Order state                          | Expected Payment state        |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------- |
| Successful UPI payment; callback then status                               | Callback 200 received; status 200 COMPLETED / paid                              | Full total charged; real transaction ID/completedAt, stable paidAt, one confirmation, URL erased  | confirmed / paid                              | COMPLETED                     |
| Successful partial COD; callback then status                               | Callback 200 received; status 200 COMPLETED / partially_paid                    | Exactly 30% charged; 70% COD balance and total preserved; one confirmation                        | confirmed / partially_paid                    | COMPLETED                     |
| Provider payment failure; status                                           | 200 FAILED                                                                      | Terminal effect acknowledged; no paidAt/paid transaction; next initiation may allocate ordinal +1 | pending / failed                              | FAILED                        |
| Known expiry; provider still PENDING; status                               | 200 EXPIRED                                                                     | Terminal effect acknowledged, URL erased; next initiation may retry                               | pending / failed                              | EXPIRED                       |
| Exact duplicate webhook                                                    | Both 200 received                                                               | One deduped receipt; processed duplicate causes no new effect                                     | unchanged; confirmed / paid if completed      | terminal unchanged            |
| Webhook before poll                                                        | Callback 200; later status 200 canonical state                                  | One winning state/effect and stable timestamps                                                    | confirmed / paid on valid completion          | COMPLETED on valid completion |
| Poll before webhook                                                        | Status 200 COMPLETED; callback 200                                              | Later receipt cannot append confirmation or alter paidAt                                          | confirmed / paid                              | COMPLETED                     |
| Repeated initiate while unexpired                                          | 200 same pending checkout                                                       | One active attempt/merchant ID; no extra pay request                                              | pending / pending                             | PENDING                       |
| Initiate while already paid                                                | 409 PAYMENT_ALREADY_COMPLETED                                                   | No new attempt or Order mutation                                                                  | confirmed / paid                              | COMPLETED                     |
| Wrong well-formed access token                                             | Initiate/status 404 ORDER_NOT_FOUND                                             | No payment or receipt mutation                                                                    | unchanged                                     | unchanged                     |
| Missing/malformed access token                                             | 401                                                                             | No payment or receipt mutation; Firebase cannot substitute                                        | unchanged                                     | unchanged                     |
| Invalid webhook signature, missing raw body or duplicate signature headers | 401 WEBHOOK_SIGNATURE_INVALID                                                   | No receipt or payment writes                                                                      | unchanged                                     | unchanged                     |
| Signed unknown merchant ID                                                 | 200 received                                                                    | Receipt stored/marked processed; no Payment created                                               | unchanged                                     | absent                        |
| Provider timeout during initiation                                         | 504 PAYMENT_PROVIDER_TIMEOUT                                                    | CREATED reservation/dispatch marker retained; no blind resend                                     | pending / pending with reserved link          | CREATED recovery hold         |
| Provider timeout during status                                             | 504 PAYMENT_PROVIDER_TIMEOUT                                                    | Existing attempt remains; no invented failure/expiry                                              | unchanged                                     | prior state retained          |
| Recovery without webhook                                                   | No maintenance HTTP route; runner exit 0 on successful batch                    | Oldest candidates checked against provider; terminal Order effect recovered once                  | confirmed / paid if completion valid          | canonical state               |
| Completed Payment, interrupted Order update                                | Status 200 after recovery; runner successful                                    | Original completedAt/transaction retained; atomic Order effect applied once, marker acknowledged  | confirmed / paid                              | COMPLETED                     |
| Duplicate callback after partial reconciliation                            | 200 receipt; reconciliation may defer                                           | Owner lease/durable recovery; eventual one effect                                                 | eventual confirmed / paid                     | COMPLETED after valid status  |
| Completion amount mismatch                                                 | Status 200 FAILED after engine detects mismatch                                 | PAYMENT_AMOUNT_MISMATCH saved, no paid effect; alert/manual provider review                       | pending / failed                              | FAILED                        |
| Completion missing genuine transaction detail                              | Status 502 PAYMENT_PROVIDER_RESPONSE_INVALID; webhook 200 after durable receipt | No completion promoted; receipt deferred for recovery                                             | unchanged                                     | prior CREATED/PENDING         |
| Invalid payment method / non-payable Order                                 | Initiate 422 PAYMENT_METHOD_NOT_SUPPORTED / 409 ORDER_NOT_PAYABLE               | No new attempt                                                                                    | unchanged                                     | absent/unchanged              |
| Attempt cap                                                                | Initiate 409 PAYMENT_ATTEMPT_LIMIT_REACHED                                      | No ordinal beyond cap                                                                             | pending / failed after prior terminal attempt | prior terminal retained       |
| Durable receipt storage failure / storage budget exceeded                  | Webhook 503 PAYMENT_WEBHOOK_STORE_FAILED                                        | No confirmed receipt at acknowledgement; a late write may still finish and dedupe retry           | unchanged until valid later reconciliation    | unchanged until recovery      |
| Stale CREATED, no dispatch marker                                          | Runner; no HTTP response                                                        | CAS allows first dispatch, provider ID saved immediately afterward                                | pending / pending                             | PENDING if provider accepts   |
| Stale dispatched CREATED, unknown provider outcome                         | Initiate 409 or status/provider 502; job may exit 1                             | Active reservation retained; no duplicate pay call; provider-assisted diagnosis required          | unchanged, never fabricated paid              | CREATED hold                  |
| Recovered PENDING with lost checkout URL                                   | Status 200 PENDING; initiate 409                                                | No reconstructed URL or new active attempt until canonical terminal/known expiry                  | pending / pending                             | PENDING hold                  |

Also interrupt staging flows after reservation, dispatch marker, provider acceptance, Payment completion, Order write and receipt lease claim. Run concurrent webhook/poll/job paths against real Mongo; check modifiedCount replay guards and lease expiry. Do not manually promote financial states, remove reservations or resend ambiguous attempts during verification.

## Rollback checklist

- [ ] Gate new initiation through the frontend/approved ingress control. Preserve access to authorized status, canonical reconciliation and valid callbacks for already accepted payments.
- [ ] Save the approved current/previous image and secret versions. Roll back to a payment-compatible image; a pre-integration image cannot safely finish accepted payments. Use the same compatible image for the recovery job.
- [ ] Restore a known-good OAuth credential version only for the same merchant/environment after operator review, then restart instances/jobs so per-process caches use the restored credentials. Preserve `ORDER_ACCESS_SECRET`, database and attempt IDs. Do not switch production to sandbox.
- [ ] If webhook configuration must be disabled in the Merchant Dashboard, record the outage and keep authenticated polling/internal recovery operating. If the secret is compromised, coordinate rotation and re-registration before restoring delivery; do not weaken signature checks. Recover lost deliveries through canonical status and the saved attempts.
- [ ] Retain both collections and all indexes/audit records; do not revert schema data or reset terminal states. Drain/retry unapplied terminal effects and unprocessed receipts with the compatible runner; monitor holds until diagnosed.
- [ ] Validate one authorized status request, one recovery batch, restored callback authentication and stable paidAt/timeline. Record the reason, owner and redacted evidence. Resume initiation only after sign-off.

## External work still required

Merchant/live credential setup; production Mongo/index/durability and actual contention validation; genuine sandbox and controlled live payment/callback tests; callback/redirect/platform access configuration; private maintenance job/trigger/IAM/monitoring setup; rollback rehearsal. HMAC remains disabled until an authentic sandbox sample is verified. No automatic deployment or scheduling is included, and refunds remain manual in PhonePe Merchant Dashboard.
