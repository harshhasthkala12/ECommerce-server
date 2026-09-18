# Codex Task — Implement PhonePe Standard Checkout (V2) end to end in the NestJS server

You are working inside an existing, production-oriented NestJS 11 + Mongoose 9 + MongoDB ecommerce API. This server sells to customers only. There is **no admin surface here** — the admin/dashboard lives on a separate server and is out of scope entirely.

Your job is to add **payment initiation and payment status verification** for PhonePe Standard Checkout (API integration, V2) to this server. That is the whole scope: create a PhonePe payment for an Order, receive/verify the webhook, and let the client (and the sweep) confirm status. **Do not build refund APIs, admin APIs, or anything beyond initiating and verifying a payment.**

Read this entire brief before writing any code. Work in phases, and stop at each checkpoint described in section 15.

---

## 0. Non-negotiable ground rules

1. **The repository is the source of truth, not this brief.** Before writing anything, read the actual code and the migration docs listed in section 1. Where this brief disagrees with what you find, the repo/migration docs win — say so in your report.
2. **The current Order contract is variant-first, not the archived one.** `ORDER_MODULE.md` in the repo root is explicitly an archived pre-refactor reference. `ORDER_CHECKOUT_MIGRATION.md` is the live contract: items carry `variantId`/`variantSnapshot`, Product variants have persistent `_id` and `isAvailable`, catalog variant prices are **rupees**, and everything under `Order.pricing`/`Order.items[].subtotot` is **integer paise** after exactly one `* 100` conversion done once, at order-creation time, by the Orders module. **Payment work never touches item pricing again — it only ever reads the already-computed `Order.pricing.grandTotal`.** Do not re-derive, re-price, or re-validate item-level amounts; that is Orders' job and it is already done and tested.
3. **Reuse the three existing Order enums exactly as they are. Do not add, rename, or remove any member.**

   ```typescript
   export enum OrderStatus {
     PENDING = 'pending',
     CONFIRMED = 'confirmed',
     SHIPPED = 'shipped',
     DELIVERED = 'delivered',
     CANCELLED = 'cancelled',
     FAILED = 'failed',
     RETURNED = 'returned',
     REFUNDED = 'refunded',
   }

   export enum PaymentMethod {
     COD = 'cod',
     PARTIAL_COD = 'partial_cod',
     UPI = 'upi',
   }

   export enum PaymentStatus {
     PENDING = 'pending',
     PAID = 'paid',
     FAILED = 'failed',
     REFUNDED = 'refunded',
   }
   ```

   There is **no `PaymentMethod.PHONEPE`**. PhonePe Standard Checkout is the implementation behind the existing `PaymentMethod.UPI` value — that value already exists in the schema precisely for this purpose (the README states the schema supports UPI but no gateway is wired up yet). **A payment can be initiated through PhonePe only when `Order.payment.method === PaymentMethod.UPI`.** `cod` and `partial_cod` orders are not payable through this feature and must be rejected with a clear error. `PaymentStatus.REFUNDED` is a reserved value you may leave unused — no code in this task ever sets it, because refunds are out of scope (section 19).
4. **Do not break any existing API contract.** Existing routes, response envelopes, DTO shapes, error codes, index names, guest-token/idempotency semantics, and the variant-first checkout contract must behave identically after your change. Existing tests must still pass.
5. **No new runtime dependencies.** Node 22 is the runtime: use the global `fetch` and the built-in `crypto` module. Do not add axios, `@nestjs/axios`, a PhonePe SDK, Redis, a queue library, or a scheduler library unless you reach a hard blocker — and if you do, stop and ask first.
6. **Follow the existing conventions exactly.** Layering is `controller → service → repository → Mongoose model`, with mappers for response shaping, DTOs for validation, constants and enums in their own folders, and colocated `*.spec.ts` tests. Match the surrounding code style; do not introduce a new architectural pattern.
7. **Never trust the client for money.** The payable amount comes only from `Order.pricing.grandTotal`. No price, amount, or total may be accepted from a request body.
8. **Never treat the browser as proof of payment.** Only the PhonePe Order Status API and verified webhooks may move a payment to a terminal state.
9. **Strict TypeScript.** No `any` unless genuinely unavoidable and commented. `npm run build`, `npm run lint`, and `npm test` must all pass when you are done.
10. **Ask instead of guessing** on anything listed in section 16.

---

## 1. Files you must read first

Read these before designing anything. List, in your first message back, what you found that contradicts this brief.

**Docs in the repo root**

- `README.md` — overall architecture, conventions, env vars, index inventory, current status.
- `ORDER_CHECKOUT_MIGRATION.md` — **the live Order create/item contract.** Read this fully; it is authoritative over `ORDER_MODULE.md` for anything it covers, including money units, item shape, error codes, and the shipping/discount policy.
- `ORDER_CHECKOUT_AUDIT.md` — the pre-refactor findings that motivated the migration. Useful for understanding *why* the current contract is shaped the way it is; not itself a source of current behavior.
- `ORDER_MODULE.md` — archived pre-refactor reference. Treat its item/snapshot/DTO descriptions as historical. Its sections on architecture, DI wiring, guest-token/idempotency mechanics, controller/service/repository boundaries, error-handling patterns, and the declared-but-unused `ORDER_STATUS_TRANSITIONS` map are still accurate structural background — verify each against current source before relying on it.

**Source**

- `src/main.ts` — bootstrap, Helmet, compression, CORS, Swagger setup.
- `src/app.module.ts` — global `APP_PIPE` / `APP_FILTER` / `APP_INTERCEPTOR` / guard wiring.
- `src/config/configuration.ts` and `src/config/validation.ts` — typed config and Joi schema.
- `src/common/**` — `ApplicationException`, `AllExceptionsFilter`, `ResponseInterceptor`, `GlobalValidationPipe`, `@Public()`, error-code constants.
- `src/modules/orders/**` — every file, including schema, service, repository, mapper, access service, enums, constants, specs. Confirm the **current** item/pricing shape against `ORDER_CHECKOUT_MIGRATION.md` as you go, since some of this may already be updated to match it and some may not.
- `src/modules/product/**` — confirm variants now have a persistent `_id` and `isAvailable` (per the migration doc). You do not need this module for payment logic, but confirming it exists tells you the migration has actually landed in this checkout of the repo.
- `src/modules/auth/**` — `FirebaseAuthGuard` (registered globally), `@CurrentUser()`, token service.
- `src/modules/customers/**` — `CustomerService.addOrder`, history query.
- `src/shared/**` — pagination DTO/helper, order-number util, base repository.

**Key facts you should confirm rather than assume**

- The global Firebase guard is applied to every route; anonymous access requires `@Public()`.
- Successful responses are wrapped by `ResponseInterceptor` as `{ success, timestamp, data }`.
- Errors are normalized by `AllExceptionsFilter` to `{ success, timestamp, path, statusCode, message, errorCode }`.
- `GlobalValidationPipe` whitelists and **rejects unknown body properties**.
- Guest order reads are authorized by `X-Order-Access-Token`, whose SHA-256 hash is stored on the Order as `accessTokenHash` (`select: false`). `OrderAccessService` owns `derive`, `hash`, `require`, `matches`. `OrderRepository`/`OrderService` already expose scoped lookup methods (e.g. `findAuthorized`) — **use them; do not write a second implementation of guest-token scoping inside the Payments module.**
- `Order.pricing.grandTotal` is an **integer number of paise**, already inclusive of configured shipping fee and discount per the migration doc's policy. This is the only number you ever send to PhonePe as `amount`.
- `Order.orderNumber` has the format `ORD-YYYYMMDD-<12 hex>` and is uniquely indexed.
- `Order.payment` currently is `{ method: PaymentMethod, status: PaymentStatus, transactionId?: string }`, and nothing today ever writes `transactionId` or moves `status` off `pending`.
- `ORDER_STATUS_TRANSITIONS` exists in the codebase but has **no production consumer** — confirm whether that is still true after the migration; if a guarded transition helper already exists, reuse it instead of writing a new one (see section 8).
- `autoIndex` is enabled only in development; production indexes are provisioned operationally.

---

## 2. Feature goal

Let a customer pay for an already-created Order (with `paymentMethod: "upi"`) through PhonePe Standard Checkout, and let the server be the only authority on whether that payment succeeded.

End-to-end flow to implement (server side of it):

```
1. Client creates an Order as today (POST /orders) with paymentMethod = "upi".
   Order.status = pending, Order.payment.status = pending. Nothing is fulfilled.

2. Client calls POST /payments/phonepe/initiate with the order number and its
   X-Order-Access-Token (or a Firebase token).
   Server: loads the Order via the existing scoped Order lookup, verifies it is
   payable, creates a Payment attempt document, calls PhonePe /checkout/v2/pay
   with amount = Order.pricing.grandTotal, persists phonepeOrderId immediately,
   and returns the PayPage tokenUrl.

3. Client opens the PayPage (iframe or redirect) using that tokenUrl. Not your
   concern, but your response contract must give the frontend what checkout.js
   needs.

4. PhonePe POSTs a signed webhook to POST /payments/phonepe/webhook.
   Server verifies the signature over the raw body, stores the event, dedupes it,
   and reconciles the Payment + Order.

5. Client polls GET /payments/phonepe/status/:orderNumber. That endpoint asks
   PhonePe's Order Status API when the attempt is still pending, reconciles, and
   returns the authoritative state.

6. A reconciliation routine sweeps attempts that are still pending after N minutes,
   for the documented case where the webhook never arrives.
```

There is no refund flow, no admin dashboard, and no payment-management API in this task. See section 19.

---

## 3. External API facts (PhonePe Standard Checkout V2)

Use these exactly. Do not invent fields. Official docs: `https://developer.phonepe.com/payment-gateway/website-integration/standard-checkout/api-integration/api-integration-website`

### Base URLs

| Environment | Auth API | All other APIs |
| --- | --- | --- |
| Sandbox | `https://api-preprod.phonepe.com/apis/pg-sandbox` | same |
| Production | `https://api.phonepe.com/apis/identity-manager` | `https://api.phonepe.com/apis/pg` |

### Authorization

`POST {authBase}/v1/oauth/token`, `Content-Type: application/x-www-form-urlencoded`, body fields `client_id`, `client_version`, `client_secret`, `grant_type=client_credentials`.

Response: `{ access_token, encrypted_access_token, expires_in, issued_at, expires_at, session_expires_at, token_type }`. `issued_at` and `expires_at` are **epoch seconds**.

Every other call sends `Authorization: O-Bearer <access_token>` (note: `O-Bearer`, not `Bearer`).

### Create payment

`POST {apiBase}/checkout/v2/pay`

```json
{
  "merchantOrderId": "ORD-20260918-A1B2C3D4E5F6-1",
  "amount": 63900,
  "expireAfter": 900,
  "paymentFlow": {
    "type": "PG_CHECKOUT",
    "merchantUrls": { "redirectUrl": "https://site/payment/status?orderNumber=..." }
  },
  "metaInfo": { "udf1": "...", "udf2": "..." }
}
```

- `merchantOrderId`: required, **max 63 chars, only letters, digits, `_` and `-`**. Reusing one that is not in CREATED state returns `BAD_REQUEST`.
- `amount`: required, **paise**, minimum `100`. This is `Order.pricing.grandTotal` — nothing else.
- `expireAfter`: optional seconds, **min 300, max 3600**.
- `metaInfo`: optional, keys must be **literally `udf1` … `udf15`**. Renaming them is a documented production error. `udf1`–`udf10` allow 256 chars; `udf11`–`udf15` allow 50 chars of `[A-Za-z0-9_\-+@.]`.
- Optional `prefillUserLoginDetails: { phoneNumber }`.
- Optional `paymentFlow.paymentModeConfig` (V2 schema) to allow/deny modes. Build the type but leave it unused by default.

Success response: `{ orderId, state: "PENDING", expireAt, redirectUrl }`. `redirectUrl` is the value the frontend passes to `PhonePeCheckout.transact({ tokenUrl })`. **Persist `orderId` as `phonepeOrderId` on the Payment document immediately after this call succeeds, before returning the response to the client** — later webhook/status reconciliation depends on it being saved, and a client that never opens the PayPage must not leave that field unset.

### Order status

`GET {apiBase}/checkout/v2/order/{merchantOrderId}/status?details=false&errorContext=true`

Response: `{ orderId, state: "PENDING"|"COMPLETED"|"FAILED", amount, payableAmount?, feeAmount?, expireAt, errorCode?, detailedErrorCode?, errorContext?, paymentDetails: [...], metaInfo? }`.

Each `paymentDetails[]` entry has `transactionId`, `paymentMode` (`UPI_INTENT`|`UPI_COLLECT`|`UPI_QR`|`CARD`|`NET_BANKING`|`CREDIT_LINE`), `timestamp`, `amount`, `state`, optional `errorCode`/`detailedErrorCode`, `rail` (with `utr`, `upiTransactionId`, `vpa`, or `authorizationCode`), `instrument`, and `splitInstruments[]`.

Unknown order id returns `{ "code": "INVALID_MERCHANT_ORDER_ID", ... }`.

### Webhook

Configured in the PhonePe Business dashboard (Developer Settings → Webhook), per environment. Two auth modes:

- **SHA** — PhonePe sends `Authorization: <sha256("username:password")>` in hex. Some deployments prefix it with `SHA256 `. Compare case-insensitively and in constant time.
- **HMAC** — PhonePe sends `x-phonepe-checksum-key-id` and `x-phonepe-checksum-signature`. The signature is computed from the **raw request body** with the generated secret key; implement it as `HMAC-SHA256(rawBody, secret)` hex, look the secret up by key id so rotation is possible, and compare in constant time. Flag in code and docs that the published description of this scheme is terse and should be confirmed against a real sandbox webhook before HMAC is used in production. **Default the implementation to SHA.**

Events to subscribe to and handle: `checkout.order.completed`, `checkout.order.failed`. (`pg.refund.*` events exist in PhonePe's system but there is nothing in this codebase to receive them for — do not subscribe to or handle refund events; see section 19.)

Payload shape is `{ event, payload }`. Rules stated by PhonePe that you must honour:

- Acknowledge with a 2xx within **3–5 seconds**.
- The same event **can be delivered more than once** — handling must be idempotent.
- **Ignore the `type` field**; use `event`.
- For payment status, rely only on the root-level `payload.state`.
- Do not deserialize strictly; tolerate new unknown fields.
- `expireAt` / `timestamp` are epoch values.
- If the webhook never arrives, fall back to the Order Status API.
- Inbound PhonePe proxy IPs are published and may need whitelisting — document them, do not hardcode an IP allowlist as the only auth.

---

## 4. New module to create

Create `src/modules/payments/` mirroring the Orders module layout. This is deliberately narrow — **no refund files, no refund routes, no refund schema:**

```text
src/modules/payments/
├── payments.module.ts
├── constants/
│   ├── payment.constants.ts              # header names, limits, attempt cap, poll windows
│   └── phonepe.constants.ts              # base URLs, endpoint builders, event names
├── controllers/
│   ├── payment.controller.ts             # initiate + status
│   ├── phonepe-webhook.controller.ts     # separate: @Public(), raw body, no DTO pipe work
│   ├── payment.controller.spec.ts
│   └── phonepe-webhook.controller.spec.ts
├── dto/
│   ├── initiate-payment.dto.ts
│   └── payment-response.dto.ts
├── enums/
│   └── payment-attempt-state.enum.ts     # CREATED | PENDING | COMPLETED | FAILED | EXPIRED
│                                          # (this is the Payment ATTEMPT's own lifecycle;
│                                          #  it is separate from Order.payment.status, which
│                                          #  stays PaymentStatus exactly as given in section 0)
├── interfaces/
│   ├── payment.interface.ts
│   └── phonepe.interface.ts              # typed request/response shapes for the three PhonePe APIs you use
├── mappers/
│   └── payment.mapper.ts
├── repositories/
│   ├── payment.repository.ts
│   └── webhook-event.repository.ts
├── schemas/
│   ├── payment.schema.ts
│   ├── webhook-event.schema.ts
│   └── payment.schema.spec.ts
└── services/
    ├── phonepe-token.service.ts          # OAuth token cache
    ├── phonepe-client.service.ts         # the ONLY place that knows PhonePe URLs
    ├── phonepe-signature.service.ts      # webhook verification, SHA + HMAC
    ├── payment.service.ts                # orchestration + reconciliation state machine
    └── *.spec.ts
```

`PaymentsModule` imports `OrdersModule` and calls the Order module's **exported** service/repository methods to load and scope-check an Order. Do not re-register the Order Mongoose model inside Payments just to read it — that would duplicate authorization logic that already exists and is already tested. If Orders does not yet expose a method you need (e.g. "load Order by number + accessTokenHash and return the fields Payments needs, without leaking hidden hashes"), **add that method to `OrderService`/`OrderRepository` with its own test**, following the existing pattern, rather than reaching around the module boundary. Watch for circular imports — Orders already imports Customers.

---

## 5. Data model

### `payments` collection — one document per payment attempt

| Field | Type | Notes |
| --- | --- | --- |
| `orderId` | ObjectId → Order | Internal link |
| `orderNumber` | String | Denormalized for lookup and support |
| `merchantOrderId` | String, unique | What we send to PhonePe. See section 6 |
| `attempt` | Number | 1-based attempt counter per Order |
| `amount` | Number | Paise, copied from `Order.pricing.grandTotal` at initiation |
| `currency` | String | `INR` |
| `state` | String enum | `CREATED` \| `PENDING` \| `COMPLETED` \| `FAILED` \| `EXPIRED` — this attempt's own lifecycle |
| `phonepeOrderId` | String | `orderId` returned by `/pay` (`OMO…`); persisted immediately, see section 3 |
| `expireAt` | Date | From `/pay` response epoch |
| `paymentMode` | String | From latest `paymentDetails[]` |
| `transactionId` | String | From latest `paymentDetails[]` |
| `utr` | String | From `rail.utr` when present |
| `errorCode`, `detailedErrorCode` | String | On failure |
| `lastProviderSnapshot` | Mixed, `select: false` | Last raw status/webhook payload, for support |
| `reconciledAt` | Date | Last time we asked the provider |
| `createdAt`, `updatedAt` | Date | Timestamps |

Do **not** store the `redirectUrl` / tokenUrl long term — it is a bearer capability to pay. Return it from the initiate response only. If you must persist it briefly for a short retry window, justify it and mark the field `select: false`.

Indexes (name them in the repo's existing style):

- `payment_merchant_order_id_unique` — `{ merchantOrderId: 1 }`, unique
- `payment_order_attempt_unique` — `{ orderId: 1, attempt: 1 }`, unique
- `payment_order_listing` — `{ orderNumber: 1, createdAt: -1 }`
- `payment_state_reconcile` — `{ state: 1, createdAt: 1 }` (drives the pending sweep)

### `payment_webhook_events` collection

`dedupeKey` (unique), `event`, `payload` (Mixed), `signatureMode`, `processed` (Boolean), `processingError`, `receivedAt`, timestamps.

The unique index on `dedupeKey` is what makes replays harmless: a duplicate insert throws Mongo error `11000`, and the handler returns 200 without reprocessing. Build the key from stable fields — event name, `merchantOrderId`, `state`, and the provider timestamp. Add a TTL index recommendation in the docs (do not silently delete audit rows without saying so).

**No `payment_refunds` collection. No refund schema. Refunds are out of scope — see section 19.**

---

## 6. `merchantOrderId` strategy

`Order.orderNumber` is `ORD-YYYYMMDD-<12 hex>` — 25 characters, and every character is already in PhonePe's allowed set. But PhonePe rejects reuse of a `merchantOrderId` that is not in CREATED state, so a second payment attempt on the same Order needs a distinct id.

Use `{orderNumber}-{attempt}` (e.g. `ORD-20260918-A1B2C3D4E5F6-2`). Assert the result is ≤ 63 chars and matches `/^[A-Za-z0-9_-]+$/` before sending, and fail loudly with a dedicated error code if it ever does not. Cap attempts per order (suggest 5) with a dedicated error code.

**Handle the specific race PhonePe warns about:** if `/checkout/v2/pay` returns `BAD_REQUEST` because the `merchantOrderId` you sent already exists in a non-CREATED state (this can happen if a previous attempt's response was lost but the call actually landed, or under concurrent initiate calls), do not retry the same identifier — atomically allocate the *next* attempt number for that Order and create a new Payment document with the new `merchantOrderId` instead. Use the `payment_order_attempt_unique` index to make the attempt-number allocation itself race-safe (increment-and-catch-duplicate, same pattern Orders uses for order-number collisions).

This also means: given any `merchantOrderId` arriving on a webhook, you can recover the Order by exact lookup on the `payments` collection. Do not parse the string to derive the order number.

---

## 7. Endpoints to implement

Two customer-facing routes plus the webhook. **No refund routes.** Follow the repo's Swagger decorator conventions (`@ApiTags`, `@ApiHeader`, response decorators) and remember `ResponseInterceptor` wraps everything in `{ success, timestamp, data }` — your DTOs describe the inner value.

### `POST /payments/phonepe/initiate`

- `@Public()`, because guest checkout must work. Authorization is the **order access token**, exactly as Orders does it — call the existing scoped Order lookup (section 4), do not re-implement it.
- Headers: `X-Order-Access-Token` required. Optional Firebase bearer is verified by the global guard and may be used for audit only.
- Body: `{ orderNumber: string }` only. No amount, no currency, no redirect URL from the client. Validate `orderNumber` with a strict pattern.
- Behaviour:
  1. Load the Order inside the token scope via the reused Order lookup; 404 `ORDER_NOT_FOUND` if absent or out of scope.
  2. Reject with 422 `PAYMENT_METHOD_NOT_SUPPORTED` unless `Order.payment.method === PaymentMethod.UPI`.
  3. Reject if `Order.payment.status === PaymentStatus.PAID` (409 `PAYMENT_ALREADY_COMPLETED`), or if `Order.status` is a terminal state per `OrderStatus` (`cancelled`/`failed`/`delivered`/`returned`/`refunded`) (409 `ORDER_NOT_PAYABLE`).
  4. **Idempotent at the active-attempt level:** if a `PENDING` attempt exists for this Order and has not passed its `expireAt`, return that same attempt's `merchantOrderId`/`tokenUrl` data instead of creating a new one. Only mint a new attempt when the previous one is terminal (`COMPLETED` is unreachable here because step 3 already rejected paid orders) or `EXPIRED`.
  5. Validate `Order.pricing.grandTotal` is an integer ≥ 100.
  6. Create the Payment document in state `CREATED`, then call `/checkout/v2/pay`, then move it to `PENDING` and persist `phonepeOrderId`, `expireAt` immediately (section 3). If the call fails, leave the attempt recoverable — do not leave a dangling `CREATED` row with no explanation; a retry of `initiate` should be able to pick it up or supersede it per the `BAD_REQUEST` handling in section 6.
  7. `metaInfo` may carry the order number and a channel tag in `udf1`/`udf2`. Never put phone numbers, emails, addresses, or tokens in `metaInfo`.
- Response: `{ merchantOrderId, tokenUrl, amount, currency, expireAt, state }`. Name the field `tokenUrl` (not `redirectUrl`) so the frontend contract matches `PhonePeCheckout.transact({ tokenUrl })`.

### `GET /payments/phonepe/status/:orderNumber`

- `@Public()`, `X-Order-Access-Token` required, same scoping, same reused Order lookup.
- Returns the authoritative state. If the latest attempt is non-terminal, call the Order Status API, reconcile, and return the result. If it is already terminal, return the stored state without calling PhonePe.
- Add a light per-attempt throttle so a polling client cannot hammer PhonePe (e.g. skip the remote call if `reconciledAt` is younger than a few seconds and the state is unchanged). Implement this in the service; document it.
- Response: `{ orderNumber, state, amount, paymentMode?, transactionId?, utr?, errorCode?, failureReason?, order: { status, paymentStatus } }`.

### `POST /payments/phonepe/webhook`

- `@Public()`. Must **not** require a Firebase token or the order access token.
- Reads the **raw body** for signature verification. Verify before parsing. On failure, log a warning without echoing header values and return `401`.
- On success: insert the event (dedupe), then branch by event to decide whether a provider round-trip is actually needed before reconciling (this reduces unnecessary calls and keeps you inside the 3–5s budget):
  - `checkout.order.completed` → confirm via the Order Status API before writing a terminal state (this is the anti-tamper check in section 8, rule 2 — a webhook claiming success is never enough on its own).
  - `checkout.order.failed` → the failure payload is normally self-contained (`errorCode`/`detailedErrorCode` on the payment detail); reconcile directly from the webhook payload without an extra round-trip, *unless* the payload is missing the fields you need to record a clean failure, in which case fall back to the Order Status API.
  - Any other/unknown state in the payload → do not guess; store the event and let the sweep resolve it.
- Return `200` quickly. Any processing error still returns a 2xx after the event row is stored, because the reconcile sweep will catch up — but the row must be marked with `processingError`.
- Explicitly assert in code and tests that the handler cannot be used to change an order without a valid signature.

**No `POST /payments/phonepe/refund` and no refund status route.** See section 19.

---

## 8. Reconciliation state machine — the core of this task

Put this in one place (`PaymentService.reconcile`) and let the status endpoint, the webhook handler, and the sweep all funnel through it. Rules:

1. **Terminal is final.** Once a Payment attempt is `COMPLETED`, `FAILED`, or `EXPIRED`, no later event may change it. Webhooks arrive out of order and can be replayed.
2. **Amount must match.** If the provider reports `COMPLETED` with an amount that differs from the stored attempt amount, do **not** mark the order paid. Set the attempt to `FAILED` with a dedicated `PAYMENT_AMOUNT_MISMATCH` code, log at error level with the order number, and surface it as a support-visible condition. This is the anti-tamper check and it must have a test.
3. **Order effects happen exactly once.** On the transition into `COMPLETED`: set `Order.payment.status = PaymentStatus.PAID`, set `Order.payment.transactionId`, move `Order.status` from `OrderStatus.PENDING` to `OrderStatus.CONFIRMED`, and append a timeline entry. Guard this with a conditional update (e.g. `updateOne({ _id, 'payment.status': PaymentStatus.PENDING }, ...)`) so concurrent webhook + poll cannot double-apply it. Check `modifiedCount`.
4. **Failure does not cancel the order.** On `FAILED`, set `Order.payment.status = PaymentStatus.FAILED` and leave `Order.status = OrderStatus.PENDING` so the customer can retry. Do not auto-cancel; that is a business decision I have not made.
5. **Reuse the existing guarded status-transition mechanism if one already exists.** Check whether the current codebase (post-migration) already has a helper that validates a transition against `ORDER_STATUS_TRANSITIONS` and appends the timeline entry atomically — the archived docs note this map has no production consumer, but confirm that is still true in the code you are actually looking at. If it genuinely does not exist, add one: your `pending → confirmed` write is the first real transition in the system, so route it through the declared map and throw a new `INVALID_ORDER_STATUS_TRANSITION` error when it is violated. Either way, do not expand this into a general status-mutation API — that is out of scope.
6. **Expiry.** An attempt past `expireAt` that is still pending and that PhonePe reports as `PENDING` becomes `EXPIRED` locally. The Order stays payable (a new attempt can be initiated).

### Reconciliation sweep

Implement `PaymentService.reconcilePendingAttempts(olderThanMs, limit)`:

- Finds attempts in `PENDING` older than a threshold (default 5 minutes), capped (default 50), oldest first.
- Calls the status API for each, funnels through `reconcile`, tolerates individual failures without aborting the batch.
- **Do not add a scheduler dependency.** Expose it as a service method, and document exactly how to run it (a protected internal route, a CLI entry, or `@nestjs/schedule` in a follow-up). Say plainly in the docs that until it is scheduled, the webhook and the polling endpoint are the only reconciliation paths.

---

## 9. PhonePe client layer

### `PhonePeTokenService`

- In-memory cached OAuth token, refreshed ~2 minutes before `expires_at` (epoch **seconds** → milliseconds).
- Single-flight: concurrent callers during a refresh share one in-flight promise.
- `invalidate()` so a `401` from any API forces re-auth.
- Never log the token, the client secret, or the full auth response.
- Note in a comment that the cache is per-process and that a multi-instance deployment simply mints one token per pod.

### `PhonePeClientService`

- The only file in the codebase that knows a PhonePe URL. Two methods: `createPayment`, `getOrderStatus`. (No `createRefund`/`getRefundStatus` — refunds are out of scope, section 19.)
- Attaches `Authorization: O-Bearer <token>` in one place.
- On `401`, invalidate the token and retry **exactly once**.
- Explicit timeouts via `AbortSignal.timeout(...)`. Distinguish them from other failures.
- Map provider `4xx` to an `ApplicationException` carrying the provider `code`/`message` (these mean *our* request was wrong); map `5xx`, timeouts, and network errors to a distinct retryable error code. Never leak a provider stack trace or raw error body to the client.
- Log every outbound call with method, endpoint, `merchantOrderId`, status, and duration — and **never** the auth header, the client secret, or full card/UPI instrument details.

---

## 10. Configuration

Add to `src/config/configuration.ts` and the Joi schema in `src/config/validation.ts`, matching the existing style, and update `.env.example`:

| Variable | Required | Validation | Purpose |
| --- | --- | --- | --- |
| `PHONEPE_ENV` | Yes | `sandbox` \| `production` | Selects base URLs |
| `PHONEPE_CLIENT_ID` | Yes | non-empty string | Credential |
| `PHONEPE_CLIENT_SECRET` | Yes | non-empty string | Credential |
| `PHONEPE_CLIENT_VERSION` | Yes | string, default `1` | Credential |
| `PHONEPE_WEBHOOK_AUTH_MODE` | Yes | `sha` \| `hmac`, default `sha` | Webhook verification mode |
| `PHONEPE_WEBHOOK_USERNAME` | When mode is `sha` | string | Webhook credential |
| `PHONEPE_WEBHOOK_PASSWORD` | When mode is `sha` | string, min length | Webhook credential |
| `PHONEPE_WEBHOOK_SECRET` | When mode is `hmac` | string | HMAC key |
| `PHONEPE_REDIRECT_URL_BASE` | Yes | absolute https URL (http allowed when `NODE_ENV=development`) | Base for `merchantUrls.redirectUrl` |
| `PHONEPE_PAYMENT_EXPIRY_SECONDS` | No | integer 300–3600, default 900 | `expireAfter` |
| `PHONEPE_HTTP_TIMEOUT_MS` | No | positive integer, default 15000 | Outbound timeout |

Use Joi conditional validation so the right webhook credentials are required for the selected mode — a misconfigured webhook must fail at startup, not at 2am on a live payment.

---

## 11. Raw body for the webhook

The signature is computed over the exact bytes PhonePe sent. Parsing then re-serialising will never match.

- Enable raw-body capture for the webhook route using whichever mechanism is **least invasive to the existing bootstrap** — either `NestFactory.create(AppModule, { rawBody: true })` (giving `RawBodyRequest<Request>.rawBody`) globally, or a `bodyParser.json({ verify })` scoped only to the webhook path, whichever preserves current Helmet/compression/CORS/validation-pipe behavior on every other route with the smallest change. Pick one, implement it, and confirm existing tests still pass — this is an implementation detail, not something to deliberate over at length.
- Set a sane body-size limit on the webhook route.

---

## 12. Order module changes (keep them minimal and additive)

1. **No enum changes.** `PaymentMethod`, `PaymentStatus`, and `OrderStatus` stay exactly as declared in section 0. Do not add `phonepe` anywhere; `PaymentMethod.UPI` is the trigger for this whole feature.
2. **`Order.payment`** — add the fields needed to link the attempt: `merchantOrderId` (the currently-active or last attempt's id) and `paidAt`. Keep `transactionId` internal (it already exists in the schema per the archived docs — confirm it's still there). Extend `OrderMapper` to expose only what a customer legitimately needs (`method`, `status`, and optionally `paidAt`), and **keep `transactionId`, `merchantOrderId`, and any provider snapshot out of API responses** — the mapper is an allowlist and must stay one. Add a mapper test asserting the new internal fields are not emitted.
3. **A guarded transition helper** — reuse or add, as described in section 8, rule 5.
4. **Do not** change guest token derivation, idempotency, fingerprinting, variant-first snapshot pricing, shipping/discount policy, or existing error codes. Payments never recomputes anything Orders already computed.
5. If the Orders module needs to expose a new method for Payments to use, add it to `OrderService`/`OrderRepository` with tests, rather than letting Payments mutate the Order model directly from its own `forFeature` registration.

---

## 13. Error codes

Add to the shared error-code vocabulary, following the existing naming style, and use `ApplicationException` with explicit statuses:

| Status | Code | Condition |
| --- | --- | --- |
| 401 | `HTTP_401` (existing) | Missing/malformed `X-Order-Access-Token` |
| 401 | `WEBHOOK_SIGNATURE_INVALID` | Webhook verification failed |
| 404 | `ORDER_NOT_FOUND` (existing) | Order absent or out of scope |
| 404 | `PAYMENT_NOT_FOUND` | No attempt for that order |
| 409 | `PAYMENT_ALREADY_COMPLETED` | Order already paid |
| 409 | `ORDER_NOT_PAYABLE` | Order in a terminal/non-payable state |
| 409 | `PAYMENT_ATTEMPT_LIMIT_REACHED` | Attempt cap hit |
| 409 | `INVALID_ORDER_STATUS_TRANSITION` | Guarded transition refused |
| 422 | `PAYMENT_METHOD_NOT_SUPPORTED` | Order is not `PaymentMethod.UPI` |
| 422 | `INVALID_PAYMENT_AMOUNT` | `grandTotal` not an integer ≥ 100 |
| 422 | `PAYMENT_AMOUNT_MISMATCH` | Provider amount ≠ stored amount |
| 502 | `PAYMENT_PROVIDER_ERROR` | Provider 5xx / network failure |
| 504 | `PAYMENT_PROVIDER_TIMEOUT` | Outbound timeout |

Customer-facing messages must be plain and must never contain provider internals, credentials, or stack traces.

---

## 14. Security requirements

- Constant-time comparison (`crypto.timingSafeEqual`) for every signature/hash check, with a length guard before it.
- Never log: client secret, OAuth token, webhook secret/password, signature headers, `X-Order-Access-Token`, or full instrument details. Log `merchantOrderId`, `orderNumber`, state, and provider error codes.
- The webhook endpoint must be safe to expose publicly: unsigned requests change nothing, and a valid signature on a `merchantOrderId` we do not know is logged and ignored rather than erroring loudly.
- Guest token scope is enforced by the **database query** (order number + `accessTokenHash`), via the reused Order lookup — never by comparing values in application code after an unscoped read.
- Amount, currency, and order identity always come from MongoDB.
- Document the PhonePe inbound IP ranges for whitelisting, but never make IP the only authentication.
- Add a short threat note to the docs covering what an attacker who holds a leaked `X-Order-Access-Token` can and cannot do with these new endpoints (they can trigger a payment attempt on that order; they cannot change the amount, redirect funds elsewhere, or forge a completed state without a valid provider signature/status confirmation).

---

## 15. Tests

Colocated `*.spec.ts` under `src`, matching existing patterns (mocked models/repositories; no live network, no real MongoDB in unit tests). Mock `fetch`.

Minimum coverage:

**Token service** — caches; refreshes before expiry; single-flight under concurrency; `invalidate()` forces re-auth.

**Client service** — sends `O-Bearer`; form-encodes the auth request; retries once and only once on 401; maps 4xx / 5xx / timeout to distinct error codes; never includes credentials in thrown errors.

**Signature service** — valid SHA accepted; valid SHA with `SHA256 ` prefix accepted; wrong password rejected; valid HMAC accepted; body mutated by one byte rejected; missing headers rejected; empty body rejected.

**Payment service** — happy path creates one attempt and returns a tokenUrl; a second initiate while pending returns the same attempt (idempotent-at-active-attempt behavior); attempt cap enforced; `cod`/`partial_cod` order rejected with `PAYMENT_METHOD_NOT_SUPPORTED`; already-paid order rejected; terminal-status order rejected; `grandTotal` below 100 rejected; `merchantOrderId` format/length asserted; a `BAD_REQUEST` from `/pay` claiming the id already exists correctly allocates and uses the next attempt number instead of retrying blindly.

**Reconcile** — `PENDING → COMPLETED` sets order paid + `confirmed` + timeline exactly once; a replayed completion is a no-op; a `FAILED` event after `COMPLETED` does not downgrade; amount mismatch fails the attempt and never marks the order paid; expiry handling; concurrent webhook + poll apply order effects once (assert the conditional update guard); a `checkout.order.failed` webhook with a complete payload reconciles without calling the Order Status API, while an incomplete one does call it.

**Webhook controller** — invalid signature returns 401 and writes nothing; valid `completed` event triggers a status-API confirmation before writing terminal state; valid `failed` event with a complete payload does not call the status API; the identical event delivered twice is processed once (simulate Mongo `11000`); an unknown `merchantOrderId` returns 2xx without throwing; the handler returns a 2xx even when downstream processing throws, with `processingError` recorded.

**Order module regressions** — existing Order specs still pass, including the variant-first ones from the migration; mapper does not leak `transactionId` / `merchantOrderId`; the transition helper rejects an illegal transition.

Add an E2E test only if it can run without live credentials and without a real MongoDB beyond what `test/` already assumes.

---

## 16. Execution plan and checkpoints

Work in this order. **Stop and report at each checkpoint before continuing.**

**Phase 0 — Recon (no code).** Read everything in section 1, including both migration docs. Report: confirmation that the live Order contract matches `ORDER_CHECKOUT_MIGRATION.md` (variant-first items, persistent variant `_id`, rupee catalog price / paise Order money, configured shipping+discount folded into `grandTotal`), how the global guard and envelopes actually work, which Order lookup method Payments should reuse for guest-token scoping, whether `ORDER_STATUS_TRANSITIONS` already has a consumer post-migration, and every contradiction you found with this brief. **Checkpoint: wait for my go-ahead.**

**Phase 1 — Foundations.** Config + Joi + `.env.example`, enums, constants, interfaces, schemas, repositories, raw-body wiring. Build and lint clean, existing tests green. **Checkpoint.**

**Phase 2 — Provider layer.** Token service, client service, signature service, plus their tests. **Checkpoint.**

**Phase 3 — Orchestration.** `PaymentService` (initiate, status, reconcile, sweep), Order transition helper (reuse-or-add per section 8 rule 5), Order module changes, tests. **Checkpoint.**

**Phase 4 — HTTP surface.** Controllers, DTOs, mappers, Swagger, controller tests. **Checkpoint.**

**Phase 5 — Documentation and handover.** See section 17.

At every checkpoint report: files added/changed, decisions made and why, anything you could not verify, and the exact commands you ran with their results.

---

## 17. Questions you must ask before implementing (do not guess)

1. **Failed payment** — should the Order stay `pending` and retryable (my assumption in section 8, rule 4), or is there a case where it should move to `failed`?
2. **Attempt cap** — is 5 right?
3. **Sweep trigger** — internal route, CLI script, or add `@nestjs/schedule` in a follow-up PR?
4. **Webhook HMAC** — do you have a real sandbox webhook sample to confirm the HMAC scheme, or should SHA be the only supported mode for now?
5. **`partial_cod` orders** — confirmed out of scope for this feature (only `PaymentMethod.UPI` is payable through PhonePe)? Say so explicitly if that is wrong.

---

## 18. Definition of done

- [ ] `npm run build`, `npm run lint`, `npm test -- --runInBand`, and `npm run test:e2e` all pass.
- [ ] No new runtime dependency (or one explicitly approved by me).
- [ ] `OrderStatus`, `PaymentMethod`, and `PaymentStatus` are byte-for-byte unchanged from section 0.
- [ ] Every existing route behaves identically; existing specs untouched except where a contract genuinely changed, and any such change is called out.
- [ ] A payment cannot be marked paid without a provider-confirmed `COMPLETED` **and** a matching amount.
- [ ] Order effects are provably applied at most once under concurrent webhook + poll.
- [ ] An unsigned or tampered webhook changes nothing and is logged.
- [ ] No secret, token, or signature header appears in any log line.
- [ ] No refund route, refund schema, or refund service exists anywhere in this diff.
- [ ] Index declarations are named in the repo's style, and the docs state they must be provisioned manually in production (`autoIndex` is development-only).
- [ ] Swagger at `/docs` documents both new customer-facing routes, including the header requirements, and the response DTOs describe the inner value rather than the envelope.
- [ ] `.env.example` is updated and startup fails fast on missing/invalid PhonePe configuration.
- [ ] **`PAYMENT_MODULE.md`** is written in the same depth and tone as `ORDER_MODULE.md`/`ORDER_CHECKOUT_MIGRATION.md`, covering:
  - Payment collection schema and every index
  - Webhook-event collection schema and its dedupe/TTL story
  - `merchantOrderId` strategy, including the attempt-collision race and its fix
  - OAuth token lifecycle (cache, refresh window, single-flight, invalidate-on-401)
  - Webhook verification: SHA vs HMAC, exact algorithms, header names
  - The complete reconciliation state machine and every rule from section 8
  - Sequence diagrams for initiate → pay → webhook, and for the sweep fallback
  - A retry/attempt timeline example (attempt 1 expires → attempt 2 created → completes)
  - A failure matrix: webhook lost, Order Status API timeout, duplicate webhook delivery, amount mismatch, `BAD_REQUEST` on reused `merchantOrderId`
  - Env variable table
  - Error-code inventory
  - Security boundaries, including the leaked-guest-token threat note
  - Sandbox testing guide, including how to register the webhook and tunnel it locally
  - A go-live checklist and an index-provisioning checklist
  - An explicit "implemented gaps to keep visible" section, in the same style as the migration doc's checklists
- [ ] `README.md` updated: Orders/Payments module description, tech-stack row if applicable, env table, index inventory, and the project-status checkboxes for the payment items.
- [ ] A final report listing every assumption you made, everything you could not verify, and what a reviewer should test manually in the PhonePe sandbox before this goes live.

---

## 19. Out of scope

**Refunds, in full** — no refund route, no refund service, no refund schema, no `pg.refund.*` webhook handling. `PaymentStatus.REFUNDED` remains a reserved, unused enum value; nothing in this task ever sets it. If a refund capability is needed later, it belongs to the separate admin/dashboard server, not here.

Also out of scope: any admin authentication or role guard (there is no admin surface on this server at all); Order cancellation, shipping, or a general status-mutation API beyond the one guarded `pending → confirmed` transition this feature needs; inventory reservation; notifications; Autopay/subscriptions, payment links, or the mobile SDK flows; caching providers; frontend code of any kind; a separate payment microservice. Fixing pre-existing repo issues you find along the way (e.g. hardcoded CORS origins, throttler guard not registered, `FRONTEND_URL` ignored by the origins loader) — **report them, do not fix them** unless I ask.