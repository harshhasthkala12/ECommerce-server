# Ecommerce Backend

> Current checkout uses `variantSku` and integer INR rupees. PhonePe converts the persisted online amount to paise once: the full total for UPI or 30% for partial COD. See the authoritative [payment guide](docs/payments/PAYMENT_MODULE.md) and [go-live/manual verification checklist](docs/payments/PHONEPE_GO_LIVE_GUIDE.md). Historical checkout migration notes do not override the live DTOs/pricing.

Production-oriented NestJS API for a public ecommerce catalog, hierarchical categories, guest and authenticated checkout, Firebase-backed customer identity, wishlists, order lookup, PhonePe checkout with durable reconciliation, and database health monitoring.

> [!IMPORTANT]
> This document describes the repository as implemented. Product, Category, Health, and guest Order APIs remain public. Customer and Wishlist APIs require a verified Firebase ID token. Guest order access continues to use its independent `X-Order-Access-Token` scope.

## 1. Project Overview

This service exposes active products and category trees, validates checkout requests against authoritative MongoDB product data, stores immutable order snapshots, lets guests retrieve orders within an access-token scope, and lets Firebase-authenticated customers manage their minimal profile, order history, and wishlist.

NestJS provides module boundaries, dependency injection, DTO-based validation, global request/response concerns, and generated OpenAPI documentation. Mongoose provides the persistence model and explicit query indexes. The code follows a layered flow: controller → service → repository/model → MongoDB, with mappers where response shaping is required.

```mermaid
flowchart TD
    Web[Customer website, e.g. Next.js] -->|HTTPS JSON| API[NestJS API]
    Web -->|Client-owned cart| Cart[Browser localStorage]
    Cart -->|Variant SKUs, quantities| API
    API --> Catalog[Product and Category modules]
    API --> Checkout[Orders module]
    API --> Auth[Firebase Auth module]
    API --> Customers[Authenticated Customers module]
    API --> Wishlist[Authenticated Wishlist module]
    Catalog --> Mongo[(MongoDB)]
    Checkout --> Mongo
    API --> Payments[PhonePe Payments module]
    Payments --> Checkout
    Payments --> Mongo
    Payments --> PhonePe[PhonePe provider]
    Customers --> Mongo
    Wishlist --> Mongo
    API --> Docs[Swagger UI at /docs]
    API --> Health[Health endpoint]
    Firebase[Firebase Phone Auth + Storage] --> Auth
    Admin[Admin backend - future project] -. future .-> API
```

Current boundaries:

- Guest checkout is supported.
- There is no backend Cart module. The customer website is expected to keep the cart in browser `localStorage` and submit identifiers and quantities at checkout.
- The Next.js frontend performs Firebase Phone SMS OTP authentication. The backend verifies Firebase ID tokens only; it has no login/OTP/SMS endpoint.
- The Product and Category modules expose catalog reads only; no creation or administration endpoints exist.
- Orders exposes COD, partial COD and UPI. UPI is full online payment implemented using PhonePe; partial COD charges 30% through PhonePe and leaves 70% for delivery. The Payments module exposes guest-authorized initiation/status and authenticated callbacks, with internal durable recovery. Refunds are manual through the PhonePe Merchant Dashboard.
- Firebase Admin Auth and Storage are initialized once and exported from the isolated Auth module.
- A separate admin backend is future work.

## 2. Tech Stack

| Technology                      | Repository use                                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Node.js 22                      | Docker build/runtime base and server runtime                                                                       |
| TypeScript 5                    | Strict application language targeting ES2023 with NodeNext modules                                                 |
| NestJS 11                       | Modules, controllers, services, dependency injection, lifecycle, pipes, filters, and interceptors                  |
| Express platform adapter        | HTTP server used by NestJS                                                                                         |
| MongoDB                         | Persistent product, category, order, and customer data store                                                       |
| Mongoose 9 / `@nestjs/mongoose` | Schemas, models, indexes, queries, embedded documents, and connection management                                   |
| Firebase Admin SDK              | Firebase ID-token verification and reusable Cloud Storage bucket access                                            |
| `@nestjs/config`                | Global, cached environment configuration                                                                           |
| Joi                             | Startup environment validation and defaults                                                                        |
| Swagger / OpenAPI               | Interactive documentation at `/docs`                                                                               |
| `class-validator`               | DTO, path parameter, and query validation                                                                          |
| `class-transformer`             | Query coercion and request normalization                                                                           |
| Helmet                          | HTTP security headers                                                                                              |
| Compression                     | HTTP response compression                                                                                          |
| CORS                            | Credential-aware hardcoded `frontendOrigins` allowlist in configuration.ts; `FRONTEND_URL` is validated separately |
| `@nestjs/throttler`             | Global throttler configuration: 100 requests per 60 seconds                                                        |
| RxJS                            | Request logging and response-envelope interceptors                                                                 |
| Node `crypto`                   | HMAC access-token derivation, SHA-256 hashes, timing-safe comparison, fingerprints, and order-number entropy       |
| Jest / ts-jest                  | Unit, schema, controller-contract, and utility tests                                                               |
| Supertest                       | HTTP controller and end-to-end tests                                                                               |
| ESLint / Prettier               | Static analysis and formatting                                                                                     |
| Docker                          | Multi-stage production image running as the non-root `node` user                                                   |

Not installed or implemented: JWT, Passport, Nodemailer, a payment SDK, or Redis/cache storage. `product-cache.constant.ts` defines cache keys and a TTL, but no cache provider consumes them.

## 3. Folder Structure

```text
.
├── src/
│   ├── common/
│   │   ├── constants/       # Shared enums/constants and response/error vocabulary
│   │   ├── decorators/      # Public, roles, and current-user metadata/helpers
│   │   ├── exceptions/      # Domain-aware HTTP exception type
│   │   ├── filters/         # Global error response normalization
│   │   ├── guards/          # Placeholder only; no auth guard exists
│   │   ├── interceptors/    # Request logging and success envelopes
│   │   └── pipes/           # Global DTO and identifier validation
│   ├── config/              # Typed configuration mapping and Joi env validation
│   ├── database/            # Mongoose bootstrap, lifecycle, and health checks
│   ├── modules/
│   │   ├── auth/            # Firebase Admin, guard, identity, decorator, Storage
│   │   ├── category/        # Category reads, hierarchy, subtree product lookup
│   │   ├── customers/       # Authenticated minimal profile and linked orders
│   │   ├── health/          # Application/database health endpoint
│   │   ├── orders/          # Guest checkout, snapshots, idempotency, access scopes
│   │   ├── payments/        # PhonePe provider, orchestration, callbacks and maintenance
│   │   ├── product/         # Public searchable/filterable product catalog
│   │   └── wishlist/        # Authenticated customer product references
│   ├── shared/
│   │   ├── dto/             # Generic API and pagination DTOs
│   │   ├── helpers/         # Date, pagination, search, and sort helpers
│   │   ├── interfaces/      # Generic success-envelope interface
│   │   ├── repositories/    # Reusable Mongoose CRUD base repository
│   │   └── utils/           # Masking, slugs, and order-number generation
│   ├── app.module.ts        # Composition root and global providers
│   └── main.ts              # HTTP bootstrap, middleware, CORS, and Swagger
├── test/                    # End-to-end Jest configuration and health test
├── Dockerfile               # Multi-stage Node 22 Alpine image
├── .env.example             # Complete environment template
├── eslint.config.mjs        # ESLint configuration
├── nest-cli.json            # Nest compiler configuration
├── package.json             # Dependencies and scripts
└── tsconfig*.json           # Strict TypeScript build configuration
```

Folder ownership rules:

| Folder              | Belongs here                                                                            | Does not belong here                                     |
| ------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `common`            | Cross-cutting HTTP primitives used by multiple modules                                  | Product/order-specific business rules                    |
| `config`            | Environment parsing, validation, typed config shape                                     | Database queries or feature behavior                     |
| `database`          | Connection configuration, lifecycle, and connectivity health                            | Feature schemas or repositories                          |
| `modules/<feature>` | A feature's controller, DTOs, service, repository, schema, mapper, constants, and tests | Unrelated feature logic or generic helpers               |
| `shared`            | Framework-agnostic reusable helpers and base abstractions                               | HTTP routes or feature orchestration                     |
| `test`              | Application-level end-to-end tests and E2E Jest config                                  | Unit tests, which are colocated under `src/**/*.spec.ts` |

## 4. Module Documentation

### Product Module

Purpose: serve the public, active product catalog.

- `ProductController` exposes five public GET routes with cache-control headers.
- `ProductService` handles pagination and not-found behavior.
- `ProductRepository` applies public projections, active-status filtering, full-text search, filters, sorting, related-product selection, and count queries.
- `ProductSchema` owns the product catalog model and embedded image, variant, attribute, customization, SEO, and rating documents.
- DTOs validate slugs, pagination, price ranges, rating, availability, sort mode, and curated-list limits.
- `stockReference` and `status` are excluded from public projections. Variant stock references are also not returned.
- Repository list/count operations run concurrently. Related products are selected by shared category or tags after one source-product lookup.
- The module exports its service and repository; Category uses the service for subtree product listings, while Orders independently registers the Product model for checkout validation.
- Status: implemented for public reads. No write/admin routes and no active cache provider.

### Category Module

Purpose: serve active categories, category hierarchy, children, and products across a category subtree.

- `CategoryController` exposes five public GET routes.
- `CategoryService` builds the tree in memory in linear passes and delegates subtree product retrieval to `ProductService`.
- `CategoryRepository` projects the public category shape and queries direct children or active subtree IDs.
- `CategorySchema` stores parent/ancestor hierarchy, level, SEO, one image, active state, and `productCount`.
- `isActive` is used for filtering but intentionally omitted from public category responses.
- `productCount` is a persisted non-negative counter. This repository does not contain the aggregation/update job that maintains it.
- Status: implemented for public reads. No category write/admin routes.

### Orders Module

Guest checkout uses variantSku, persisted integer-rupee snapshots, the existing shipping rule and signed discount quotes. OrderController exposes create, validate-discount and guest-scoped list/detail. OrderAccessService derives and validates independent 43-character guest bearer tokens; OrderRepository handles authorized/idempotent lookups and unique replay protection. An optional valid Firebase token links a Customer without replacing guest authorization. OrderMapper hides identity, hashes, metadata and payment transaction details, preserving legacy saved-item response compatibility.

The module exports methods for authorized payment lookup and guarded PhonePe attempt/completion/failure effects. A conditional completion confirms an Order, records `paid` for UPI or `partially_paid` for partial COD, saves internal transactionId/paidAt and appends one timeline entry.

### Payments Module

PhonePeClientService alone owns provider URLs and uses native fetch; internal TokenService caches Client Credentials OAuth per process with early single-flight refresh. PaymentService reads the saved Order amount, reuses active attempts and shares canonical reconciliation across status, webhook and sweep. Payment/WebhookEvent repositories provide unique reservations, compare-and-set updates, durable markers and receipt leases. SignatureService defaults to SHA; HMAC remains opt-in and unverified. Controllers expose only initiation/status and signed callbacks; the reserved admin controller has no routes.

PaymentOperationsService and the one-shot runner support private external maintenance without a scheduler or public maintenance endpoint. See [architecture, schemas, OAuth, security and operations](docs/payments/PAYMENT_MODULE.md), [rollout and verification](docs/payments/PHONEPE_GO_LIVE_GUIDE.md), and the [generated payment OpenAPI reference](docs/payments/PHONEPE_SWAGGER_REFERENCE.json). Refunds are manual in the Merchant Dashboard and never synchronized automatically.

### Auth Module

Purpose: isolate Firebase Admin infrastructure and authenticate requests.

- Initializes the default Firebase Admin app once from the existing Config service.
- Exports Firebase Auth, the configured Storage bucket, token verification, and reusable `FirebaseStorageService` helpers.
- `FirebaseAuthGuard` is registered globally. Requests marked `@Public()` remain anonymous when no bearer token is supplied; if a public request supplies one, it is verified and attached. Non-public routes require a valid token.
- Verified tokens must contain `uid` and `phone_number`. The display name becomes the initial customer name, with `Customer` as fallback.
- `AuthenticatedCustomerService` atomically finds or creates the MongoDB Customer and attaches `{ customerId, firebaseUid, phone, name }` to `request.user`.
- The backend never sends SMS and exposes no login or OTP endpoint.

### Customers Module

Purpose: expose the authenticated customer's minimal profile and linked orders.

- `CustomerController` exposes `GET/PATCH /customers/me` and `GET /customers/me/orders`.
- Controllers derive identity from `@CurrentUser()` and never accept customer IDs.
- Only `name` is mutable; `phone` is synchronized from the verified Firebase identity.
- `orders` contains only Order ObjectId references. Order history is fetched in one query, sorted newest first, and shaped by `OrderMapper`.

### Wishlist Module

Purpose: maintain one product-reference collection per authenticated customer.

- A unique `customer` index enforces one Wishlist document per customer.
- `$addToSet` prevents duplicate stored product references; duplicate add requests return `409 WISHLIST_PRODUCT_EXISTS`.
- Responses load active Products in one batched query using the existing public Product projection, so internal status and stock references remain hidden.
- GET, add, and remove routes are protected by the global Firebase guard.

### Health Module

Purpose: report process and MongoDB readiness.

- `GET /health` pings MongoDB and returns uptime, environment, timestamps, database status, and response time.
- A failed connection/ping becomes `503 DATABASE_UNAVAILABLE` through the global exception filter.
- Status: implemented and explicitly marked public.

### Database Module

- Establishes the global Mongoose connection asynchronously from `ConfigService`.
- Configures retry writes, driver timeouts, retry policy, and pool limits.
- Enables automatic index creation only in `development`.
- Logs connect/disconnect/reconnect/error events and closes cleanly on application shutdown.
- Exports the connection support, lifecycle service, and health indicator.

### Config

- `ConfigModule` is global and cached.
- Joi validates every declared environment variable at startup, applies database defaults, and rejects missing or malformed values.
- `FRONTEND_URL` is validated; the runtime CORS list is hardcoded as `frontendOrigins` in configuration.ts.
- Escaped `\n` sequences in `FIREBASE_PRIVATE_KEY` become real newlines.
- Configuration currently has no separate feature module.

### Common and Shared Infrastructure

- `GlobalValidationPipe`: transforms inputs, enables implicit conversion, removes no unknown values silently, and rejects non-whitelisted properties.
- `AllExceptionsFilter`: produces a stable error envelope and logs unexpected server errors with stack traces.
- `RequestLoggingInterceptor`: logs method, URL, status, and duration after every request.
- `ResponseInterceptor`: wraps successful controller results in `{ success, timestamp, data }`.
- `ApplicationException`: carries a stable domain `errorCode` and HTTP status.
- `Public` remains common request metadata. Auth owns `CurrentUser`; role metadata remains unused because no role guard exists.
- `BaseRepository`: generic create/find/update/delete/count/exists operations; Product and Category extend it.
- Shared helpers provide pagination metadata, safe regex search construction, allowlisted sorting, UTC date operations, contact masking, slugs, and random order numbers.

## 5. Database Schemas

Top-level models use timestamps and `versionKey: false`. Live checkout uses catalog variant safe-integer INR rupee prices and preserves rupees in Order snapshots. PaymentService alone converts the saved online amount to paise for PhonePe: full `grandTotal` for UPI or exactly 30% for partial COD.

### Product (`products`)

| Field                    | Type                                      | Required / default                     | Purpose                                                                   |
| ------------------------ | ----------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------- |
| `name`                   | String                                    | Required; trimmed; max 200             | Display name and highest-weight search term                               |
| `slug`                   | String                                    | Required; lowercase/trimmed; max 220   | Unique URL identifier                                                     |
| `shortDescription`       | String                                    | Optional; max 500                      | Catalog summary and text search                                           |
| `longDescription`        | String                                    | Optional                               | Detailed copy and text search                                             |
| `category`               | ObjectId → `Category`                     | Required                               | Primary catalog category                                                  |
| `images`                 | ProductImage[]                            | Default `[]`; max 20                   | Ordered product media                                                     |
| `variants`               | ProductVariant[]                          | Default `[]`                           | SKU/option-specific data                                                  |
| `attributes`             | ProductAttribute[]                        | Default `[]`                           | Product-level selectable/descriptive attributes                           |
| `customization`          | ProductCustomization                      | Default all `false`                    | Whether text, images, or Spotify link inputs are supported                |
| `pricing`                | Number                                    | Required; integer; min 0               | Base product price                                                        |
| `stockReference`         | ObjectId → `Inventory`                    | Optional; `select: false`              | Reserved external inventory linkage; target model is not implemented here |
| `seo`                    | ProductSEO                                | Default `{ keywords: [] }`             | Search-engine metadata                                                    |
| `status`                 | `draft \| active \| inactive \| archived` | Required; default `draft`              | Publication lifecycle; only active products are public                    |
| `tags`                   | String[]                                  | Default `[]`; max 30 entries           | Classification, search, and related-product matching                      |
| `ratings`                | ProductRating                             | Default average `0`, distribution `{}` | Aggregate ratings                                                         |
| `reviewCount`            | Number                                    | Default `0`; min 0                     | Rating sort tie-breaker/count                                             |
| `isAvailable`            | Boolean                                   | Default `true`                         | Catalog filter and checkout eligibility                                   |
| `isFeatured`             | Boolean                                   | Default `false`                        | Featured collection membership                                            |
| `createdAt`, `updatedAt` | Date                                      | Automatic                              | Audit timestamps                                                          |

Embedded Product documents:

| Document             | Fields                                                                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ProductImage         | `url` required; optional `altText`; `position` default 0/min 0; lowest position is the display image                                                                                                         |
| ProductVariant       | required uppercase `sku`; required `name`; string map `attributes` default `{}`; optional min-0 `price`; optional `imageUrl`; optional hidden ObjectId `stockReference` → Inventory; `isActive` default true |
| ProductAttribute     | required `name`; required string-array `values` default `[]`                                                                                                                                                 |
| ProductCustomization | booleans `text`, `images`, `spotifyLink`, each default false                                                                                                                                                 |
| ProductSEO           | optional `title` max 70, `description` max 170, `canonicalUrl`; `keywords` default `[]`                                                                                                                      |
| ProductRating        | `average` default 0/range 0–5; numeric map `distribution` default `{}`                                                                                                                                       |

All Product embedded schemas, including variants, specify `_id: false`.

### Category (`categories`)

| Field                    | Type                          | Required / default                   | Purpose                                                                        |
| ------------------------ | ----------------------------- | ------------------------------------ | ------------------------------------------------------------------------------ |
| `name`                   | String                        | Required; trimmed; max 120           | Category display/search name                                                   |
| `slug`                   | String                        | Required; lowercase/trimmed; max 140 | Unique URL identifier                                                          |
| `description`            | String                        | Optional; max 1,000                  | Category copy and text search                                                  |
| `image`                  | CategoryImage                 | Optional                             | Single category image (`url` required when present)                            |
| `seo`                    | CategorySEO                   | Default object                       | Optional `title` max 70, optional `description` max 170, keywords default `[]` |
| `parent`                 | ObjectId → `Category` or null | Default `null`                       | Direct parent; null identifies a root                                          |
| `children`               | ObjectId[] → `Category`       | Default `[]`                         | Stored direct-child relationships used for hierarchy traversal                 |
| `level`                  | Number                        | Default `0`; min 0                   | Tree depth                                                                     |
| `productCount`           | Number                        | Default `0`; min 0                   | Precomputed listing/dashboard/card count                                       |
| `isActive`               | Boolean                       | Default `true`                       | Public visibility                                                              |
| `createdAt`, `updatedAt` | Date                          | Automatic                            | Audit timestamps                                                               |

### Order (`orders`)

| Field                    | Type            | Required / default | Purpose                                                               |
| ------------------------ | --------------- | ------------------ | --------------------------------------------------------------------- |
| `orderNumber`            | String          | Required           | Customer-facing `ORD-YYYYMMDD-<12 hex>` identifier                    |
| `accessTokenHash`        | String          | Required; hidden   | SHA-256 guest-scope credential hash                                   |
| `idempotencyKeyHash`     | String          | Required; hidden   | SHA-256 idempotency key hash                                          |
| `requestFingerprint`     | String          | Required; hidden   | Canonical request SHA-256 for replay conflict detection               |
| `customer`               | OrderCustomer   | Required           | Customer/guest identity snapshot                                      |
| `items`                  | OrderItem[]     | Required           | Immutable product/variant snapshots                                   |
| `pricing`                | OrderPricing    | Required           | Authoritative integer-rupee totals                                    |
| `shipping`               | OrderAddress    | Required           | Shipping snapshot                                                     |
| `billing`                | OrderAddress    | Required           | Explicit billing address or copied shipping snapshot                  |
| `payment`                | OrderPayment    | Required           | Method/status and INR online/COD split; transactionId, merchantOrderId and paidAt are internal |
| `status`                 | OrderStatus     | Default `pending`  | Order lifecycle state                                                 |
| `timeline`               | OrderTimeline[] | Required           | Status history; starts with pending and timestamp                     |
| `metadata`               | Mixed object    | Default `{}`       | Optional client metadata accepted by checkout                         |
| `createdAt`, `updatedAt` | Date            | Automatic          | Audit timestamps                                                      |

Embedded Order documents:

| Document      | Fields                                                                                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OrderCustomer | optional `customerId` ObjectId, `guestPhone`, `guestEmail`; required `customerName`                                                                                               |
| OrderItem     | Current writes: variantSnapshot (sku/name/price/attributes/optional imageUrl), quantity, subtotal, optional per-item customization; legacy persisted item formats remain readable |
| OrderPricing  | `currency` default/enum `INR`; required `subtotal` and `grandTotal`; `discount`, `shippingFee`,                                                                                   |
| OrderAddress  | required `fullName`, `phone`, `addressLine1`, `city`, `state`, `postalCode`, `country`; optional `email`, `addressLine2`, `landmark`                                              |
| OrderPayment  | Method cod/partial_cod/upi; status pending/partially_paid/paid/failed/refunded; onlineAmount/codAmount in INR; internal transactionId, merchantOrderId and paidAt                    |
| OrderTimeline | required status and timestamp; optional note                                                                                                                                      |

Supported order statuses are `pending`, `confirmed`, `shipped`, `delivered`, `cancelled`, `failed`, `returned`, and `refunded`. A transition map exists; guarded PhonePe service methods apply UPI/partial-COD completion transitions without adding Order mutation endpoints.

### Payment and WebhookEvent

The payments collection stores immutable attempt identifiers, saved paise, canonical state, internal provider detail and recovery markers. payment_webhook_events stores deduped authenticated receipts and owner leases. Hidden selection fields are Payment.tokenUrl/lastProviderSnapshot and WebhookEvent.payload/processingOwner; explicit response mappers hide additional internal fields. See the [complete data model and eight indexes](docs/payments/PAYMENT_MODULE.md#data-model).

### Customer (`customers`)

| Field                    | Type                 | Required / default | Purpose                                                         |
| ------------------------ | -------------------- | ------------------ | --------------------------------------------------------------- |
| `firebaseUid`            | String               | Required; trimmed  | Unique verified Firebase identity                               |
| `name`                   | String               | Required; trimmed  | Customer display name                                           |
| `phone`                  | String               | Required; trimmed  | Unique Firebase-verified phone number                           |
| `orders`                 | ObjectId[] → `Order` | Default `[]`       | References to authenticated checkouts; no duplicated order data |
| `createdAt`, `updatedAt` | Date                 | Automatic          | Audit timestamps                                                |

### Wishlist (`wishlists`)

| Field                    | Type                   | Required / default | Purpose                                            |
| ------------------------ | ---------------------- | ------------------ | -------------------------------------------------- |
| `customer`               | ObjectId → `Customer`  | Required           | Owner; uniquely indexed                            |
| `products`               | ObjectId[] → `Product` | Default `[]`       | Product references without duplicated catalog data |
| `createdAt`, `updatedAt` | Date                   | Automatic          | Audit timestamps                                   |

There is no OTP schema: Firebase owns phone OTP challenges.

## 6. API Documentation

### Common response contract

Successful controller results are globally wrapped:

```json
{
  "success": true,
  "timestamp": "2026-08-21T12:00:00.000Z",
  "data": {}
}
```

Errors are globally normalized:

```json
{
  "success": false,
  "timestamp": "2026-08-21T12:00:00.000Z",
  "path": "/products/unknown",
  "statusCode": 404,
  "message": "Product not found",
  "errorCode": "PRODUCT_NOT_FOUND"
}
```

Product, Category, Health, and Orders carry `@Public()` metadata. Public routes accept anonymous requests; a supplied Firebase bearer token is still verified so checkout can link authenticated orders. Customer and Wishlist routes require Firebase authentication.

### Health API

#### `GET /health`

- Purpose: verify process and MongoDB readiness.
- Authentication: none in the current application.
- Request: no body/query.
- Response: health object inside the global envelope.
- Errors: `503 DATABASE_UNAVAILABLE` if the connection is not ready or the ping fails.
- Example: `curl http://localhost:8080/health`

```json
{
  "success": true,
  "timestamp": "2026-08-21T12:00:00.000Z",
  "data": {
    "status": "ok",
    "uptime": 42.5,
    "timestamp": "2026-08-21T12:00:00.000Z",
    "environment": "development",
    "database": { "status": "up", "responseTimeMs": 3 }
  }
}
```

### Product API

All Product routes return active products only and set `Cache-Control: public, max-age=60, s-maxage=300`.

#### `GET /products`

- Purpose: paginated catalog search/filter/sort.
- Authentication/body: none.
- Query: `page` (1+, default 1), `limit` (1–100, default 20), `search` (max 100), `category` (ObjectId), `minPrice`, `maxPrice`, `rating` (0–5), `available` (`true|false`), `sort` (`newest|price_asc|price_desc|rating`, default `newest`).
- Response: `{ products: Product[], pagination: { page, limit, total, totalPages } }` inside the global envelope.
- Errors: `400` for invalid/unknown query input or an inverted price range.
- Example: `curl 'http://localhost:8080/products?category=66b1c191e25b504f8f123456&available=true&sort=rating&page=1&limit=20'`

#### `GET /products/featured`

- Purpose: newest featured active products.
- Query: `limit` 1–50, default 12. No body/authentication.
- Response: Product array.
- Errors: `400` for invalid/unknown query input.
- Example: `curl 'http://localhost:8080/products/featured?limit=8'`

#### `GET /products/new-arrivals`

- Purpose: newest active products.
- Query: `limit` 1–50, default 12. No body/authentication.
- Response: Product array.
- Errors: `400` for invalid/unknown query input.
- Example: `curl 'http://localhost:8080/products/new-arrivals?limit=12'`

#### `GET /products/related/:id`

- Purpose: active products sharing the source product's category or tags, ranked by rating/review count.
- Path: canonical MongoDB ObjectId `id`; query `limit` 1–50, default 12. No body/authentication.
- Response: Product array excluding the source product.
- Errors: `400` invalid ObjectId/query; `404 PRODUCT_NOT_FOUND` if the source is not active/found.
- Example: `curl 'http://localhost:8080/products/related/66b1c191e25b504f8f123456?limit=6'`

#### `GET /products/:slug`

- Purpose: fetch one active product by lowercase URL-safe slug.
- Request: slug max 220; no body/query/authentication.
- Response: one Product.
- Errors: `400` invalid slug; `404 PRODUCT_NOT_FOUND`.
- Example: `curl http://localhost:8080/products/wireless-headphones`

Representative Product response data:

```json
{
  "_id": "66b1c191e25b504f8f123456",
  "productId": "AbC123xyz0",
  "name": "Tea",
  "slug": "tea",
  "category": "66b1c191e25b504f8f123450",
  "images": [{ "url": "https://example.com/tea.jpg", "position": 0 }],
  "variants": [],
  "attributes": [],
  "customization": { "text": false, "images": false, "spotifyLink": false },
  "pricing": 10,
  "seo": { "keywords": [] },
  "tags": [],
  "ratings": { "average": 0, "distribution": {} },
  "reviewCount": 0,
  "isAvailable": true,
  "isFeatured": false,
  "createdAt": "2026-08-21T12:00:00.000Z",
  "updatedAt": "2026-08-21T12:00:00.000Z"
}
```

### Category API

Category list/tree/children/descendants/detail routes use `max-age=300, s-maxage=900`; the products route uses the Product cache header.

#### `GET /categories`

- Purpose: list active categories ordered by level then name.
- Query: optional non-negative integer `level` filters the returned categories by depth.
- Authentication/request body: none.
- Response: Category array.
- Errors: standard server/database errors.
- Example: `curl http://localhost:8080/categories`

#### `GET /categories/tree`

- Purpose: build the active category hierarchy from stored `children` relationships.
- Query: optional non-negative integer `level` makes categories at that level the roots while retaining their nested children.
- Authentication/request body: none.
- Response: root CategoryTreeNode array.
- Errors: standard server/database errors.
- Example: `curl http://localhost:8080/categories/tree`

#### `GET /categories/:slug/children`

- Purpose: list active direct children ordered by name.
- Path: category slug max 140. No body/authentication.
- Response: Category array.
- Errors: `400` invalid slug; `404 CATEGORY_NOT_FOUND`.
- Example: `curl http://localhost:8080/categories/mens-shoes/children`

#### `GET /categories/:slug/descendants`

- Purpose: list every nested active category below the named category.
- Path: category slug max 140. No body/query/authentication.
- Response: Category array ordered by name.
- Errors: `400` invalid slug; `404 CATEGORY_NOT_FOUND`.
- Example: `curl http://localhost:8080/categories/gift-for-her/descendants`

#### `GET /categories/:slug/details`

- Purpose: fetch one active category with its direct children populated one level deep.
- Path: category slug max 140. No body/query/authentication.
- Response: one Category whose child entries include name, slug, image, and level.
- Errors: `400` invalid slug; `404 CATEGORY_NOT_FOUND`.
- Example: `curl http://localhost:8080/categories/gift-for-her/details`

#### `GET /categories/:slug/products`

- Purpose: list active products whose category is the named active category or any active descendant.
- Query: all Product list queries except `category`.
- Response: paginated Product result.
- Errors: `400` invalid slug/query; `404 CATEGORY_NOT_FOUND`.
- Example: `curl 'http://localhost:8080/categories/shoes/products?available=true&sort=price_asc&page=1&limit=20'`

#### `GET /categories/:slug`

- Purpose: fetch one active category.
- Path: slug max 140. No body/query/authentication.
- Response: one Category.
- Errors: `400` invalid slug; `404 CATEGORY_NOT_FOUND`.
- Example: `curl http://localhost:8080/categories/mens-shoes`

Representative Category response data:

```json
{
  "_id": "66b1c191e25b504f8f123450",
  "name": "Shoes",
  "slug": "shoes",
  "description": "All shoes",
  "image": { "url": "https://example.com/shoes.jpg" },
  "seo": {
    "title": "Shop Shoes",
    "description": "Browse shoes",
    "keywords": ["shoes"]
  },
  "parent": null,
  "children": ["66b1c191e25b504f8f123451"],
  "level": 0,
  "productCount": 24,
  "createdAt": "2026-08-21T12:00:00.000Z",
  "updatedAt": "2026-08-21T12:00:00.000Z"
}
```

### Orders API

#### `POST /orders`

Creates/replays a guest Order. Required Idempotency-Key UUID v4; optional X-Order-Access-Token reuses a guest scope; optional valid Firebase Bearer links a Customer. Required customer, shipping and 1–100 items, each with variantSku and quantity 1–100. Optional customization, billing, paymentMethod (`cod`, `partial_cod`, or `upi`; default `cod`), metadata and existing discountCode/discountQuote. UPI is a full online payment implemented using PhonePe. Partial COD charges 30% online through PhonePe; the remaining 70% is collected on delivery. Never send client prices/totals or old productId/variantId checkout fields.

Returns HTTP 201 with the standard envelope: data.order (integer INR rupees, including `payment.onlineAmount` and `payment.codAmount`) and data.accessToken. The original `pricing.grandTotal` is never replaced by the payment split. Store the token privately for later Order/payment reads. Missing/malformed idempotency header is 400; absent/unavailable SKU and customization failures follow the live checkout errors; reuse with a different fingerprint conflicts. See the [current complete create-order example](docs/payments/PHONEPE_GO_LIVE_GUIDE.md#sandbox-verification-first-complete-payment).

#### `POST /orders/validate-discount`

Existing public signed-quote workflow; use the live Swagger DTO for discountCode, checkoutSessionId and SKU items before submitting a discounted Order. Pricing remains in rupees.

#### `GET /orders`

- Purpose: list orders in one guest access scope.
- Authentication: required `X-Order-Access-Token` header.
- Query: `page` default 1, `limit` default 20/max 100, optional status, sort `newest|oldest` default `newest`.
- Response: paginated mapped orders.
- Errors: `400` invalid query; `401` absent/malformed token.
- Example: `curl -H 'X-Order-Access-Token: <token>' 'http://localhost:8080/orders?page=1&limit=20&status=pending'`

#### `GET /orders/:orderNumber`

- Purpose: retrieve one order only when both order number and token hash match.
- Authentication: required `X-Order-Access-Token` header.
- Request: order number path; no body/query validation beyond lookup.
- Response: mapped order without the access token or internal hashes.
- Errors: `401` absent/malformed token; `404 ORDER_NOT_FOUND` for missing or out-of-scope orders.
- Example: `curl -H 'X-Order-Access-Token: <token>' http://localhost:8080/orders/ORD-20260821-A1B2C3D4E5F6`

### PhonePe Payment API

| Route                                     | Required authority                          | Success                                                                           |
| ----------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------- |
| POST /payments/phonepe/initiate           | X-Order-Access-Token; body only orderNumber | 200 data merchantOrderId/tokenUrl/selected online amount in paise/currency/expireAt/state/paymentStatus |
| GET /payments/phonepe/status/:orderNumber | X-Order-Access-Token                        | 200 data merchantOrderId/amount/currency/optional expireAt/state/paymentStatus; no checkout URL         |
| POST /payments/phonepe/webhook            | Configured SHA signature (recommended)      | 200 data.received after durable receipt; processing can defer                     |

Customer routes are Public but always require the independent guest scope, even with valid Firebase. Only the signed callback handler bypasses Firebase parsing. Invalid signatures write nothing; receipt persistence failure returns 503. The existing ResponseInterceptor supplies one success/timestamp/data envelope. No OAuth, refund, admin or public maintenance route is exposed. See [complete errors, schemas and webhook behavior](docs/payments/PAYMENT_MODULE.md#http-response-contracts-and-authentication).

### Customer API — Firebase protected

Send `Authorization: Bearer <firebase-id-token>`. The guard creates the Customer on the first verified request; no customer ID is accepted from the client.

#### `GET /customers/me`

- Purpose: return the authenticated customer's name and verified phone.
- Response: `{ name, phone }`. Errors: `401` invalid/expired/missing token; `404 CUSTOMER_NOT_FOUND`.
- Example: `curl -H 'Authorization: Bearer <firebase-id-token>' http://localhost:8080/customers/me`

#### `PATCH /customers/me`

- Purpose: update only the authenticated customer's name.
- Body: `{ "name": "Asha Rao" }`, 1–120 trimmed characters. Phone and unknown fields are rejected.
- Response: `{ name, phone }`. Errors: `400` validation; `401` token; `404 CUSTOMER_NOT_FOUND`.
- Example: `curl -X PATCH -H 'Authorization: Bearer <firebase-id-token>' -H 'Content-Type: application/json' -d '{"name":"Asha Rao"}' http://localhost:8080/customers/me`

#### `GET /customers/me/orders`

- Purpose: return Order references owned by the authenticated customer, newest first.
- Response: mapped Order array with no token hashes, idempotency hashes, or fingerprints.
- Errors: `401` token; `404 CUSTOMER_NOT_FOUND`.
- Example: `curl -H 'Authorization: Bearer <firebase-id-token>' http://localhost:8080/customers/me/orders`

```json
{
  "success": true,
  "timestamp": "2026-08-21T12:00:00.000Z",
  "data": { "name": "Asha Rao", "phone": "+919876543210" }
}
```

### Wishlist API — Firebase protected

#### `GET /wishlist`

- Purpose: get the authenticated customer's active wishlist products.
- Response: `{ products: Product[] }` using the public Product projection.
- Errors: `401` invalid/expired/missing token.
- Example: `curl -H 'Authorization: Bearer <firebase-id-token>' http://localhost:8080/wishlist`

#### `POST /wishlist/:productId`

- Purpose: add an active Product ObjectId without duplicates.
- Response: updated `{ products }`. Errors: `400` invalid ObjectId; `401` token; `404 PRODUCT_NOT_FOUND`; `409 WISHLIST_PRODUCT_EXISTS`.
- Example: `curl -X POST -H 'Authorization: Bearer <firebase-id-token>' http://localhost:8080/wishlist/66b1c191e25b504f8f123456`

#### `DELETE /wishlist/:productId`

- Purpose: remove a Product ObjectId; removal is idempotent.
- Response: updated `{ products }`. Errors: `400` invalid ObjectId; `401` token.
- Example: `curl -X DELETE -H 'Authorization: Bearer <firebase-id-token>' http://localhost:8080/wishlist/66b1c191e25b504f8f123456`

## 7. Product Workflow

```mermaid
flowchart TD
    Request[GET product endpoint] --> Validate[Validate/coerce path and query DTO]
    Validate --> Service[ProductService]
    Service --> Repo[ProductRepository]
    Repo --> Active[Force status = active]
    Active --> Filters[Apply text/category/price/rating/availability filters]
    Filters --> Query[(MongoDB indexed query + count)]
    Query --> Projection[Public projection removes status and stock references]
    Projection --> Page[Pagination or curated list]
    Page --> Envelope[Global success envelope]
```

Catalog behavior:

- Full-text search uses `name`, descriptions, tags, and variant SKU. Default search sorting uses MongoDB text score.
- Explicit sorting supports newest, base price ascending/descending, or aggregate rating with review-count tie-breaking.
- Featured and new-arrival endpoints cap `limit` at 50.
- Related products share category or at least one tag and are ranked by rating/reviews.
- Category filtering accepts one ObjectId through `/products`; internal Category subtree lookup can pass several IDs directly to `ProductService`.
- The frontend receives images with ordering/primary metadata, variants and attributes, customization capability booleans, SEO, ratings, and availability. Internal status and inventory references do not leak.
- This backend does not create products. Product creation/validation/store flow belongs to the future admin surface.

## 8. Category Workflow

```mermaid
flowchart TD
    Root[Root: parent = null, children = child IDs, level = 0]
    Root --> Child[Child: parent = root ID, children = grandchild IDs, level = 1]
    Child --> Grandchild[Grandchild: parent = child ID, children = empty, level = 2]
    Request[GET /categories/tree] --> Fetch[Fetch all active categories once]
    Fetch --> Map[Create ID to node map]
    Map --> Attach[Attach nodes from stored children IDs]
    Attach --> Response[Return roots with recursive children]
    Subtree[GET /categories/:slug/products] --> IDs[Traverse stored children breadth-first in batches]
    IDs --> Products[One paginated Product query across category IDs]
```

- `parent` records direct ownership, `children` stores direct descendants, and `level` represents depth.
- Tree construction does not perform N+1 queries: all active categories are loaded once and linked in memory.
- Descendant traversal batches each breadth level, de-duplicates IDs, and submits the complete active category set as a single `$in` Product filter.
- `productCount` is stored for category cards/listings/dashboard use and indexed with active state. No automatic count aggregation is implemented in this repository; administrative writes must keep it consistent.
- Category text indexes exist for name, description, and SEO keywords, but no public Category search endpoint currently uses `$text`.

## 9. Order Workflow

### Guest checkout

The frontend owns its cart and submits variantSku/quantities and required customization. Orders queries variants by SKU, rejects duplicate/absent/unavailable selections, stores variantSnapshot/per-item customization and uses persisted catalog safe-integer rupee prices. Shipping is 40 rupees below pre-discount subtotal 999, otherwise zero; discount resolution uses the existing server-issued signed quote. Billing defaults to shipping. Client totals/prices are rejected. PhonePe uses the persisted online split converted to paise once and never recalculates checkout pricing.

The browser initiates a UPI or partial-COD Order through the PhonePe-backed payment endpoint, opens its private checkout URL and polls authorized server status after return. A redirect alone proves nothing. Poll, signed callback and internal maintenance share one canonical reconciliation engine; valid completion atomically confirms the Order and marks it `paid` or `partially_paid` once. Unknown provider outcomes retain a reservation for recovery.

Idempotency and access:

- `Idempotency-Key` must be UUID v4.
- Without a supplied token, the order token is deterministically derived by HMAC-SHA256 from the server secret and idempotency key.
- With a supplied token, a new order joins that token's guest scope.
- Only SHA-256 token/idempotency hashes are stored, and those plus the fingerprint are hidden from normal queries.
- A canonical, recursively key-sorted JSON representation is fingerprinted. Reusing a key in the same scope with the same body returns the original order; a different body yields `409 IDEMPOTENCY_CONFLICT`.
- The unique compound index also resolves concurrent duplicate submissions; the service fetches and replays the winning record.
- `GET /orders` filters by token hash and optionally status. `GET /orders/:orderNumber` requires both token hash and order number, preventing cross-scope lookup.
- The raw access token is returned only from POST responses. It is not returned by GET and must be retained by the client.

## 10. Customer Workflow

```mermaid
flowchart TD
    Phone[Phone + SMS OTP in Next.js Firebase Client SDK] --> Token[Firebase ID token]
    Token --> Guard[FirebaseAuthGuard verifies token]
    Guard --> Identity[uid + phone_number + display name]
    Identity --> Upsert[Atomic Customer find-or-create]
    Upsert --> User[Attach CurrentUser to request]
    User --> Profile[Profile name read/update]
    User --> Orders[Referenced customer orders]
    User --> Wishlist[Dedicated Wishlist document]
```

The Customer document is deliberately minimal: Firebase UID, name, verified phone, and Order ObjectId references. Firebase remains authoritative for phone. A display name initializes the record; otherwise the default is `Customer`. The profile API can change only `name`.

Authenticated checkout obtains `customerId` exclusively from `CurrentUser`, snapshots it into Order customer metadata, and adds the Order ObjectId to `customer.orders` with `$addToSet`. Guest checkout and guest-token retrieval are unchanged.

## 11. Authentication

Firebase Phone Authentication is implemented as token verification only:

1. Next.js uses Firebase Client SDK to send SMS, verify OTP, and obtain an ID token.
2. It sends `Authorization: Bearer <firebase-id-token>` to protected APIs.
3. `FirebaseAuthGuard` calls Firebase Admin `verifyIdToken(token, true)`, including revoked-token checking.
4. The guard requires `phone_number`, finds or creates the Customer, and attaches `CurrentUser`.

There are intentionally no backend login, OTP, or SMS endpoints and no JWT/Passport implementation. Firebase ID tokens and guest `X-Order-Access-Token` credentials are separate systems. Product, Category, Health, and anonymous checkout remain public.

## 12. Request Lifecycle

```mermaid
flowchart LR
    Client --> Helmet[Helmet + compression + CORS]
    Helmet --> Controller
    Controller --> Validation[GlobalValidationPipe]
    Validation --> Service
    Service --> Repository[Repository / Mongoose model]
    Repository --> Mongo[(MongoDB)]
    Mongo --> Mapper[Mapper/projection when applicable]
    Mapper --> Success[ResponseInterceptor]
    Success --> Client
    Controller -. error .-> Filter[AllExceptionsFilter]
    Service -. error .-> Filter
    Repository -. error .-> Filter
    Filter --> Client
    Controller --> Logger[RequestLoggingInterceptor]
```

1. Express receives the request after Helmet, compression, and credential-aware CORS middleware.
2. The global validation pipe transforms DTOs/query values, enables implicit conversion, allows only decorated fields, and rejects unknown fields.
3. The controller extracts validated body, path, query, and headers and delegates orchestration.
4. Services enforce business rules and call repositories or injected Mongoose models.
5. Repositories apply filters, projections, indexes/sorts, pagination, and lean reads.
6. Feature mappers shape Orders and Customers; Product and Category rely on explicit public projections.
7. Successful output is wrapped by `ResponseInterceptor`.
8. `ApplicationException`, Nest HTTP errors, validation errors, and unexpected exceptions are normalized by `AllExceptionsFilter`. Unexpected exceptions are logged with a stack trace; clients receive a generic internal error.
9. `RequestLoggingInterceptor` logs method, original URL, status, and elapsed milliseconds after completion.

No global URL prefix is configured, so paths begin directly with `/products`, `/orders`, and so on.

## 13. Environment Variables

Copy `.env.example` to `.env`. Joi validation runs before application startup.

| Variable                                               | Required     | Default / example                                                   | Purpose                                                                       |
| ------------------------------------------------------ | ------------ | ------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `PORT`                                                 | Yes          | `8080`                                                              | HTTP listen port                                                              |
| `NODE_ENV`                                             | Yes          | `development`                                                       | Must be `development`, `test`, or `production`; controls Mongoose `autoIndex` |
| `MONGODB_URI`                                          | Yes          | `mongodb+srv://username:password@cluster.example.mongodb.net/store` | MongoDB connection URI                                                        |
| `MONGODB_CONNECT_TIMEOUT_MS`                           | No           | `10000`                                                             | Initial connection timeout                                                    |
| `MONGODB_SOCKET_TIMEOUT_MS`                            | No           | `45000`                                                             | Socket inactivity timeout                                                     |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS`                  | No           | `10000`                                                             | MongoDB server selection timeout                                              |
| `MONGODB_RETRY_ATTEMPTS`                               | No           | `5`                                                                 | Nest Mongoose connection retry count; may be `0`                              |
| `MONGODB_RETRY_DELAY_MS`                               | No           | `2000`                                                              | Delay between connection retries                                              |
| `MONGODB_MIN_POOL_SIZE`                                | No           | `0`                                                                 | Minimum MongoDB connection pool size                                          |
| `MONGODB_MAX_POOL_SIZE`                                | No           | `10`                                                                | Maximum MongoDB connection pool size                                          |
| `MONGODB_MAX_IDLE_TIME_MS`                             | No           | `60000`                                                             | Maximum pooled connection idle time                                           |
| `MONGODB_WAIT_QUEUE_TIMEOUT_MS`                        | No           | `5000`                                                              | Maximum wait for a pooled connection                                          |
| `FRONTEND_URL`                                         | Yes          | `http://localhost:3000`                                             | Validated setting; actual CORS list is hardcoded in configuration.ts          |
| `ORDER_ACCESS_SECRET`                                  | Yes          | At least 32 random characters                                       | HMAC secret used to derive guest order access tokens                          |
| `FIREBASE_PROJECT_ID`                                  | Yes          | `your-project-id`                                                   | Firebase Admin project ID                                                     |
| `FIREBASE_CLIENT_EMAIL`                                | Yes          | `firebase-adminsdk@example.iam.gserviceaccount.com`                 | Firebase service-account email                                                |
| `FIREBASE_PRIVATE_KEY`                                 | Yes          | PEM string with escaped `\n`                                        | Firebase service-account key; escaped newlines are normalized                 |
| `FIREBASE_STORAGE_BUCKET`                              | Yes          | `your-project-id.firebasestorage.app`                               | Default Firebase Storage bucket                                               |
| `PHONEPE_ENV`                                          | Yes          | sandbox                                                             | sandbox or production provider; independent of NODE_ENV                       |
| `PHONEPE_CLIENT_ID`, `PHONEPE_CLIENT_SECRET`           | Yes          | Merchant-issued credentials                                         | Internal OAuth; nonblank, never logged                                        |
| `PHONEPE_CLIENT_VERSION`                               | No           | 1                                                                   | Positive-integer string matching issued version                               |
| `PHONEPE_WEBHOOK_AUTH_MODE`                            | No           | sha                                                                 | Keep SHA; HMAC remains unverified                                             |
| `PHONEPE_WEBHOOK_USERNAME`, `PHONEPE_WEBHOOK_PASSWORD` | In sha mode  | Managed secrets                                                     | Nonblank; password min 16                                                     |
| `PHONEPE_WEBHOOK_KEY_ID`, `PHONEPE_WEBHOOK_SECRET`     | In hmac mode | Disabled by default                                                 | Key ID max 128; enable only after genuine sample verification                 |
| `PHONEPE_REDIRECT_URL_BASE`                            | Yes          | Frontend HTTPS status page                                          | HTTPS except development+sandbox; no URL userinfo                             |
| `PHONEPE_PAYMENT_EXPIRY_SECONDS`                       | No           | 900                                                                 | Integer 300–3600                                                              |
| `PHONEPE_HTTP_TIMEOUT_MS`                              | No           | 15000                                                               | Integer 1–60000 ms per request                                                |
| `PHONEPE_MAX_ATTEMPTS`                                 | No           | 5                                                                   | Integer 1–1000                                                                |

Do not commit `.env`. Use independently managed secrets in production, especially for MongoDB credentials, the order HMAC secret, and Firebase service-account material.

## 14. Security

Implemented controls:

- Helmet security headers and response compression.
- Exact CORS origin allowlist with credentials support.
- DTO transformation, validation, whitelisting, and rejection of unknown properties.
- MongoDB ObjectId and slug validation on documented routes.
- Firebase Admin ID-token verification with revoked-token checks and verified-phone enforcement.
- Global route protection honoring `@Public()`, plus server-derived customer identity through `CurrentUser`.
- A configured global throttler policy of 100 requests per 60 seconds.
- Server-authoritative checkout pricing and availability checks.
- Maximum 100 order items and quantity 100 per line.
- Safe-integer rupee checkout, persisted COD/online splits and PhonePe paise conversion/overflow checks.
- Guest-authorized payments, handler-specific Firebase callback exemption, raw Buffer signature verification, canonical provider reconciliation and guarded replay-safe Order effects.
- Guest order scope tokens, hashed credential storage, deterministic idempotency, canonical request fingerprints, unique race protection, and timing-safe comparison support.
- Sensitive Order fields are excluded from normal Mongoose selections; response mappers omit internal identity/transaction data.
- Generic 500 responses prevent internal exception details from leaking.
- Docker runtime uses an unprivileged user.

Known security boundaries:

- Role-based authorization is not implemented; current authorization is customer self-scope derived from Firebase identity.
- `@nestjs/throttler` is configured, but the codebase does not explicitly register an `APP_GUARD` using `ThrottlerGuard`; verify effective throttling before relying on it.
- Order access tokens are bearer credentials. Browser storage choice and XSS protection are frontend responsibilities.
- No CSRF middleware, content-security policy customization, general-purpose audit-event store, field encryption, automatic secret rotation workflow, or direct payment-card processing exists. PhonePe callback receipts are persisted for payment recovery.

## 15. MongoDB Indexes

`autoIndex` runs only in development. Production deployments must create/reconcile indexes through an operational migration process.

### Product indexes

| Name                              | Keys/options                                                       | Purpose                                                              |
| --------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `product_slug_unique`             | `{ slug: 1 }`, unique                                              | Product detail lookup and slug integrity                             |
| `product_category`                | `{ category: 1 }`                                                  | Basic category lookup                                                |
| `product_status`                  | `{ status: 1 }`                                                    | Publication-state filtering                                          |
| `product_catalog_listing`         | `{ category: 1, status: 1, createdAt: -1 }`                        | Newest active products by category                                   |
| `product_category_price_listing`  | `{ category: 1, status: 1, pricing: 1 }`                           | Category price ordering/filtering                                    |
| `product_category_rating_listing` | `{ category: 1, status: 1, ratings.average: -1, reviewCount: -1 }` | Category rating ordering                                             |
| `product_status_price`            | `{ status: 1, pricing: 1 }`                                        | Global active price queries                                          |
| `product_availability_listing`    | `{ status: 1, isAvailable: 1, createdAt: -1 }`                     | Available active/newest listing                                      |
| `product_featured_listing`        | `{ status: 1, isFeatured: 1, createdAt: -1 }`                      | Featured active/newest listing                                       |
| `product_catalog_text_search`     | text on name, short/long description, tags, variant SKU            | Weighted catalog search: name 10, SKU 8, tags 5, short description 3 |
| `product_variant_sku_unique`      | `{ variants.sku: 1 }`, unique, sparse                              | SKU uniqueness across embedded variants                              |
| `product_featured_status`         | `{ isFeatured: 1, status: 1 }`                                     | Featured/status filtering                                            |
| `product_status_availability`     | `{ status: 1, isAvailable: 1 }`                                    | Status/availability filtering                                        |

### Category indexes

| Name                             | Keys/options                            | Purpose                                             |
| -------------------------------- | --------------------------------------- | --------------------------------------------------- |
| `category_slug_unique`           | `{ slug: 1 }`, unique                   | Slug integrity/detail lookup                        |
| `category_children_listing`      | `{ parent: 1, isActive: 1 }`            | Active parent-based listings                        |
| `category_tree_listing`          | `{ isActive: 1, level: 1 }`             | Active tree loading by depth                        |
| `category_product_count_listing` | `{ productCount: 1, isActive: 1 }`      | Active count-based listing/dashboard queries        |
| `category_text_search`           | text on name, description, SEO keywords | Weighted search: name 10, keywords 5, description 2 |

### Order indexes

| Name                             | Keys/options                                            | Purpose                                          |
| -------------------------------- | ------------------------------------------------------- | ------------------------------------------------ |
| `order_number_unique`            | `{ orderNumber: 1 }`, unique                            | Customer-facing order lookup/integrity           |
| `order_scope_idempotency_unique` | `{ accessTokenHash: 1, idempotencyKeyHash: 1 }`, unique | Per-scope idempotency and concurrency protection |
| `order_guest_listing`            | `{ accessTokenHash: 1, createdAt: -1 }`                 | Guest order history                              |
| `order_guest_status_listing`     | `{ accessTokenHash: 1, status: 1, createdAt: -1 }`      | Status-filtered guest history                    |
| `order_customer_listing`         | `{ customer.customerId: 1, createdAt: -1 }`, sparse     | Future authenticated customer history            |

### Customer indexes

| Name                           | Keys/options                 | Purpose                            |
| ------------------------------ | ---------------------------- | ---------------------------------- |
| `customer_firebase_uid_unique` | `{ firebaseUid: 1 }`, unique | One Customer per Firebase identity |
| `customer_phone_unique`        | `{ phone: 1 }`, unique       | One Customer per verified phone    |

### Wishlist indexes

| Name                       | Keys/options              | Purpose                           |
| -------------------------- | ------------------------- | --------------------------------- |
| `wishlist_customer_unique` | `{ customer: 1 }`, unique | Exactly one Wishlist per Customer |

### Payment and webhook indexes

Six payments indexes: payment_merchant_order_id_unique (unique merchantOrderId), payment_order_attempt_unique (unique orderId+attempt), payment_order_listing (orderNumber+createdAt desc), payment_state_reconcile (state+createdAt), payment_one_active_order_unique (unique orderId, partial active:true), payment_order_recovery (orderApplied+state+createdAt).

Two payment_webhook_events indexes: payment_webhook_dedupe_unique (unique dedupeKey) and payment_webhook_processing (processed+receivedAt). See [exact definitions and provisioning commands](docs/payments/PHONEPE_GO_LIVE_GUIDE.md#mongo-production-validation-and-index-provisioning). Production provisioning is mandatory; defaults/autoIndex do not migrate legacy records.

## 16. Testing

Unit and contract tests are colocated under `src/**/*.spec.ts`; the E2E test is under `test/`.

Current coverage areas:

- Product schema shape, image/customization fields, integer pricing, and key indexes.
- Category canonical schema, version/collection options, `productCount`, and every index.
- Order controller Swagger paths and checkout DTO rejection.
- Order schema credential visibility and unique indexes.
- Order service SKU snapshots, integer-rupee totals, signed discounts/shipping, batched variant loading, availability failures, idempotent replay/conflict, untrusted price handling, access scoping, and pagination delegation.
- Firebase guard public/protected behavior, bearer parsing, identity attachment, invalid-token handling, and token-service extraction.
- Customer authentication with mocked Firebase-facing services; the existing first-auth fixture has a missing findOne double (recorded separately from PhonePe tests).
- PhonePe OAuth/cache/401 retry, provider error/timeout handling, SHA/HMAC, orchestration/concurrency/replay/recovery, controller redaction/Swagger, receipts and maintenance runner.
- Customer self-service Swagger, name-only DTO validation, minimal schema/indexes, profile behavior, and mapped order history.
- Wishlist get/add/remove behavior, batched public Product retrieval, and duplicate conflict prevention.
- Shared slug, masking, order-number, allowlisted sort, and regex escaping utilities.
- E2E `/health`, which mocks Firebase Admin but still requires a valid configured and reachable MongoDB instance.

```bash
# TypeScript/Nest compilation (also validates Swagger decorator compilation)
npm run build

# ESLint; note this script applies fixes
npm run lint

# Unit/schema/controller tests under src
npm test -- --runInBand

# Watch or coverage
npm run test:watch
npm run test:cov

# Application E2E tests
npm run test:e2e
```

The unit Jest configuration uses `src` as its root and `*.spec.ts`. Coverage output is written to `coverage/`. E2E uses `test/jest-e2e.json`.

## 17. Development Setup

Prerequisites: Node.js 22-compatible runtime, npm, and a reachable MongoDB deployment.

```bash
# 1. Clone and enter the repository
git clone <repository-url>
cd server

# 2. Install the lockfile-resolved dependencies
npm ci

# 3. Create local configuration
cp .env.example .env
# Edit .env with working MongoDB and secret values.

# 4. Run in watch mode
npm run start:dev
```

The API listens on `0.0.0.0:$PORT`. Useful URLs with the example port:

- API health: `http://localhost:8080/health`
- Swagger UI: `http://localhost:8080/docs`

Other runtime commands:

```bash
npm run start          # Nest start
npm run start:debug    # Inspector + watch
npm run build          # Compile to dist/
npm run start:prod     # Run node dist/main
npm run format         # Format src and test TypeScript
```

Docker:

```bash
docker build -t ecommerce-backend .
docker run --env-file .env -p 8080:8080 ecommerce-backend
```

The image installs with `npm ci`, builds, prunes development packages, copies only runtime artifacts, exposes 8080, and runs as `node`.

## PhonePe setup, sandbox and production readiness

1. Complete all shared and PhonePe values in .env.example using managed merchant credentials. Both API and one-shot runner validate them at startup. Preserve ORDER_ACCESS_SECRET.
2. Provision/validate the eight payment indexes in the correct staging/production database. Use Node 22 and the existing Docker image.
3. Register HTTPS POST /payments/phonepe/webhook in the correct PhonePe Test/Live Mode with SHA username/password and checkout completion/failure events. Ensure platform access and raw bytes/signature headers reach the callback; other Firebase behavior is unchanged.
4. Create live-format Orders with an available variantSku and first `paymentMethod: "upi"`, then `paymentMethod: "partial_cod"`. Initiate with each returned guest token, verify full versus 30% provider amounts, complete sandbox payment, verify callback, poll and run private recovery without callback. Start with the [step-by-step sandbox guide](docs/payments/PHONEPE_GO_LIVE_GUIDE.md#sandbox-verification-first-complete-payment).
5. Follow the [production checklist, manual matrix and rollback procedure](docs/payments/PHONEPE_GO_LIVE_GUIDE.md). Configure private external recovery with the included maintenance command; no scheduler or maintenance HTTP endpoint exists.

HMAC stays disabled until genuine provider verification. Refunds are handled manually through the Merchant Dashboard; server states are not synchronized after manual refunds. No deployment actions are automatic. See the implementation log for exact current build/lint/unit results and unrelated CI baseline failures.

## 18. Current Project Status

- [x] Strict NestJS application bootstrap and global configuration validation
- [x] MongoDB connection lifecycle and health reporting
- [x] Public Product catalog reads, filters, text search, sorting, curated lists, and related products
- [x] Public Category reads, hierarchy, direct children, and subtree product listing
- [x] Category `productCount` schema/projection/index support
- [x] Guest Order creation by variant SKU with authoritative integer-rupee snapshots, shipping and signed discounts
- [x] Guest Order scoped list/detail access and idempotency
- [x] Firebase Admin initialization, ID-token verification, global guard, and Storage helpers
- [x] Minimal authenticated Customer profile and automatic creation
- [x] Authenticated Customer order linking/history alongside guest order access
- [x] Dedicated authenticated Wishlist with public Product projections
- [x] Swagger UI and global success/error contracts
- [x] Unit/schema/controller-contract tests and health E2E test
- [ ] Product/Category administration APIs
- [ ] Automatic Category product-count maintenance
- [ ] Inventory model/module/API
- [x] PhonePe initiation/status, signed callbacks, canonical payment lifecycle and private operational recovery (manual production verification required)
- [ ] Order status/fulfillment mutation APIs
- [ ] Notifications/email integration
- [ ] Active application cache provider
- [ ] Separate admin backend

## 19. Future Roadmap

The following items are not implemented; they are roadmap candidates based on explicit placeholders and missing production capabilities:

1. **Admin backend** — separate protected APIs for Product, Category, Customer support, Order fulfillment, and operational dashboards.
2. **Role authorization** — add explicit admin/support claims and a role guard without changing customer self-scope.
3. **Catalog administration** — validated Product/Category write workflows, slug/SEO defaults, media lifecycle, and safe index/data migrations.
4. **Category count maintenance** — aggregation-based `productCount` backfill and transactional/event-driven refresh on product category/status changes.
5. **Inventory** — implement the model referenced by Product/Variant `stockReference`, availability synchronization, and checkout stock reservation.
6. **Payment operations** — complete external sandbox/live validation, production index provisioning, private recovery triggering and monitoring. Refunds remain manual through PhonePe Merchant Dashboard; no server refund functionality is planned here.
7. **Order operations** — authorized status transitions using the existing transition map, cancellation/returns, shipment tracking, and fulfillment audit events.
8. **Notifications** — transactional email/SMS/push for order confirmation and lifecycle changes; no mail dependency exists today.
9. **Storage consumers** — integrate the reusable Firebase Storage service into future authenticated/admin media workflows.
10. **Caching** — wire the existing Product cache-key/TTL definitions to a real cache provider with invalidation.
11. **Security hardening** — activate/verify throttling guard behavior, introduce audit logging and Firebase/service-account rotation.
12. **Test expansion** — database-backed authenticated checkout/Wishlist E2E coverage, Product/Category integration tests, and production index migration verification.

---

This project is private and currently marked `UNLICENSED` in `package.json`.
