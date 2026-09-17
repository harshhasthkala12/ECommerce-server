# Order Module — Implementation and Developer Reference

> **Historical reference:** this document describes the pre-variant-first implementation. Its create DTO, snapshots, customization images, pricing policy, errors, and Swagger sections are superseded. Use [ORDER_CHECKOUT_MIGRATION.md](ORDER_CHECKOUT_MIGRATION.md) for the current contract and rollout requirements, and [ORDER_CHECKOUT_AUDIT.md](ORDER_CHECKOUT_AUDIT.md) for before-edit findings. Old POST examples in this document are not valid new-order requests.

This document describes the NestJS backend in this repository, with `src/modules/orders` as the primary source of truth. It covers the actual HTTP boundary, business logic, MongoDB persistence, guest credentials, optional Firebase identity, customer-history integration, and shared infrastructure.

**Implementation baseline:** source inspected on 2026-09-17. Examples are illustrative values derived from the implementation, not captured production records. Random order suffixes, tokens, database IDs, and timestamps will differ at runtime. No live MongoDB data or frontend implementation was inspected.

“Implemented” means a reachable code path exists. “Declared” means a type, decorator, schema, or constant exists but does not necessarily have a consumer. “Not implemented” means the inspected application contains no corresponding Order route or service behavior. Explanations of benefits describe observable consequences of the implementation; historical author intent is not recorded unless a source comment says so.

## Contents

1. [Module overview](#1-module-overview)
2. [Folder structure and file responsibilities](#2-folder-structure-and-file-responsibilities)
3. [Module architecture and dependency injection](#3-module-architecture-and-dependency-injection)
4. [MongoDB Order schema](#4-mongodb-order-schema)
5. [Database indexes](#5-database-indexes)
6. [Order number generation](#6-order-number-generation)
7. [Order access token system](#7-order-access-token-system)
8. [Idempotency implementation](#8-idempotency-implementation)
9. [Order pricing logic](#9-order-pricing-logic)
10. [Product snapshot logic](#10-product-snapshot-logic)
11. [Order customization](#11-order-customization)
12. [DTO documentation](#12-dto-documentation)
13. [Validation rules and edge cases](#13-validation-rules-and-edge-cases)
14. [Controller and endpoint reference](#14-controller-and-endpoint-reference)
15. [API examples](#15-api-examples)
16. [Status management](#16-status-management)
17. [Repository layer](#17-repository-layer)
18. [Service layer](#18-service-layer)
19. [Error handling](#19-error-handling)
20. [Security boundaries](#20-security-boundaries)
21. [Swagger documentation](#21-swagger-documentation)
22. [Frontend integration guide](#22-frontend-integration-guide)
23. [Environment variables](#23-environment-variables)
24. [Performance considerations](#24-performance-considerations)
25. [Debugging guide](#25-debugging-guide)
26. [Complete request lifecycle](#26-complete-request-lifecycle)
27. [Internal and shared helper reference](#27-internal-and-shared-helper-reference)
28. [Cross-module dependencies](#28-cross-module-dependencies)
29. [Verification, test coverage, and maintenance checklist](#29-verification-test-coverage-and-maintenance-checklist)

## 1. Module overview

### 1.1 Purpose and implemented scope

`OrdersModule` creates orders using authoritative Product data, captures product and address snapshots, calculates integer totals, prevents duplicate creation within an access scope, and supports token-scoped order listing and retrieval.

It is imported by `AppModule`, alongside Product, Category, Customers, Auth, Wishlist, Health, and Database modules. Its exported application provider is `OrderService`.

| Capability                                                | Actual implementation                                                                                                    |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Guest checkout                                            | `POST /orders`, no Firebase bearer token required                                                                        |
| Authenticated checkout                                    | Same POST with optional valid Firebase ID token; stores a customer ID and appends an order reference to Customer         |
| Guest history                                             | `GET /orders` with `X-Order-Access-Token`; paginated and optionally status-filtered                                      |
| Single-order lookup                                       | `GET /orders/:orderNumber` with matching guest token scope                                                               |
| Authenticated history                                     | `GET /customers/me/orders`, owned by Customers module; Firebase bearer token required                                    |
| Product snapshots                                         | Embedded item name, slug, image reference, selected variant attributes, authoritative price, quantity, and customization |
| Shipping and billing                                      | Embedded address snapshots; billing defaults to shipping                                                                 |
| Payment                                                   | Stores a selected method and initial `pending` status only                                                               |
| Fulfillment                                               | Initial `pending` status and timeline entry only                                                                         |
| Status changes                                            | Transition constant exists, but no update method or endpoint consumes it                                                 |
| Admin APIs                                                | None in the Order module                                                                                                 |
| Order update/delete/bulk APIs                             | None                                                                                                                     |
| Payment gateway, UPI execution, COD collection            | None                                                                                                                     |
| Inventory reservation or decrement                        | None                                                                                                                     |
| Customization image upload                                | None in Order; stores supplied strings                                                                                   |
| Tax, shipping-rate calculation, coupons, compare-at price | None                                                                                                                     |

### 1.2 Identity and access are separate

The controller is class-level `@Public()`, but public does not mean authentication headers are ignored. The global `FirebaseAuthGuard` allows an absent Authorization header; if one is present, it validates that header, verifies the token, requires a Firebase `phone_number`, and upserts a Customer before the controller runs.

Checkout passes `request.user` into `OrderService.create()`. List/detail do not use that identity: a Firebase token does not replace `X-Order-Access-Token` for `/orders` reads.

Guest identity is an access-token scope, not a phone-number account. Orders with the same `accessTokenHash` are grouped into the same guest history. A supplied token can be reused for later orders. Otherwise each new idempotency key derives a new token, producing a separate scope.

### 1.3 High-level architecture

```mermaid
flowchart TD
    F[Frontend checkout or history request] --> M[Express and bootstrap middleware]
    M --> G[Global FirebaseAuthGuard]
    G --> I[Global logging and response interceptors: inbound]
    I --> V[GlobalValidationPipe]
    V --> C[OrderController]
    C --> S[OrderService]
    S --> R[OrderRepository]
    R --> O[(MongoDB orders)]
    S --> P[Injected Product Mongoose model]
    P --> DBP[(MongoDB products)]
    S --> A[OrderAccessService]
    S --> CS[CustomerService: authenticated create or replay]
    CS --> CR[CustomerRepository]
    CR --> DBC[(MongoDB customers)]
    S --> MAP[OrderMapper]
    MAP --> OUT[ResponseInterceptor: success envelope]
    OUT --> F
    E[AllExceptionsFilter: error envelope] --> F
```

The simplified persistence path is Frontend → Order Controller → Order Service → Repository → MongoDB. Product lookup and customer linkage are additional branches; token generation and response mapping occur in the service workflow.

### 1.4 HTTP execution boundary

| Stage                 | Source and behavior                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Adapter/body parsing  | `NestFactory.create(AppModule)` uses the Express platform dependency; no Order-specific body parser configuration        |
| Middleware            | `src/main.ts` installs `helmet()` and `compression()`, enables CORS and shutdown hooks                                   |
| CORS                  | Credentials enabled; origins come from a hardcoded `frontendOrigins` array in configuration, not from `FRONTEND_URL`     |
| Guard                 | Global `FirebaseAuthGuard` registered by AuthModule using `APP_GUARD`; optional authentication on this public controller |
| Interceptors inbound  | `RequestLoggingInterceptor` starts timing; `ResponseInterceptor` installs successful-result mapping                      |
| Pipes                 | Global DTO validation/transformation before handler; controller then manually validates the POST idempotency header      |
| Controller/service    | Route forwarding, order-specific checks, snapshots, persistence, mapping                                                 |
| Interceptors outbound | Successful return becomes `{ success: true, timestamp, data }`; logging finalizer logs method, URL, status, elapsed time |
| Exception filter      | `AllExceptionsFilter` converts thrown errors to a common failure envelope; non-HTTP errors are logged and return 500     |

There are no Order-specific guards, middleware, interceptors, pipes, or exception filters. The detail path parameter is a plain string; `IdentifierValidationPipe` is not attached to this route. No global route prefix or URI versioning is configured in `main.ts`.

`ThrottlerModule` is configured with limit 100 and TTL 60,000 ms, but no `ThrottlerGuard` is registered in the inspected source. This configuration alone must not be described as enforced Order rate limiting.

## 2. Folder structure and file responsibilities

Every file under `src/modules/orders` is listed below, including tests.

```text
src/modules/orders/
├── orders.module.ts
├── constants/
│   ├── order.constants.ts
│   └── order-status-transitions.constant.ts
├── controllers/
│   ├── order.controller.ts
│   └── order.controller.spec.ts
├── dto/
│   ├── create-order.dto.ts
│   ├── order-query.dto.ts
│   └── order-response.dto.ts
├── enums/
│   └── order-status.enum.ts
├── interfaces/
│   └── order.interface.ts
├── mappers/
│   └── order.mapper.ts
├── repositories/
│   └── order.repository.ts
├── schemas/
│   ├── order.schema.ts
│   └── order.schema.spec.ts
└── services/
    ├── order-access.service.ts
    ├── order.service.ts
    └── order.service.spec.ts
```

| File                                             | Responsibility and reason for existence                                                                                   | Consumers                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `orders.module.ts`                               | Defines Nest provider graph, imports Customers, registers Order and Product Mongoose models, exports OrderService         | AppModule                                                                  |
| `constants/order.constants.ts`                   | Header names, token-format regex, item/quantity limits; centralizes the values used by the HTTP and validation boundaries | Controller, create DTO, access service                                     |
| `constants/order-status-transitions.constant.ts` | Declares status-to-next-status adjacency map                                                                              | No production consumer found; not enforced                                 |
| `controllers/order.controller.ts`                | Defines all three Order routes, Swagger metadata, POST UUID-v4 header check, optional current user extraction             | OrdersModule, controller test                                              |
| `controllers/order.controller.spec.ts`           | Builds controller with a mock service; verifies generated OpenAPI paths and some invalid-request rejection                | Jest                                                                       |
| `dto/create-order.dto.ts`                        | Customer/address/item/customization/checkout DTO classes and validators                                                   | Controller, service types, Swagger, controller tests                       |
| `dto/order-query.dto.ts`                         | OrderSort enum and status/sort query DTO extending shared pagination                                                      | Controller, repository, service                                            |
| `dto/order-response.dto.ts`                      | Swagger output descriptions for customization, items, order, and create result                                            | Controller, CustomerController, Swagger                                    |
| `enums/order-status.enum.ts`                     | Runtime enum values for OrderStatus, PaymentMethod, PaymentStatus                                                         | DTOs, interfaces, schema, service, transition constant, tests              |
| `interfaces/order.interface.ts`                  | TypeScript contracts for embedded customer/address/item/customization/pricing/payment/timeline                            | Schema and service; no runtime request validation                          |
| `mappers/order.mapper.ts`                        | Explicit API allowlist and ObjectId-to-string conversion                                                                  | OrderService and CustomerService                                           |
| `repositories/order.repository.ts`               | Order-model writes and token/idempotency-scoped reads                                                                     | OrderService and OrdersModule                                              |
| `schemas/order.schema.ts`                        | Embedded schemas, root Order schema, document alias, five declared indexes                                                | Module, repository, service types, mapper, Customers module/service, tests |
| `schemas/order.schema.spec.ts`                   | Verifies unique index declarations, hidden hashes/fingerprint, and customization schema shape                             | Jest                                                                       |
| `services/order-access.service.ts`               | HMAC derivation, SHA-256 hash helper, token-format enforcement, unused timing-safe matching helper                        | OrderService and OrdersModule                                              |
| `services/order.service.ts`                      | Complete checkout orchestration, pricing/snapshot validation, fingerprint/replay, list/detail mapping                     | Controller and exported provider; tests                                    |
| `services/order.service.spec.ts`                 | Mocks Product queries, repository, access service, and customer linkage to exercise service business logic                | Jest                                                                       |

External files essential to understanding Order include `src/shared/utils/order-number.util.ts`, `src/shared/helpers/pagination.helper.ts`, `src/shared/dto/pagination.dto.ts`, global HTTP providers in `src/common`, configuration and database providers, Product schema, and Auth/Customers implementations. Their behavior is covered below rather than misrepresented as local Order files.

## 3. Module architecture and dependency injection

### 3.1 Registration

The actual module registration is:

```ts
@Module({
  imports: [
    CustomersModule,
    MongooseModule.forFeature([
      { name: Order.name, schema: OrderSchema },
      { name: Product.name, schema: ProductSchema },
    ]),
  ],
  controllers: [OrderController],
  providers: [OrderRepository, OrderAccessService, OrderService],
  exports: [OrderService],
})
export class OrdersModule {}
```

Nest resolves constructor dependencies using class providers or model injection tokens. `OrderMapper` is not injectable; it is a static utility. Embedded interfaces are compile-time types, not providers.

```mermaid
flowchart LR
    C[OrderController] --> S[OrderService]
    S --> R[OrderRepository]
    R --> O[Order model via InjectModel]
    S --> A[OrderAccessService]
    A --> CFG[Global ConfigService]
    S --> P[Product model via InjectModel]
    S --> CS[CustomerService exported by CustomersModule]
    CS --> CR[CustomerRepository]
    CR --> CM[Customer model]
    CS --> OM[Order model registered in CustomersModule]
    S -. static call .-> MAP[OrderMapper]
```

### 3.2 Responsibilities and boundaries

| Component       | Owns                                                                                                                                                                                                 | Does not own                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Controller      | Route definitions, manual idempotency-header regex, forwarding DTO/header/user arguments, Swagger declarations                                                                                       | Price computation, MongoDB queries, token hashing                     |
| Service         | Access scope selection, request fingerprint, product selection, availability/customization checks, snapshots, price math, order initialization, duplicate recovery, customer linkage, output mapping | HTTP envelope formatting or Firebase verification                     |
| Repository      | Mongoose Order operations and scoped queries                                                                                                                                                         | Business status transitions, prices, DTO validation, response masking |
| Access service  | Cryptographic helpers and syntactic guest-token checks                                                                                                                                               | Database existence, user ownership, expiration, storage               |
| Mapper          | Public response selection and string IDs                                                                                                                                                             | HTTP serialization decorators, request validation, permission checks  |
| Product model   | Authoritative checkout source                                                                                                                                                                        | An Order-specific ProductService contract                             |
| CustomerService | Customer reference linkage and authenticated history                                                                                                                                                 | Guest token scope enforcement                                         |

The repository pattern is used for Order persistence, but not uniformly across the workflow: `OrderService` directly queries the Product Mongoose model. It does not import `ProductModule`, inject `ProductService`, use `ProductRepository`, or call catalog cache logic.

### 3.3 Mongoose connection and model usage

`DatabaseModule` calls `MongooseModule.forRootAsync()` with `createMongooseOptions()`. OrdersModule's `forFeature()` registration uses that connection. CustomersModule independently registers the same Order schema for its history query; it does not import OrdersModule or inject OrderService.

Order writes return hydrated documents; repository reads and Product checkout lookup use `.lean()`. Lean reads avoid full hydrated-document objects. Mapper handles both paths but does not run a class-transformer response serializer.

There is no Mongoose session, transaction, unit-of-work wrapper, domain event, outbox, message queue, or database hook implementing Order business rules. The Order insert and Customer reference update are separate operations.

### 3.4 Shared infrastructure is part of the contract

Global validation rejects unknown decorated-DTO properties. The response interceptor wraps the controller result. The global filter chooses status/error envelope. Auth runs before DTO handling and can mutate Customer even on a subsequently invalid request. Documentation or tests that instantiate only OrderController will not automatically reproduce these global production behaviors.

## 4. MongoDB Order schema

### 4.1 Root configuration and conventions

Source: `schemas/order.schema.ts`.

```ts
@Schema({ collection: 'orders', timestamps: true, versionKey: false })
export class Order {
  /* properties documented below */
}
```

Collection is `orders`; Mongoose supplies root `_id`, `createdAt`, and `updatedAt`. The version key is disabled, so this schema does not store `__v`. Every embedded schema in this file uses `{ _id: false }`; items and timeline entries have no separate subdocument IDs.

In the following tables, “required” refers to the Mongoose declaration, not necessarily the HTTP DTO. “None” means no explicit default in source. Ordinary Mongoose array paths can have implicit empty-array defaults; do not interpret `required: true` as an HTTP minimum-size rule. The HTTP items minimum comes from `@ArrayMinSize(1)`.

### 4.2 Root fields

| Field                | MongoDB/Mongoose type   | Required             | Default               | Population and purpose                                                                             |
| -------------------- | ----------------------- | -------------------- | --------------------- | -------------------------------------------------------------------------------------------------- |
| `_id`                | ObjectId                | Generated            | Mongoose-generated ID | Internal primary key; passed to Customer linkage; not emitted by mapper                            |
| `orderNumber`        | String                  | Yes                  | None                  | Backend-generated public identifier via `generateOrderNumber(now)`                                 |
| `accessTokenHash`    | String, `select: false` | Yes                  | None                  | Backend SHA-256 hex of raw guest scope token; database query credential                            |
| `idempotencyKeyHash` | String, `select: false` | Yes                  | None                  | Backend SHA-256 hex of exact Idempotency-Key header string; paired with scope hash                 |
| `requestFingerprint` | String, `select: false` | Yes                  | None                  | Backend SHA-256 hex of canonicalized transformed CreateOrderDto; detects payload changes on replay |
| `customer`           | Embedded Customer       | Yes                  | None                  | Backend remaps submitted customer contact/name; optional authenticated Customer ObjectId           |
| `items`              | Embedded Item array     | Yes                  | Array semantics       | Backend snapshot for each requested line; HTTP accepts 1–100 lines                                 |
| `pricing`            | Embedded Pricing        | Yes                  | None                  | Backend-calculated INR totals; frontend totals are not accepted                                    |
| `shipping`           | Embedded Address        | Yes                  | None                  | Submitted shipping address snapshot                                                                |
| `billing`            | Embedded Address        | Yes                  | None                  | Submitted billing or `dto.shipping` when billing is nullish/omitted                                |
| `payment`            | Embedded Payment        | Yes                  | None                  | Submitted/default method, backend `pending` status                                                 |
| `status`             | String enum OrderStatus | No explicit required | `pending`             | Backend explicitly initializes `pending`                                                           |
| `timeline`           | Embedded Timeline array | Yes                  | Array semantics       | Backend creates one `{ status: pending, timestamp: now }` entry                                    |
| `metadata`           | Mixed                   | No                   | `{}`                  | Submitted `metadata` or `{}`; unrestricted nested content, excluded from response                  |
| `createdAt`          | Date                    | Timestamp-managed    | Save timestamp        | Mongoose creation timestamp                                                                        |
| `updatedAt`          | Date                    | Timestamp-managed    | Save timestamp        | Mongoose update timestamp; no Order update endpoint exists                                         |

Hashes and fingerprint are hidden from default selections, not encrypted. `findByIdempotency()` explicitly opts them back in. The mapper never exposes them, including when mapping a newly created document that contains hidden fields in memory.

### 4.3 Customer

| Field                   | Type     | Required | Default | Origin and purpose                                                                                                       |
| ----------------------- | -------- | -------- | ------- | ------------------------------------------------------------------------------------------------------------------------ |
| `customer.customerId`   | ObjectId | No       | None    | Backend converts authenticated `user.customerId`; absent for guest creation; no `ref` is declared on this embedded field |
| `customer.guestPhone`   | String   | No       | None    | `dto.customer.phone`, including authenticated orders; contact snapshot                                                   |
| `customer.guestEmail`   | String   | No       | None    | `dto.customer.email`; optional submitted contact                                                                         |
| `customer.customerName` | String   | Yes      | None    | `dto.customer.name`, not Firebase/customer profile name                                                                  |

The schema allows optional guestPhone, while the HTTP CustomerDto requires a valid phone when the nested object is supplied. Authenticated checkout does not overwrite submitted customer details with verified Firebase identity and does not compare the submitted phone to `user.phone`.

The entire `customer` object is excluded by OrderMapper. This does not remove phone/name/email from responses completely: shipping and billing addresses remain visible.

### 4.4 Shipping and billing address

One Address schema is reused for both `shipping` and `billing`.

| Relative field | Type   | Required in schema | Default | Purpose/origin                                            |
| -------------- | ------ | ------------------ | ------- | --------------------------------------------------------- |
| `fullName`     | String | Yes                | None    | Submitted recipient/billing-contact name                  |
| `phone`        | String | Yes                | None    | Submitted contact phone                                   |
| `email`        | String | No                 | None    | Optional submitted contact email                          |
| `addressLine1` | String | Yes                | None    | Submitted main street/address line                        |
| `addressLine2` | String | No                 | None    | Optional submitted second line                            |
| `city`         | String | Yes                | None    | Submitted locality                                        |
| `state`        | String | Yes                | None    | Submitted state/region                                    |
| `postalCode`   | String | Yes                | None    | Submitted postal code; leading zeroes preserved as string |
| `country`      | String | Yes                | None    | Submitted uppercase two-character string under DTO regex  |
| `landmark`     | String | No                 | None    | Optional delivery instruction/reference                   |

Address schema does not independently declare phone/email/country/postal-code validators or maximum lengths. Those restrictions are in AddressDto. Backend jobs writing the model directly do not inherit HTTP DTO rules.

### 4.5 Items and embedded product snapshot

There is no nested field literally named `productSnapshot`: each embedded item itself is the product snapshot.

| Field                   | Type                       | Required | Default | Origin and role                                                                                    |
| ----------------------- | -------------------------- | -------- | ------- | -------------------------------------------------------------------------------------------------- |
| `items[].productId`     | ObjectId                   | Yes      | None    | Actual Product `_id`; identifier for audit/correlation, not public ten-character Product.productId |
| `items[].variantId`     | ObjectId                   | No       | None    | Selected variant `_id` if matched; current Product schema mismatch is described in section 10      |
| `items[].name`          | String                     | Yes      | None    | Product name, or `${product.name} - ${variant.name}`                                               |
| `items[].slug`          | String                     | No       | None    | Product slug at checkout                                                                           |
| `items[].imageUrl`      | String                     | No       | None    | Variant image if non-nullish, otherwise lowest-position Product image URL                          |
| `items[].quantity`      | Number, min 1              | Yes      | None    | Submitted quantity; DTO adds integer and maximum 100                                               |
| `items[].unitPrice`     | Number, min 0              | Yes      | None    | `toPaise(variant?.price ?? product.pricing)`; safe integer checked by service                      |
| `items[].subtotal`      | Number, min 0              | Yes      | None    | Safe-integer `unitPrice * quantity`                                                                |
| `items[].attributes`    | Map of String              | No       | None    | Selected variant attributes, not Product's general attribute definitions                           |
| `items[].customization` | Embedded ItemCustomization | No       | None    | Submitted optional personalization, after Product capability checks                                |

Schema alone does not enforce integer or safe-integer item prices/totals. Those checks are in OrderService. Quantity maximum is per line; the service does not merge repeated product lines or enforce an aggregate per-product quantity.

### 4.6 Item customization

| Field                       | Type            | Required | Default                          | Origin and purpose                                                                                        |
| --------------------------- | --------------- | -------- | -------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `customization.text`        | String          | No       | None                             | Submitted custom text                                                                                     |
| `customization.images`      | Array of String | No       | Implicit Mongoose array behavior | Submitted image references; nested schema may supply `[]` when customization exists but images is omitted |
| `customization.spotifyLink` | String          | No       | None                             | Submitted Spotify URL string                                                                              |

No nested IDs, upload metadata, MIME types, file ownership, URL expiry, dimensions, or storage-object references are added by Order. The embedded customization object itself is optional.

### 4.7 Pricing

All Order price fields are produced as integers by the service and labeled INR, with its conversion helper interpreting them as paise.

| Field                 | Type              | Required             | Schema default | Service value                |
| --------------------- | ----------------- | -------------------- | -------------- | ---------------------------- |
| `pricing.currency`    | String enum `INR` | No explicit required | `INR`          | Always `INR`                 |
| `pricing.subtotal`    | Number            | Yes                  | None           | Sum of all line subtotals    |
| `pricing.discount`    | Number            | No                   | `0`            | Explicitly `0`               |
| `pricing.shippingFee` | Number            | No                   | `0`            | Explicitly `0`               |
| `pricing.grandTotal`  | Number            | Yes                  | None           | Explicitly equal to subtotal |

Pricing schema does not declare `min: 0` or a grandTotal formula. Correct totals originate in the create path. There are no tax, coupon, compare-at, currency exchange, or payment-capture amount fields.

### 4.8 Payment

| Field                   | Type                                                | Required             | Default        | Origin and purpose                                                             |
| ----------------------- | --------------------------------------------------- | -------------------- | -------------- | ------------------------------------------------------------------------------ |
| `payment.method`        | String enum `cod`, `partial_cod`, `upi`             | Yes                  | None in schema | DTO defaults to `cod`; service stores selected method                          |
| `payment.status`        | String enum `pending`, `paid`, `failed`, `refunded` | No explicit required | `pending`      | Service initializes `pending`                                                  |
| `payment.transactionId` | String                                              | No                   | None           | Supported by schema/interface but never assigned by create; excluded by mapper |

Selecting `upi` does not call a UPI integration. Selecting `partial_cod` does not calculate a deposit, split amounts, or mark partial payment. No payment verification or webhook is implemented in Order.

### 4.9 Timeline and metadata

| Field                  | Type                    | Required | Default | Origin and purpose                                               |
| ---------------------- | ----------------------- | -------- | ------- | ---------------------------------------------------------------- |
| `timeline[].status`    | OrderStatus enum String | Yes      | None    | Backend pending entry; schema permits other enum values          |
| `timeline[].timestamp` | Date                    | Yes      | None    | The `now` created by service before insert                       |
| `metadata`             | Mixed object            | No       | `{}`    | Client object stored without nested DTO validation; not returned |

There is no timeline actor, reason, note, tracking number, fulfillment timestamp, or audit signature. Root status and timeline consistency are not enforced by a hook. Creation explicitly makes them consistent; later direct database changes can diverge.

### 4.10 Database shape versus API shape

OrderMapper returns only: `orderNumber`, `status`, `timeline`, `items`, `pricing`, `shipping`, `billing`, payment method/status, `createdAt`, `updatedAt`.

It excludes root `_id`, customer snapshot, credential hashes, fingerprint, metadata, and transactionId. Item ObjectIds become strings. Embedded values otherwise pass through; root dates serialize as JSON date strings. Undefined object properties disappear during JSON serialization.

`billing` is in the real mapper response but missing from `OrderResponseDto`'s Swagger properties. DTO output descriptions do not govern runtime object selection.

## 5. Database indexes

### 5.1 Complete declared Order index list

Source: the five `OrderSchema.index()` calls in `schemas/order.schema.ts`. MongoDB also supplies its normal root `_id` primary-key index.

| Name                             | Fields/order                                       | Options           | Actual use and performance consequence                                                                                       |
| -------------------------------- | -------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `order_number_unique`            | `{ orderNumber: 1 }`                               | Unique            | Enforces globally unique public numbers; helps detail lookup narrow to one candidate before scope matching                   |
| `order_scope_idempotency_unique` | `{ accessTokenHash: 1, idempotencyKeyHash: 1 }`    | Unique            | Enforces one saved order per exact token-scope/key pair and supports replay lookup; crucial for concurrent-create protection |
| `order_guest_listing`            | `{ accessTokenHash: 1, createdAt: -1 }`            | Nonunique         | Token equality plus chronological list; also supports reverse chronological scan direction for oldest sorting                |
| `order_guest_status_listing`     | `{ accessTokenHash: 1, status: 1, createdAt: -1 }` | Nonunique         | Token and status equality plus creation-date sorting                                                                         |
| `order_customer_listing`         | `{ 'customer.customerId': 1, createdAt: -1 }`      | Sparse, nonunique | Declared for customer-ID order queries, but current CustomerService history queries by order `_id` references instead        |

There is no standalone status index, standalone createdAt index, standalone idempotency hash index, fingerprint index, token TTL index, or partial unique index in Order. Token-prefix compound indexes can serve some accessTokenHash-only queries without requiring a separate index.

### 5.2 Index declarations are not proof of deployment

`createMongooseOptions()` sets `autoIndex: environment === 'development'`. In test and production, automatic index building is disabled. The repository does not provide an Order index migration or startup `syncIndexes()` call.

Operational consequence: concurrency-safe idempotency requires the unique compound index to exist in the deployed database. A schema test verifies declaration only; it does not verify an actual collection index. Before investigating duplicate orders, inspect deployed indexes read-only:

```javascript
// mongosh, against the intended database
db.orders.getIndexes();
```

Do not blindly run `syncIndexes()` in production: it can alter index state beyond verifying declarations. Index creation/removal needs the deployment team's chosen rollout process.

### 5.3 Query planning and limits

Token-filtered lists use equality-leading compound keys and bounded limit. Large-page `.skip()` still requires traversing offset entries. Sorting only on `createdAt` has no explicit `_id` tie-breaker, so orders with identical timestamps have no documented stable secondary order. List and count run as separate concurrent operations, not as a consistent snapshot transaction.

## 6. Order number generation

### 6.1 Helper and exact format

Source: `src/shared/utils/order-number.util.ts`.

```ts
export function generateOrderNumber(date = new Date()): string {
  const day = date.toISOString().slice(0, 10).replace(/-/g, '');
  const suffix = randomBytes(6).toString('hex').toUpperCase();
  return `ORD-${day}-${suffix}`;
}
```

Inputs: optional Date, defaulting to the current time. Output: a string shaped `ORD-YYYYMMDD-XXXXXXXXXXXX`, for example `ORD-20260917-A1B2C3D4E5F6`. Six random bytes produce 12 uppercase hexadecimal characters. The suffix has 48 bits of entropy.

The date is UTC because `toISOString()` is used. It is not the server's Asia/Calcutta local date and is not a business-calendar counter. Around local midnight, the date portion can be the previous UTC day.

### 6.2 Uniqueness and collision handling

Generation uses cryptographic random bytes, not a sequential counter, customer ID, MongoDB ObjectId, or idempotency key. Uniqueness is probabilistic at generation time and enforced by `order_number_unique` at insertion time when deployed.

No pre-insert lookup, retry loop, suffix regeneration, or fallback format is implemented. If the number collides, MongoDB duplicate-key error code 11000 enters the generic create catch. Service then looks for the token/key idempotency pair. If that pair does not exist, it throws 409 `ORDER_CREATE_FAILED` with “Unable to create order”. It does not distinguish a number collision from other unhandled persistence/linkage failures.

An idempotent replay returns the originally stored number and does not generate a new one. A new request can be retried after a collision, but the server has no automatic collision-specific retry.

### 6.3 Observable design benefits and caveats

The prefix/date improve human recognition; randomness avoids a shared sequence counter. These are consequences of the algorithm, not a recorded design-decision rationale. The public number is not an access credential and must still be queried with a matching accessTokenHash.

`generateOrderNumber()` can throw for an invalid Date or failed random generation. In the Order create path, its call is inside the broad try/catch and becomes `ORDER_CREATE_FAILED` if not recovered as idempotency duplication.

## 7. Order access token system

### 7.1 Two-stage derivation and storage

Source: `services/order-access.service.ts`. `OrderAccessService` loads configuration property `orderAccessSecret` using `ConfigService.getOrThrow()`. Environment loader maps this property from `ORDER_ACCESS_SECRET`.

```ts
derive(idempotencyKey: string): string {
  return createHmac('sha256', this.secret)
    .update(`order-access:v1:${idempotencyKey}`)
    .digest('base64url');
}

hash(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
```

The raw guest token is **deterministically derived**, not randomly generated per POST. HMAC-SHA256 uses the server secret and the exact message `order-access:v1:` followed by the exact idempotency-header string. Its 32-byte digest is encoded as unpadded base64url: 43 characters using `A–Z`, `a–z`, `0–9`, `_`, and `-`.

The raw token is then independently SHA-256 hashed using UTF-8 and encoded as 64 lowercase hex characters. That latter value becomes `accessTokenHash`.

```mermaid
flowchart TD
    K[Exact UUID-v4 Idempotency-Key string] --> MSG[order-access:v1: plus key]
    SECRET[ORDER_ACCESS_SECRET] --> HMAC[HMAC-SHA256]
    MSG --> HMAC
    HMAC --> RAW[Raw token: 43-character base64url]
    RAW --> SHA[SHA-256 of UTF-8 token]
    SHA --> HASH[64-character hex accessTokenHash]
    HASH --> DB[(MongoDB order)]
    RAW --> CLIENT[POST response accessToken]
```

The often-used shorthand “Raw Token → HMAC → SHA-256 → Database Hash” is inaccurate for this code: HMAC produces the raw token from the idempotency key. A supplied raw token skips HMAC derivation entirely and only undergoes format checking and SHA-256 hashing.

### 7.2 Raw token selection during creation

`OrderService.create()` chooses:

```ts
const rawToken = suppliedToken
  ? this.access.require(suppliedToken).raw
  : this.access.derive(idempotencyKey);
```

| Input                                      | Result                                                                                  |
| ------------------------------------------ | --------------------------------------------------------------------------------------- |
| No supplied guest token                    | Derive from secret plus idempotency key                                                 |
| Empty supplied token string                | Falsy; falls back to derivation                                                         |
| Nonempty malformed token                   | 401 from `require()`                                                                    |
| Any syntactically valid 43-character token | Accept as scope value; hash it, with no prior database existence or HMAC proof required |

Accepting a previously issued token is how the client groups later orders into existing guest history. The implementation also accepts arbitrary pattern-valid strings, including low-entropy ones: create does not establish that a supplied token was minted by the server. This matters for client credential generation and security review.

The exact Idempotency-Key string is also hashed by the same `hash()` helper, creating `idempotencyKeyHash`. This is a plain SHA-256 hash, not another HMAC.

### 7.3 Format enforcement

Constant:

```ts
export const ORDER_ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
```

Helper:

```ts
require(raw?: string): { raw: string; hash: string } {
  if (!raw || !ORDER_ACCESS_TOKEN_PATTERN.test(raw))
    throw new UnauthorizedException(
      'A valid X-Order-Access-Token header is required',
    );
  return { raw, hash: this.hash(raw) };
}
```

`require()` performs syntactic checking only. It does not decode base64url, confirm HMAC derivation, check expiry, look up an order, verify a user, or inspect token issuance history. The regex accepts any 43 allowed characters, not only canonical encodings of a 32-byte digest.

Tokens are case-sensitive and not trimmed. Spaces, prefixes such as `Bearer `, padding `=`, `/`, or `+` fail. Do not send the guest token in Authorization; that header is reserved for Firebase bearer tokens and the global guard will parse it accordingly.

### 7.4 Read authorization by scoped MongoDB query

Detail path:

```text
X-Order-Access-Token
  → require(): validate pattern and compute SHA-256 hash
  → findAuthorized(orderNumber, hash)
  → findOne({ orderNumber, accessTokenHash })
  → mapped order or 404 ORDER_NOT_FOUND
```

List path hashes the same header, then applies `{ accessTokenHash, optional status }` to both find and count.

No constant-time helper is called in either production read path. Authorization is implemented by MongoDB equality filtering against the stored hash.

| Condition                                 | Detail behavior                         | List behavior                     |
| ----------------------------------------- | --------------------------------------- | --------------------------------- |
| Header absent/malformed                   | 401 `HTTP_401`                          | 401 `HTTP_401`                    |
| Valid-format token with no matching scope | 404 `ORDER_NOT_FOUND`                   | 200, empty items and zero total   |
| Valid-format token for another order      | 404, same message as nonexistent number | Lists only supplied token's scope |
| Correct scope token                       | Returns full mapped detail              | Returns scope history             |
| Valid Firebase bearer only                | Still 401 without guest token           | Still 401 without guest token     |

Using the same 404 for an unknown order and a mismatched scope avoids explicitly disclosing whether another scope's number exists.

### 7.5 Timing-safe matching helper: declared but unused

`matches(raw, expectedHash)` SHA-256-hashes raw input, creates Buffer values from the hex strings, verifies equal byte lengths, then calls Node `timingSafeEqual()`.

It returns a Boolean and does not call `require()`. It therefore has no token-pattern validation. No production caller or dedicated OrderAccessService spec exists in the inspected source. Its presence does not mean list/detail use timing-safe in-memory comparison.

### 7.6 Secret requirements and rotation consequences

Environment validation requires `ORDER_ACCESS_SECRET` to be a string of at least 32 characters. This is a length requirement, not an entropy test. The config factory falls back to `''`, but normal application startup validates environment first and rejects a missing/short secret.

All instances serving a shared database need a consistent secret for deterministic derivation. Otherwise the same no-token key can produce distinct token scopes across instances, bypassing the intended replay pair and creating separate orders.

If the secret changes:

- Stored-token reads continue to work when clients retain raw tokens: read validation uses plain hashing, not the secret.
- No-token replay of an old key derives a different token; the old pair is not found and a new order can be created.
- Supplying the retained old token with the original key preserves the old token/key pair and can replay it.
- There is no versioned secret registry or fallback derivation; `v1` is a fixed message prefix, not a configurable migration mechanism.

### 7.7 Storage, exposure, and threat boundary

Raw guest tokens are not persisted in Order. Only their SHA-256 digest is saved, hidden from normal selections. The raw token is returned in the POST result on initial create **and successful replay**. GET responses do not include it.

The storage benefit is that possessing an exported database hash does not directly provide the raw header credential. HMAC derivation also means the idempotency key alone does not locally reveal the token without the secret. However, do not mistake these properties for universal protection:

- A no-token POST with the original key and matching payload can replay and return the original token. The key and matching body therefore act as a recovery capability while the secret is unchanged.
- A leaked raw token grants every mapped Order in that scope, including shipping/billing PII.
- There is no expiry, revocation, one-time use, token rotation endpoint, per-order scope narrowing, or IP binding.
- A caller-selected weak supplied token remains weak despite hashing; SHA-256 does not add entropy.
- Transport TLS is an external deployment concern; this Nest bootstrap listens as HTTP and contains no TLS setup.

## 8. Idempotency implementation

### 8.1 Header contract and scope

`POST /orders` requires `Idempotency-Key` matching a UUID-v4 regex. It accepts uppercase hexadecimal letters, but the string is never normalized to lowercase.

```ts
/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
```

Missing, empty, whitespace-containing, non-v4, or invalid-variant strings produce 400 with “A UUID v4 Idempotency-Key header is required”. The key is validated in the controller, not the service. Internal callers of OrderService can bypass this check; existing unit tests use non-UUID strings directly.

Idempotency is **scoped**, not global:

```text
Unique pair = (SHA256(raw guest scope token), SHA256(exact key string))
Payload comparison = SHA256(canonical(transformed CreateOrderDto))
```

Same UUID with different supplied guest tokens can create distinct orders. Same cart with different UUIDs can create distinct orders even in the same scope. UUID text differing only in case hashes/derives differently and is treated as a separate exact string.

### 8.2 Fingerprint algorithm

`fingerprint(dto)` calls `canonical(dto)`, then `createHash('sha256').update(...).digest('hex')`.

`canonical()`:

1. Arrays retain order and recursively serialize each element into `[...,...]`.
2. Non-null objects enumerate own enumerable entries, sort keys using `a.localeCompare(b)`, recursively serialize each value, and produce `{...}`.
3. Primitive values use `JSON.stringify(value) ?? 'null'`.

Object key insertion order is ignored; item/image-array order is meaningful. The fingerprint includes submitted DTO customer, addresses, items, payment method, customization, and metadata. It excludes Authorization/user identity, supplied guest header, Product data, computed prices, current time, and generated number.

Fingerprinting happens after global transformation. The default paymentMethod is present as `cod` on the DTO when omitted. Explicit billing versus omitted billing can conflict even when the resulting saved addresses would be identical, because the fingerprint is of input DTO, not the persisted projection.

`undefined` values passed to `canonical()` serialize as `null`; omitted keys are absent unless the transformation leaves an enumerable property. Null and absence can still differ. There is no semantic normalization of whitespace, phone formatting, email case, address equivalence, product ID case, or metadata meaning. Avoid editing a retry body.

### 8.3 Normal create and replay

```mermaid
sequenceDiagram
    participant F as Frontend
    participant C as OrderController
    participant S as OrderService
    participant A as OrderAccessService
    participant R as OrderRepository
    participant P as Product model
    participant DB as MongoDB
    F->>C: POST body + UUID-v4 key + optional guest token
    C->>S: create(dto, key, token, user)
    S->>A: select raw token; hash token and key
    S->>S: fingerprint transformed DTO
    S->>R: findByIdempotency(scopeHash, keyHash)
    R->>DB: findOne pair, explicitly select hidden fields
    alt Existing pair found
        DB-->>S: Existing order and fingerprint
        S->>S: replay(): compare fingerprints
        alt Fingerprints match
            S-->>F: 201 success, stored order, same raw token
        else Fingerprints differ
            S-->>F: 409 IDEMPOTENCY_CONFLICT
        end
    else No pair found
        S->>P: One batched product find + projection + lean
        S->>S: Validate capabilities, snapshot, calculate totals
        S->>R: create(new order)
        R->>DB: Insert protected by unique indexes
        DB-->>S: Saved order
        S-->>F: 201 success, mapped order, raw token
    end
```

The replay branch bypasses Product lookup and does not reprice. A later unavailable/deleted/edited Product does not prevent a matching replay of an existing order.

POST always remains HTTP 201 on successful replay because the controller explicitly sets CREATED. There is no replay flag, 200 alternative, cache header, or Idempotency-Key response header.

### 8.4 Concurrent requests

Two requests can both miss the initial find. The database compound unique index resolves the race:

```mermaid
sequenceDiagram
    participant A as Request A
    participant B as Request B
    participant DB as MongoDB orders
    A->>DB: Find token/key pair
    B->>DB: Find token/key pair
    DB-->>A: None
    DB-->>B: None
    A->>DB: Insert pair
    DB-->>A: Success
    B->>DB: Insert same pair
    DB-->>B: Duplicate key 11000
    B->>DB: Re-read pair with hidden fingerprint
    DB-->>B: Saved A order
    B->>B: Compare fingerprint
    B-->>B: Replay or IDEMPOTENCY_CONFLICT
```

`isDuplicate()` only tests error object's numeric `code === 11000`. It does not inspect index name. Re-read happens once; no backoff/poll loop is implemented. If duplicate recovery does not find the pair, response becomes 409 `ORDER_CREATE_FAILED`.

### 8.5 Retry and failure matrix

| Scenario                                                 | Implemented result                                                                                |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Same key, same token scope, same transformed body        | Return stored order and raw token; authenticated replay also calls Customer addOrder              |
| Same pair, different fingerprint                         | 409 `IDEMPOTENCY_CONFLICT`                                                                        |
| Same key, different supplied token scope                 | Different unique pair; can create a second order                                                  |
| Same body, different key                                 | Can create a second order                                                                         |
| First request succeeds but response is lost              | Retry exact request; no-token deterministic derivation recovers scope if secret remains stable    |
| First request fails before saving Order                  | No pair exists; retry reruns Product lookup and creation                                          |
| Order saves but customer addOrder fails                  | First response can be 409 `ORDER_CREATE_FAILED` despite persisted Order; retry may repair linkage |
| Initial replay's customer addOrder fails                 | No surrounding create try block on this early branch; non-HTTP error can become 500               |
| Database error during initial idempotency/product lookup | Occurs before create try block; propagates to global filter, generally 500 if non-HTTP            |
| Key reused after process restart                         | Persistence-based replay continues; no in-memory cache dependency                                 |
| Key reused after secret rotation without retained token  | New derived scope; possible second Order                                                          |
| Index absent under concurrency                           | Initial find is not enough to guarantee duplicate prevention                                      |

If a first checkout had no supplied guest token, retry either with no guest header again or with the exact derived token if already received. Adding a different guest token changes the scope. If the first checkout used an existing token, preserve that token on every retry.

### 8.6 Authenticated replay caveat

`replay()` compares only the payload fingerprint. When user exists, it calls `customers.addOrder(user.customerId, order._id)` without checking `order.customer.customerId` or updating it. Consequently, a matching retry can append an existing guest or another customer's order to the current Customer history if the caller possesses the needed replay inputs.

The original order.customer.customerId is not changed. Customer history authorization relies on the Customer.orders reference array, not on that embedded field. This is actual behavior, not a strict immutable-owner guarantee. No transaction protects either write.

## 9. Order pricing logic

### 9.1 Authoritative Product selection

The request supplies product ID, optional variant ID, quantity, and customization only. OrderService deduplicates requested product ID strings and uses one query:

```ts
this.products
  .find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) } })
  .select(
    '_id name slug images variants pricing status isAvailable customization',
  )
  .lean<CheckoutProduct[]>()
  .exec();
```

Price source is `variant?.price ?? product.pricing`. Nullish fallback preserves zero-price variants; it is not truthiness-based fallback. No variant means base price, even when Product has a variants array.

Availability requires Product.status exactly `PRODUCT_STATUS.ACTIVE` and truthy isAvailable. A requested variant additionally must be found by `_id` and have truthy isActive. No stockReference is loaded or checked, and no quantity-to-stock validation is performed.

### 9.2 Conversion and arithmetic

```ts
const paise = Math.round(value * 100);
if (
  !Number.isSafeInteger(paise) ||
  paise < 0 ||
  Math.abs(value * 100 - paise) > 1e-7
) {
  // INVALID_PRODUCT_PRICE, HTTP 422
}
```

The helper accepts prices whose multiplication by 100 is within `1e-7` of an integer, is nonnegative after rounding, and fits JavaScript's safe-integer range. It rejects NaN, infinity, out-of-range values, and normal fractional precision beyond two decimal places. It is not a general decimal-money library.

Each line subtotal is `unitPrice * quantity` with a safe-integer check. Sum of subtotals is separately checked. Out-of-range line/order totals produce 422 `ORDER_TOTAL_OUT_OF_RANGE`.

| Calculation        | Actual formula                                                                        |
| ------------------ | ------------------------------------------------------------------------------------- |
| `unitPrice`        | `round((variant?.price ?? product.pricing) * 100)`, subject to precision/range checks |
| `items[].subtotal` | `unitPrice * quantity`                                                                |
| `pricing.subtotal` | Sum of all item subtotals                                                             |
| `discount`         | `0`                                                                                   |
| `shippingFee`      | `0`                                                                                   |
| `grandTotal`       | `subtotal`                                                                            |
| `currency`         | Literal `INR`                                                                         |

Example: stored Product.pricing `10` with quantity `2` becomes unitPrice `1000`, line subtotal/grandTotal `2000`. A legacy/raw value `10.25` becomes `1025` per unit; service tests explicitly exercise this decimal case. Product schema itself requires base pricing to be an integer, so that decimal test is a service mock, not proof that current validated Product writes accept decimals.

### 9.3 Important cross-module unit inconsistency

The Order helper treats Product numeric pricing as a major-unit input and multiplies it by 100. Product schema only enforces integer/nonnegative base pricing, without a unit label. Existing `docs/modules/product-module.md` describes Product pricing as paise, and ProductResponseDto uses pricing example `149900`.

If `149900` is stored as Product.pricing, current OrderService produces unitPrice `14990000`; it does not recognize it as already-paise. This document records the arithmetic, not an assumed correction. Before changing conversion, establish the actual catalog-data unit and desired API contract, then assess historical orders and client display behavior. Do not silently remove `* 100` while treating that as documentation work.

### 9.4 Unsupported pricing concepts

There is no compare-at price field in the checkout projection/snapshot or Order pricing. No shipping zone, tax, surcharge, customization fee, promo code, loyalty discount, currency selection, or partial-COD amount is calculated.

Frontend monetary properties are rejected at the DTO boundary if supplied as unknown fields. Internally bypassing the pipe still does not make `total`, item `price`, or `grandTotal` calculation inputs; service explicitly reads Product data. However, submitted metadata can contain arbitrary numbers because it is opaque and has no pricing effect.

## 10. Product snapshot logic

### 10.1 What is captured

`snapshot(input, product, index)` is called once for each original DTO line after the batched Product lookup. It returns an `OrderItem` with the following decisions:

| Snapshot value      | Decision                                                           |
| ------------------- | ------------------------------------------------------------------ |
| Product ID          | Product `_id` ObjectId                                             |
| Variant ID          | Selected variant `_id`, if any                                     |
| Name                | Base Product name or base name + `-` + variant name                |
| Slug                | Current Product slug                                               |
| Image               | Non-nullish variant.imageUrl or lowest-position Product image URL  |
| Quantity            | Submitted line quantity                                            |
| Unit price/subtotal | Authoritative selected price converted/calculated by service       |
| Attributes          | Selected variant attributes only                                   |
| Customization       | Submitted object when not `undefined`, after capability validation |

SKU, category, descriptions, Product's public productId, tax state, compare-at price, customization capability flags, Product updatedAt, stockReference, and base attribute option definitions are not copied.

### 10.2 Why historical reads do not rejoin Product

List/detail map saved Order items directly and perform no Product lookup. If Product name changes from “Tea” to “Tea Gift Box” or price changes from `10` to `12`, old Orders retain the captured name and unit price.

This is an application snapshot pattern, not an immutable-field database declaration. None of these schema fields is marked `immutable`; direct database/model writes can alter snapshots. The existing Order API has no update route that does so.

Image snapshots are URL strings, not image binaries. Replacing/deleting the external object at that URL can still change or break the displayed historical image. Variant attributes are persisted as a Map of strings; no later Product join is needed to render saved selections.

### 10.3 Image selection algorithm

`primaryImageUrl(images)` reduces the array, replacing the current candidate only when the next image has a smaller `position`. It returns candidate.url or undefined for an empty list. Equal positions keep the earlier stored image. It does not mutate/sort the source array.

Product schema supplies position default `0`; malformed legacy records without positions may not follow intended ordering under a lean read because the algorithm does not backfill them. Variant.imageUrl uses nullish fallback; an empty string is not replaced by the Product primary URL.

### 10.4 Product and variant identifier mismatch

Checkout `productId` must be a MongoDB ObjectId string and is queried against Product `_id`. Product's separate `productId` field is a generated ten-character alphanumeric identifier and is not accepted here. Frontend must use the Product response `_id`, not the public catalog `productId`.

Variant selection compares:

```ts
candidate._id?.toString() === input.variantId;
```

But ProductVariantSchema is declared with `@Schema({ _id: false })`; ProductVariant interface and ProductVariantResponseDto expose no `_id` field. Normally created variants therefore have no selectable ObjectId through this Order contract. A submitted variantId will normally produce 422 `VARIANT_UNAVAILABLE` even when that variant SKU/name exists.

The service's local CheckoutProduct type adds optional `_id` to variants, anticipating IDs not guaranteed by the actual schema. Legacy/raw database variants may contain `_id`, but schema generation does not establish them. There is no SKU-based selection fallback. This mismatch must be addressed by a deliberate schema/API change, not by inventing a working frontend variant identifier.

### 10.5 Case sensitivity and repeated lines

`@IsMongoId()` accepts valid hexadecimal identifiers, but service's Map keys use Product._id.toString(), typically lowercase. Lookup uses original `input.productId`. An uppercase valid ID can locate the product in MongoDB yet fail the subsequent Map lookup and raise PRODUCT_NOT_FOUND. Variant matching likewise compares exact strings without normalization.

Repeated lines remain repeated snapshots. The batched query deduplicates exact input strings only; it does not merge quantities or personalizations. This permits separate customized lines but also permits total per-product quantity above 100 across multiple lines.

## 11. Order customization

### 11.1 Request contract

```json
{
  "productId": "66b1c191e25b504f8f123456",
  "quantity": 1,
  "customization": {
    "text": "Happy Birthday",
    "images": [
      "https://firebasestorage.googleapis.com/v0/b/example/o/custom.png?alt=media"
    ],
    "spotifyLink": "https://open.spotify.com/track/123456"
  }
}
```

This line succeeds only if the Product exists, is active/available, and enables each requested capability. Example URLs are illustrative; Order neither fetches them nor verifies storage existence.

### 11.2 Capability checks

Product.customization has Boolean `text`, `images`, and `spotifyLink` flags, defaulting to false in Product schema. Service treats a missing customization config as `{}` and requires each requested capability's flag to be exactly `true`.

| Submitted field presence              | Required Product flag          | Failure                                 |
| ------------------------------------- | ------------------------------ | --------------------------------------- |
| `requested.text !== undefined`        | `allowed.text === true`        | 422 `TEXT_CUSTOMIZATION_NOT_ALLOWED`    |
| `requested.images !== undefined`      | `allowed.images === true`      | 422 `IMAGE_CUSTOMIZATION_NOT_ALLOWED`   |
| `requested.spotifyLink !== undefined` | `allowed.spotifyLink === true` | 422 `SPOTIFY_CUSTOMIZATION_NOT_ALLOWED` |

Presence checks are not nonempty checks. `text: ""` and `images: []` still require the relevant capability. Empty customization `{}` triggers no field checks. IsOptional skips null, but null field values still count as present to service's `!== undefined` check when requested object exists. A null customization object can pass optional DTO checks and then be submitted to Mongoose as null; no explicit service object-normalization exists.

### 11.3 Content limits and omissions

Text has IsString but no max length, trimming, HTML sanitization, or forbidden-content rule. Images has IsArray and IsString(each), but no array limit, URL validation, host allowlist, image MIME verification, ownership validation, or file-size checks. Spotify requires only the string prefix `https://open.spotify.com/`; a track/album ID is not validated and no Spotify API call occurs.

Order stores the customization in the item snapshot and returns it through the mapper. Downstream rendering must treat text as untrusted and URLs as external references. Such rendering protections are frontend/consumer recommendations, not implemented Order transformations.

### 11.4 Firebase Storage: available utility, not Order upload flow

AuthModule provides and exports `FirebaseStorageService`, but OrdersModule does not inject it and no inspected production caller invokes its uploadFile method. DTO Swagger examples reference Firebase-style URLs; they do not prove an upload pipeline exists.

If a future caller uses that shared service, its actual utility behavior is:

| Method                                         | Actual behavior                                                                                                                                                                               |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uploadFile(path, data: Buffer, options = {})` | Uses bucket.file(path), generates UUID download token, saves Buffer with contentType and `firebaseStorageDownloadTokens` metadata, resumable false; optionally makes file public; returns URL |
| `deleteFile(path)`                             | Deletes with ignoreNotFound true                                                                                                                                                              |
| `getPublicUrl(path, token?)`                   | Encodes path; token produces Firebase download URL, otherwise Google Storage public URL                                                                                                       |

Order has no multipart route, upload DTO, signed-upload endpoint, cleanup workflow, file lifecycle tracking, or upload rollback. The implemented Order flow is simply “client supplies reference strings → DTO string checks → capability check → save in Order”. Any frontend upload mechanism must be integrated separately and cannot be derived from this module.

## 12. DTO documentation

### 12.1 DTO roles

Request DTOs are transformed/validated classes; response DTOs are Swagger descriptions, not runtime validation rules. Interfaces do not run validators. All create/nested request DTOs are defined together in `dto/create-order.dto.ts`.

### 12.2 CustomerDto

| Field   | Declared required/optional | Validation decorators                   | Swagger             |
| ------- | -------------------------- | --------------------------------------- | ------------------- |
| `name`  | Required                   | IsString, Length(1,120)                 | ApiProperty         |
| `phone` | Required                   | IsPhoneNumber() with no region argument | ApiProperty         |
| `email` | Optional                   | IsOptional, IsEmail                     | ApiPropertyOptional |

Example: `{"name":"Guest","phone":"+919876543210","email":"guest@example.com"}`.

No trim, name normalization, phone region restriction, or verified-contact check occurs here. The name is saved as customerName. The submitted phone is not an authentication factor.

### 12.3 AddressDto

| Field          | Required/optional | Validation                                   |
| -------------- | ----------------- | -------------------------------------------- |
| `fullName`     | Required          | IsString, Length(1,120)                      |
| `phone`        | Required          | IsPhoneNumber()                              |
| `email`        | Optional          | IsOptional, IsEmail                          |
| `addressLine1` | Required          | IsString, Length(1,200)                      |
| `addressLine2` | Optional          | IsOptional, IsString, MaxLength(200)         |
| `city`         | Required          | IsString, Length(1,100)                      |
| `state`        | Required          | IsString, Length(1,100)                      |
| `postalCode`   | Required          | IsString, Matches(`/^[A-Za-z0-9 -]{3,12}$/`) |
| `country`      | Required          | IsString, Matches(`/^[A-Z]{2}$/`)            |
| `landmark`     | Optional          | IsOptional, IsString, MaxLength(200)         |

Country regex means exactly two uppercase letters, not membership in an ISO country registry. Postal regex allows letters, digits, spaces, and hyphens of length 3–12; it is not an India-specific PIN validator. A whitespace-only value can meet some of these length/character rules; no trimming is configured.

```json
{
  "fullName": "Guest",
  "phone": "+919876543210",
  "addressLine1": "One Street",
  "city": "Delhi",
  "state": "Delhi",
  "postalCode": "110001",
  "country": "IN"
}
```

### 12.4 OrderItemCustomizationDto

| Field         | Optionality | Validation                                                         | Not enforced                                            |
| ------------- | ----------- | ------------------------------------------------------------------ | ------------------------------------------------------- |
| `text`        | Optional    | IsOptional, IsString                                               | Length, HTML escaping, content restrictions             |
| `images`      | Optional    | IsOptional, IsArray, IsString(each:true)                           | URL format, storage host, file existence, maximum count |
| `spotifyLink` | Optional    | IsOptional, IsString, Matches(`/^https:\/\/open\.spotify\.com\//`) | Full URL/path/resource validation                       |

All have ApiPropertyOptional with examples. Service capability checks are separate from these format decorators.

### 12.5 CreateOrderItemDto

| Field           | Required/optional | Validation and transformation                                     |
| --------------- | ----------------- | ----------------------------------------------------------------- |
| `productId`     | Required          | IsMongoId                                                         |
| `variantId`     | Optional          | IsOptional, IsMongoId                                             |
| `quantity`      | Required          | IsInt, Min(1), Max(MAX_ORDER_QUANTITY=100)                        |
| `customization` | Optional          | ValidateNested, IsOptional, Type(() => OrderItemCustomizationDto) |

The quantity schema has Swagger minimum/maximum. No explicit Type(Number) is present on quantity, but global implicit conversion uses emitted type metadata. A numeric string can transform to a number before validation; frontend should still send JSON numeric quantities.

Example: `{"productId":"66b1c191e25b504f8f123456","quantity":2}`. Variant request shape exists, but its usable identifier is not provided by the current Product variant schema.

### 12.6 CreateOrderDto

| Field           | Intended contract           | Decorators/default                                                                          | Population                          |
| --------------- | --------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------- |
| `customer`      | Required nested CustomerDto | ValidateNested, Type(CustomerDto), ApiProperty                                              | Customer snapshot                   |
| `shipping`      | Required nested AddressDto  | ValidateNested, Type(AddressDto), ApiProperty                                               | Shipping snapshot; billing fallback |
| `billing`       | Optional AddressDto         | IsOptional, ValidateNested, Type(AddressDto)                                                | Billing snapshot if supplied        |
| `items`         | Required 1–100 entries      | IsArray, ArrayMinSize(1), ArrayMaxSize(100), ValidateNested(each), Type(CreateOrderItemDto) | Snapshot source                     |
| `paymentMethod` | Optional enum               | IsOptional, IsEnum(PaymentMethod), initializer COD                                          | Stored payment method               |
| `metadata`      | Optional object             | IsOptional, IsObject                                                                        | Stored opaque metadata or `{}`      |

Important enforcement gap: customer and shipping do not have IsDefined or IsObject. ValidateNested by itself does not require an undefined property to exist. Their required TypeScript marker and Swagger ApiProperty do not ensure missing nested objects fail with a 400. See section 13 for actual consequences.

No frontend prices/totals fields are declared. Full example request is in section 15.

### 12.7 PaginationDto and OrderQueryDto

PaginationDto is defined in `src/shared/dto/pagination.dto.ts`.

| Field    | Default   | Validation/transformation                        |
| -------- | --------- | ------------------------------------------------ |
| `page`   | `1`       | Type(Number), IsInt, Min(1); no explicit maximum |
| `limit`  | `20`      | Type(Number), IsInt, Min(1), Max(100)            |
| `status` | Undefined | OrderQueryDto: IsOptional, IsEnum(OrderStatus)   |
| `sort`   | `newest`  | OrderQueryDto: IsOptional, IsEnum(OrderSort)     |

`OrderSort.NEWEST = 'newest'`; `OLDEST = 'oldest'`. These are not arbitrary MongoDB sort expressions. Example query: `?page=2&limit=5&status=pending&sort=oldest`.

### 12.8 Response DTO inventory

All are in `dto/order-response.dto.ts` and have Swagger decorators only.

| Class                             | Declared properties                                                                                                             | Actual role/gaps                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| OrderItemCustomizationResponseDto | Optional text, images:String[], spotifyLink                                                                                     | Describes personalization output                                                                                            |
| OrderItemResponseDto              | productId, optional variantId, name, optional slug/imageUrl, quantity, unitPrice, subtotal, optional attributes/customization   | IDs are strings; attributes uses additionalProperties string; no money-unit annotation                                      |
| OrderResponseDto                  | orderNumber, status:String, items, pricing:unknown, shipping:unknown, payment:unknown, timeline:unknown[], createdAt, updatedAt | Missing real `billing` field; no typed nested pricing/address/payment/timeline response classes; no status enum declaration |
| CreateOrderResponseDto            | order:OrderResponseDto, accessToken:String                                                                                      | Describes inner create result; description says POST-only token, including replay                                           |

No Order list response DTO, pagination response DTO, error response DTO, UpdateOrderDto, status-update DTO, delete DTO, bulk DTO, or admin DTO exists. Response DTOs omit the global success envelope.

## 13. Validation rules and edge cases

### 13.1 Global settings

Source: `src/common/pipes/global-validation.pipe.ts`.

```ts
super({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
  transformOptions: { enableImplicitConversion: true },
});
```

`transform` produces DTO instances and makes defaults/transformation available to handlers. `whitelist` identifies accepted validated DTO fields; `forbidNonWhitelisted` rejects unknown fields rather than silently accepting them. Implicit conversion can coerce input values to reflected property types before class-validator checks.

Nested Type decorators identify nested classes so their own validators/whitelists can run. `metadata` is only IsObject: its nested keys are not an enumerated nested DTO and remain opaque. Headers are not DTO-validated automatically in these controller signatures.

### 13.2 Complete validation layers

| Layer                      | Rules                                                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Global guard               | Optional supplied Authorization must be well-formed bearer, verify with Firebase revocation check, include phone_number |
| Global pipe: customer      | Name string length, valid phone, optional valid email                                                                   |
| Global pipe: addresses     | Required scalar fields when object supplied, string lengths, phone/email, postal/country regexes                        |
| Global pipe: items         | Array size 1–100; nested IDs MongoId; quantity integer 1–100                                                            |
| Global pipe: customization | Optional string/array-of-strings; Spotify prefix; nested unknown keys rejected                                          |
| Global pipe: checkout      | Optional valid PaymentMethod enum; optional object metadata; unknown fields rejected                                    |
| Global pipe: query         | Positive integer page, bounded positive integer limit, status/sort enums, unknown query keys rejected                   |
| Controller                 | Required UUID-v4 Idempotency-Key on POST                                                                                |
| Access service             | Required 43-character allowed-alphabet guest token on reads; same check for truthy supplied POST token                  |
| Order business rules       | Product exists, active/available; capability flags; selected variant exists/active                                      |
| Order price rules          | Converted unit price nonnegative/safe integer/near-exact hundredths; line and aggregate safe integers                   |
| Replay rules               | Stored fingerprint equals current transformed request fingerprint                                                       |
| Mongoose write             | Embedded required fields, minimums, enum values, root required hashes/snapshots                                         |
| MongoDB                    | Declared unique number and scope/key indexes when installed                                                             |

There are no custom class-validator validators inside Order. Business checks are normal private service methods throwing ApplicationException.

### 13.3 Missing nested object gap

`CreateOrderDto.customer` and `.shipping` are intended required, but have ValidateNested without IsDefined. Missing values can pass nested validation.

- Missing customer: service accesses `dto.customer.phone` while constructing create data inside the try block; the resulting error is broadly converted to 409 `ORDER_CREATE_FAILED` rather than a useful 400, provided earlier item validation/Product lookup succeeded.
- Missing shipping: service supplies undefined shipping and billing fallback; Mongoose required validation fails inside the try block and becomes 409 `ORDER_CREATE_FAILED`.
- Explicit `customer: null` is different: ValidateNested rejects non-object null on the nonoptional field.

The exact final response can depend on earlier checks: a missing customer plus nonexistent Product yields PRODUCT_NOT_FOUND before reaching customer access. Do not document every malformed body as uniformly returning 400.

### 13.4 IsOptional, null, defaults, and coercion

IsOptional skips validators for null/undefined. Thus explicit `paymentMethod: null` can pass DTO enum validation but override the default initializer; Mongoose later rejects required payment.method and service returns 409. Null billing/metadata use nullish fallbacks. Null variantId acts as absent in the truthiness-based variant branch.

Scalar implicit conversion matters: a numeric customization text can become a string and pass IsString; a numeric name/address scalar may also stringify before its length validator. Arrays of primitive image references do not necessarily undergo the same per-element string conversion; the declared IsString(each) still rejects non-string members in the tested contract.

There is no explicit normalization pipe for ID case or whitespace. Name `" "` satisfies IsString and Length(1,120); no IsNotEmpty-after-trim is applied. Optional strings can be empty when their validators permit it. Empty Spotify string fails the prefix regex at the HTTP layer even though direct-service tests can pass it far enough to hit capability checks.

### 13.5 Invalid request examples

| Input fragment/header/query                                 | Expected boundary/result              |
| ----------------------------------------------------------- | ------------------------------------- |
| Missing Idempotency-Key on otherwise valid POST             | Controller 400 `HTTP_400`             |
| Key `86b155a8-7ce8-1fb6-81bd-f183caee6478`                  | Not UUID v4; 400                      |
| `items: []`                                                 | ArrayMinSize; 400                     |
| 101 item lines                                              | ArrayMaxSize; 400                     |
| `quantity: 0`, `101`, or `1.5`                              | Min/Max/IsInt; 400                    |
| `productId: "AbC123xyz0"`                                   | Public Product ID is not MongoId; 400 |
| `country: "in"` or `"IND"`                                  | Regex; 400                            |
| `postalCode: "11@001"`                                      | Regex; 400                            |
| `customer.email: "not-an-email"`                            | IsEmail; 400                          |
| `customization.images: [42]`                                | Per-element IsString; 400             |
| `spotifyLink: "https://example.com/track/1"`                | Prefix regex; 400                     |
| Root `grandTotal: 1`, item `price: 1`                       | Unknown DTO keys; 400                 |
| Query `page=0`, `limit=101`, `sort=-createdAt`              | Query validators; 400                 |
| Missing or malformed guest token on read                    | Access require; 401                   |
| Allowed-format arbitrary token with no orders               | List succeeds empty; detail 404       |
| Empty images array on Product.images customization disabled | Presence capability check; 422        |
| Active product but impossible variantId                     | 422 `VARIANT_UNAVAILABLE`             |
| Legacy Product price `10.251`                               | Service money precision check; 422    |
| Same scope/key, changed customer name                       | Replay fingerprint conflict; 409      |

Validation messages can contain multiple entries and nested field paths. Do not build frontend logic around validator message order. Global filter retains the message string or string array and gives generic HTTP codes where no ApplicationException errorCode exists.

## 14. Controller and endpoint reference

### 14.1 Controller metadata and route inventory

Source: `controllers/order.controller.ts`.

```ts
@ApiTags('Orders')
@Public()
@Controller('orders')
export class OrderController {
  /* create, list, detail */
}
```

| Method/path                | Handler                            | Return before envelope   | Access                                                                |
| -------------------------- | ---------------------------------- | ------------------------ | --------------------------------------------------------------------- |
| `POST /orders`             | `create(dto, key?, token?, user?)` | `{ order, accessToken }` | Public; optional Firebase; required UUID-v4 key; optional guest token |
| `GET /orders`              | `list(token, query)`               | `{ items, meta }`        | Required guest token; optional Firebase has no scope effect           |
| `GET /orders/:orderNumber` | `detail(orderNumber, token?)`      | Mapped Order             | Required matching guest token                                         |

No PATCH, PUT, DELETE, admin, cancellation, status, tracking, refund, upload, or bulk route exists. An unsupported route/method normally produces framework 404 through the global filter; it does not represent an implemented Order business operation.

### 14.2 POST /orders — create or replay

Purpose: create an authoritative snapshot order, or return a matching previously saved order for the same token/key pair.

| Input                  | Requirement/meaning                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| `Content-Type`         | Send application/json for the documented DTO request                                                 |
| `Idempotency-Key`      | Required exact UUID-v4 string; no trimming/case normalization                                        |
| `X-Order-Access-Token` | Optional; reuse a previously retained token to add Order to that scope                               |
| `Authorization`        | Optional Firebase `Bearer <ID token>`; if present, must be valid and have verified-phone claim       |
| Body                   | CreateOrderDto; customer, shipping, items intended required; billing/paymentMethod/metadata optional |
| Query                  | No create query DTO or order-specific behavior                                                       |

Controller checks key then calls `service.create(dto, key, token, user)`. DTO validation occurs before this check and guard before DTO validation.

Success: HTTP 201, global envelope `data: { order, accessToken }`; replay also 201. Response does not include database _id or replay indicator.

| Status | Actual causes                                                                                           |
| ------ | ------------------------------------------------------------------------------------------------------- |
| 201    | Initial success or matching replay                                                                      |
| 400    | DTO validation or invalid/missing key                                                                   |
| 401    | Invalid supplied Firebase header/token/phone claim, or malformed truthy supplied guest token            |
| 404    | Product not found during snapshot                                                                       |
| 409    | Fingerprint conflict, unhandled insert/linkage/generation error, unrecovered duplicate                  |
| 422    | Product unavailable, variant unavailable, forbidden customization, invalid product price, unsafe totals |
| 500    | Non-HTTP error outside broad create try, e.g. initial lookup/Product query or early replay linkage      |

### 14.3 GET /orders — token-scope history

Purpose: retrieve only orders sharing the supplied token hash.

| Input         | Requirement                                                     |
| ------------- | --------------------------------------------------------------- |
| Guest header  | Required, format-valid `X-Order-Access-Token`                   |
| Authorization | Not required; supplied token is still processed by global guard |
| `page`        | Optional integer >=1, default 1                                 |
| `limit`       | Optional integer 1–100, default 20                              |
| `status`      | Optional OrderStatus enum                                       |
| `sort`        | Optional newest/oldest, default newest                          |
| Body          | None                                                            |

Query strings are converted/validated through OrderQueryDto. OrderRepository runs paginated find and count concurrently; service maps items and calls shared paginate().

Success: HTTP 200, envelope data `{ items: OrderResponse[], meta: { page, limit, totalItems, totalPages, hasNextPage, hasPreviousPage } }`. No matching scope is an empty successful list, not 401/404. Page beyond the last page can return empty items while retaining the total; totalPages is zero when totalItems is zero.

Errors: 400 invalid query; 401 malformed/absent guest token or invalid optional Firebase identity; 500 unhandled persistence/mapper error. No idempotency key is required.

### 14.4 GET /orders/:orderNumber — scoped detail

Purpose: return a single saved snapshot only when both number and accessTokenHash match.

| Input           | Requirement                                                      |
| --------------- | ---------------------------------------------------------------- |
| `orderNumber`   | Plain route string; no DTO/regex or identifier pipe applied      |
| Guest header    | Required pattern-valid X-Order-Access-Token matching saved scope |
| Authorization   | Optional but validated if supplied; not an ownership substitute  |
| Query/body      | No Order-specific input DTO                                      |
| Idempotency-Key | Not required                                                     |

Success: HTTP 200, envelope data is mapped Order directly, not `{ order }`.

Errors: 401 for absent/malformed guest credential or invalid supplied Firebase; 404 `ORDER_NOT_FOUND` for no matching number-and-scope pair; 500 for non-HTTP database/mapper errors. A malformed-looking orderNumber is simply queried and generally misses, rather than being rejected as 400.

### 14.5 Related GET /customers/me/orders

This endpoint is outside OrderController but essential for authenticated frontend integration. It is declared in `modules/customers/controllers/customer.controller.ts` under the `Customers` Swagger tag and has ApiBearerAuth('firebase-auth').

Firebase bearer token is required. No guest token or idempotency header is required. CustomerService loads current Customer, queries Orders with `{ _id: { $in: customer.orders } }`, sorts newest first, uses lean, and maps through OrderMapper.

Success: HTTP 200 with envelope `data: OrderResponse[]`. It is an unpaginated array, not the guest-list `{ items, meta }` shape. The query is not filtered by embedded order.customer.customerId. Errors include Firebase 401, Customer missing 404 `CUSTOMER_NOT_FOUND`, and non-HTTP database errors 500.

This route provides authenticated history, not a bearer-only detail endpoint or admin listing. No Order route accepts a Firebase-only detail authorization path.

## 15. API examples

### 15.1 Example assumptions and replacement values

The following fixture is deliberately simple: MongoDB Product `_id` `66b1c191e25b504f8f123456`, name `Tea`, slug `tea`, images `[{ url: "https://example.com/tea.jpg", position: 0 }]`, pricing `10`, status `active`, isAvailable true, and no requested variant/customization. The product must actually exist for the request to succeed.

The example token `_ALPKe0tQ59YIyOWGJpZRg6taslep57L8eQ-hSlisDc` is a real-format deterministic output computed with the **synthetic**, nonproduction secret `documentation-example-secret-not-for-production` and key `86b155a8-7ce8-4fb6-81bd-f183caee6478`. Its SHA-256 is `0d5a35b9c1c06d8dda2a35d62fa1076c7134d0e84b818346096d925ef711b37b`. Do not configure that example secret or treat that token as a production credential. Replace IDs, host, and token with your real catalog/response values.

### 15.2 Guest creation

```http
POST /orders HTTP/1.1
Host: localhost:3001
Content-Type: application/json
Idempotency-Key: 86b155a8-7ce8-4fb6-81bd-f183caee6478

{
  "customer": {
    "name": "Guest",
    "phone": "+919876543210",
    "email": "guest@example.com"
  },
  "shipping": {
    "fullName": "Guest",
    "phone": "+919876543210",
    "addressLine1": "One Street",
    "city": "Delhi",
    "state": "Delhi",
    "postalCode": "110001",
    "country": "IN"
  },
  "items": [
    { "productId": "66b1c191e25b504f8f123456", "quantity": 2 }
  ],
  "paymentMethod": "cod",
  "metadata": { "checkoutSource": "web" }
}
```

Illustrative HTTP 201 response, including the global envelope:

```json
{
  "success": true,
  "timestamp": "2026-09-17T10:00:00.100Z",
  "data": {
    "order": {
      "orderNumber": "ORD-20260917-A1B2C3D4E5F6",
      "status": "pending",
      "timeline": [
        { "status": "pending", "timestamp": "2026-09-17T10:00:00.000Z" }
      ],
      "items": [
        {
          "productId": "66b1c191e25b504f8f123456",
          "name": "Tea",
          "slug": "tea",
          "imageUrl": "https://example.com/tea.jpg",
          "quantity": 2,
          "unitPrice": 1000,
          "subtotal": 2000
        }
      ],
      "pricing": {
        "currency": "INR",
        "subtotal": 2000,
        "discount": 0,
        "shippingFee": 0,
        "grandTotal": 2000
      },
      "shipping": {
        "fullName": "Guest",
        "phone": "+919876543210",
        "addressLine1": "One Street",
        "city": "Delhi",
        "state": "Delhi",
        "postalCode": "110001",
        "country": "IN"
      },
      "billing": {
        "fullName": "Guest",
        "phone": "+919876543210",
        "addressLine1": "One Street",
        "city": "Delhi",
        "state": "Delhi",
        "postalCode": "110001",
        "country": "IN"
      },
      "payment": { "method": "cod", "status": "pending" },
      "createdAt": "2026-09-17T10:00:00.010Z",
      "updatedAt": "2026-09-17T10:00:00.010Z"
    },
    "accessToken": "_ALPKe0tQ59YIyOWGJpZRg6taslep57L8eQ-hSlisDc"
  }
}
```

The body is not a guarantee of specific timestamp spacing; service `now` and Mongoose timestamp assignment need not be identical. No customer object, metadata, internal hashes, transactionId, or root _id appears.

### 15.3 Authenticated creation and scope reuse

Use the same valid body. For a **new** checkout, generate a new UUID-v4 key:

```http
POST /orders HTTP/1.1
Content-Type: application/json
Idempotency-Key: 714bb641-3c75-4f73-9f0a-e2757b48b5d6
Authorization: Bearer <current Firebase ID token>
X-Order-Access-Token: <retained token from an earlier POST>
```

Angle-bracket values are placeholders, not literal headers. With a valid Firebase phone identity, the order stores customerId and adds its _id to Customer.orders. The response still includes the guest token and uses the same create shape. The supplied guest token is returned unchanged and places both orders in the same guest-list scope.

If you intend a retry rather than a new checkout, do not generate the new UUID shown above; retain the original key/body/scope.

### 15.4 Guest list

```http
GET /orders?page=1&limit=20&status=pending&sort=newest HTTP/1.1
X-Order-Access-Token: _ALPKe0tQ59YIyOWGJpZRg6taslep57L8eQ-hSlisDc
```

For brevity, this response demonstrates an empty scope. A populated `items` array contains full mapped Order objects of the same shape as `data.order` in the create example.

```json
{
  "success": true,
  "timestamp": "2026-09-17T10:01:00.000Z",
  "data": {
    "items": [],
    "meta": {
      "page": 1,
      "limit": 20,
      "totalItems": 0,
      "totalPages": 0,
      "hasNextPage": false,
      "hasPreviousPage": false
    }
  }
}
```

With one saved order and default page/limit, meta would be totalItems 1, totalPages 1, and both navigation flags false. Guest history is based on token, not submitted phone or email.

### 15.5 Detail

```http
GET /orders/ORD-20260917-A1B2C3D4E5F6 HTTP/1.1
X-Order-Access-Token: _ALPKe0tQ59YIyOWGJpZRg6taslep57L8eQ-hSlisDc
```

HTTP 200 success uses `{ "success": true, "timestamp": "...", "data": <the full mapped order> }`. Unlike create, it has no data.order wrapper and no accessToken. The complete mapped order structure is shown in section 15.2.

### 15.6 Authenticated history

```http
GET /customers/me/orders HTTP/1.1
Authorization: Bearer <current Firebase ID token>
```

For a Customer with no saved references, the actual shape is:

```json
{
  "success": true,
  "timestamp": "2026-09-17T10:02:00.000Z",
  "data": []
}
```

There are no guest-list pagination fields. Existing references produce an array of full mapped Orders.

### 15.7 Common error examples

Missing key on an otherwise valid create request:

```json
{
  "success": false,
  "timestamp": "2026-09-17T10:03:00.000Z",
  "path": "/orders",
  "statusCode": 400,
  "message": "A UUID v4 Idempotency-Key header is required",
  "errorCode": "HTTP_400"
}
```

Unknown top-level pricing field `grandTotal`:

```json
{
  "success": false,
  "timestamp": "2026-09-17T10:03:00.000Z",
  "path": "/orders",
  "statusCode": 400,
  "message": ["property grandTotal should not exist"],
  "errorCode": "HTTP_400"
}
```

Missing/malformed guest token on list:

```json
{
  "success": false,
  "timestamp": "2026-09-17T10:03:00.000Z",
  "path": "/orders",
  "statusCode": 401,
  "message": "A valid X-Order-Access-Token header is required",
  "errorCode": "HTTP_401"
}
```

Different payload reusing the same scope/key:

```json
{
  "success": false,
  "timestamp": "2026-09-17T10:03:00.000Z",
  "path": "/orders",
  "statusCode": 409,
  "message": "Idempotency-Key was already used with a different request",
  "errorCode": "IDEMPOTENCY_CONFLICT"
}
```

Forbidden customization:

```json
{
  "success": false,
  "timestamp": "2026-09-17T10:03:00.000Z",
  "path": "/orders",
  "statusCode": 422,
  "message": "Image customization is not allowed",
  "errorCode": "IMAGE_CUSTOMIZATION_NOT_ALLOWED"
}
```

Unknown number or mismatched valid-format scope:

```json
{
  "success": false,
  "timestamp": "2026-09-17T10:03:00.000Z",
  "path": "/orders/ORD-20260917-A1B2C3D4E5F6",
  "statusCode": 404,
  "message": "Order not found",
  "errorCode": "ORDER_NOT_FOUND"
}
```

Unexpected non-HTTP error outside the broad create catch uses statusCode 500, message `Internal server error`, and errorCode `INTERNAL_SERVER_ERROR`. Full source-level error inventory is in section 19.

## 16. Status management

### 16.1 Enum values

The Order module's runtime `OrderStatus` enum in `enums/order-status.enum.ts` is authoritative for its schema and query DTO.

| Enum member/value       | Actual reachable initialization/read behavior                                |
| ----------------------- | ---------------------------------------------------------------------------- |
| PENDING / `pending`     | Every new Order starts here; one timeline entry created                      |
| CONFIRMED / `confirmed` | Accepted schema/query value; no Order API changes an order to it             |
| SHIPPED / `shipped`     | Accepted schema/query value; no shipment/tracking update implemented         |
| DELIVERED / `delivered` | Accepted schema/query value; no delivery update implemented                  |
| CANCELLED / `cancelled` | Accepted schema/query value; no cancellation API                             |
| FAILED / `failed`       | Accepted schema/query value; not assigned automatically after create failure |
| RETURNED / `returned`   | Accepted schema/query value; no return workflow                              |
| REFUNDED / `refunded`   | Accepted schema/query value; no refund workflow                              |

There is no `processing` status. Order creation failure does not save a failed-status Order; it either fails before insert or can leave a saved pending Order if later linkage fails.

### 16.2 Declared transition map — not enforced

`ORDER_STATUS_TRANSITIONS` has no consumer in production source. The following adjacency table and state diagram describe the declared constant, not a functioning transition endpoint.

| Current status | Declared next values         | All other next values            |
| -------------- | ---------------------------- | -------------------------------- |
| pending        | confirmed, cancelled, failed | Absent from map                  |
| confirmed      | shipped, cancelled, failed   | Absent from map                  |
| shipped        | delivered, returned          | Absent from map                  |
| delivered      | returned, refunded           | Absent from map                  |
| cancelled      | refunded                     | Absent from map                  |
| failed         | None                         | No declared outbound transitions |
| returned       | refunded                     | Absent from map                  |
| refunded       | None                         | No declared outbound transitions |

```mermaid
stateDiagram-v2
    [*] --> pending: implemented create
    pending --> confirmed
    pending --> cancelled
    pending --> failed
    confirmed --> shipped
    confirmed --> cancelled
    confirmed --> failed
    shipped --> delivered
    shipped --> returned
    delivered --> returned
    delivered --> refunded
    cancelled --> refunded
    returned --> refunded
    note right of pending
        Only initial pending assignment is reachable via Order API.
        All other arrows are an unused declared transition map.
    end note
```

The schema validates membership in the enum, not previous-to-next transitions. Direct writes can move pending to delivered without any OrderService rejection if they otherwise satisfy database/schema constraints. There is no “invalid status transition” error code, self-transition rule enforcement, conditional update, transition transaction, or timeline append method.

### 16.3 Payment statuses and separate legacy constants

Order payment enum is pending/paid/failed/refunded. It is separate from fulfillment status. Creation always sets payment pending irrespective of chosen method. No automated synchronization exists between payment status and Order status.

`src/common/constants/order-status.constant.ts` is a different exported ORDER_STATUS set that lacks failed/refunded. `src/common/constants/payment-status.constant.ts` includes authorized/partially_refunded, which the Order module's payment schema does not accept. Order code uses its local enums, not those shared constants. The shared alternatives are unused by this Order implementation and must not be combined into its API contract.

## 17. Repository layer

Source: `repositories/order.repository.ts`. This repository is a standalone injectable class; it does not extend `src/shared/repositories/base.repository.ts`.

### 17.1 Constructor

Injects `Model<OrderDocument>` using `@InjectModel(Order.name)`. No configuration, Customer provider, transaction/session manager, or Product provider is injected. All database errors propagate to the caller; repository has no catch or exception translation.

### 17.2 create(data: Partial<Order>)

Purpose: insert one Order from service-generated data.

Query/operation: `this.model.create(data)`. Return: `Promise<OrderDocument>`, a hydrated saved Order. Mongoose casting, defaults, validation, and timestamps apply; MongoDB unique-index errors can reject it.

No bulk insert, update-on-conflict, upsert, explicit write concern, session, projection, or rollback is applied. `Partial<Order>` is a compile-time convenience and does not mean required schema fields are optional in storage.

### 17.3 findByIdempotency(accessTokenHash, idempotencyKeyHash)

```ts
return this.model
  .findOne({ accessTokenHash, idempotencyKeyHash })
  .select('+accessTokenHash +idempotencyKeyHash +requestFingerprint')
  .lean<Order>()
  .exec();
```

Purpose: find saved replay candidate by exact scope/key pair. Return: lean Order or null. Explicit `+` selection restores the three fields hidden by schema select:false; fingerprint is required for replay comparison. Normal nonhidden Order fields are also selected, enabling response mapping.

Called before Product lookup, and again only after duplicate-key catch. Does not compare fingerprint itself, lock the record, reserve a key, or validate a user. Unique compound index provides both query support and race protection at later insertion.

### 17.4 findAuthorized(orderNumber, accessTokenHash)

Operation: `findOne({ orderNumber, accessTokenHash }).lean<Order>().exec()`.

Purpose: enforce single-query number-and-scope authorization. Return: lean Order or null. Hidden fields remain unselected; schema select:false does not prevent their use in a query predicate.

The service converts null to ORDER_NOT_FOUND. Repository does not reveal whether orderNumber exists under another token. Unique-number index can locate a candidate efficiently, with token predicate checked on that result. No population/join is performed.

### 17.5 list(accessTokenHash, query)

Filter construction:

```ts
const filter = {
  accessTokenHash,
  ...(query.status ? { status: query.status } : {}),
};
```

Two concurrent operations:

```ts
const [items, total] = await Promise.all([
  this.model
    .find(filter)
    .sort({ createdAt: query.sort === OrderSort.OLDEST ? 1 : -1 })
    .skip((query.page - 1) * query.limit)
    .limit(query.limit)
    .lean<Order[]>()
    .exec(),
  this.model.countDocuments(filter).exec(),
]);
return { items, total };
```

Return: raw lean items plus filtered total. It does not return pagination metadata or map public fields; service does that. Valid enum status strings are truthy. Only exact oldest changes sort to ascending; any other value from an internal caller sorts descending. HTTP validation restricts that value to newest/oldest.

No search, arbitrary sort key, date range, customer filter, aggregation, cursor, projection allowlist, or metadata filter exists. Repository assumes validated page/limit; direct callers must provide sensible values. Failure of either Promise rejects the operation; no partial list/count fallback exists.

### 17.6 Data consistency and exposure

List and count can see slightly different database states under concurrent inserts because there is no session snapshot. Lean reads still fetch customer/address/metadata fields unless hidden by schema; mapper discards disallowed fields after retrieval. This is an API exposure control, not a database-level least-field projection for list/detail.

## 18. Service layer

Source: `services/order.service.ts`. All its methods, including private methods, are covered here. Additional cryptographic helper detail is in sections 7 and 27.

### 18.1 Constructor and CheckoutProduct type

Dependencies: OrderRepository (`orders`), OrderAccessService (`access`), CustomerService (`customers`), and Product Mongoose model (`products`).

Local `CheckoutProduct` is `Omit<Product, 'variants'>` plus root `_id: Types.ObjectId` and variants whose type adds optional `_id`. The type supports the comparison in snapshot but does not change Product schema or generate variant IDs.

### 18.2 create(dto, idempotencyKey, suppliedToken?, user?)

Return type: `Promise<{ order: Record<string, unknown>; accessToken: string }>`.

Execution order is significant:

1. Reuse a truthy supplied token through require(), otherwise derive from key.
2. Hash raw token and key independently.
3. Canonicalize/fingerprint transformed DTO.
4. Query existing scope/key pair. If found, immediately return replay(), outside later try/catch.
5. Deduplicate item productId strings using Set.
6. Convert IDs to ObjectId and fetch selected Product fields in one lean query.
7. Build Map keyed by Product._id.toString().
8. Snapshot each original line in its original order.
9. Sum subtotal and check safe integer.
10. Create a Date `now` for number date/timeline.
11. Enter try: build/order insert with number, hashes, fingerprint, customer snapshot, items, INR pricing, addresses, payment pending, status pending, timeline, metadata.
12. If authenticated, await CustomerService.addOrder(currentCustomerId, savedOrder._id).
13. Map saved Order and return raw token.
14. Catch: if numeric code 11000, re-read pair; if found return replay(); otherwise throw generic 409 ORDER_CREATE_FAILED.

The try boundary is deliberately documented because it changes error behavior. Token checks, fingerprinting, initial replay, Product query, snapshot validation, and total-range checks occur outside it. Generation/insert/customer linkage/new-order mapping occur inside it.

The catch converts **all** unrecovered errors within that block to conflict, not only duplicate errors. It does not log/preserve the original cause, error index name, Mongoose validation detail, or stack in the resulting ApplicationException. Since the global filter only logs non-HTTP exceptions, the translated 409 can conceal a diagnostic cause unless observed at the failure site.

### 18.3 list(rawToken, query)

Requires syntactically valid token, hashes it, asks repository for scoped list/count, maps each item through OrderMapper, returns `paginate(mappedItems, total, query)`.

No user parameter, Customer lookup, Product join, caching, transaction, or custom error catch. Paginate does not mutate queries or query MongoDB; it computes metadata. Required defaults are supplied by the query DTO when entering through HTTP.

### 18.4 detail(orderNumber, rawToken?)

Requires guest token, hashes it, calls findAuthorized with number/hash, throws 404 ORDER_NOT_FOUND when null, otherwise maps Order. No order-number format enforcement or Firebase ownership check.

### 18.5 snapshot(input, product, index)

Inputs: one DTO item, matching Product or undefined, zero-based item index. Output: typed OrderItem.

Validation/order:

1. If no Product, throw 404 PRODUCT_NOT_FOUND with `Product at item ${index} was not found`.
2. If nonactive or unavailable, throw 422 PRODUCT_UNAVAILABLE.
3. Resolve Product customization or `{}` and reject each present disabled customization field in text → images → Spotify order.
4. If input.variantId is truthy, find matching optional `_id` and require isActive; otherwise 422 VARIANT_UNAVAILABLE.
5. Convert selected price through toPaise().
6. Return snapshot including safeMultiply() subtotal and requested customization only when requested is not undefined.

Because checks short-circuit, the first failing rule is returned. A missing Product masks capability/variant/price concerns on that line; failed earlier items stop iteration. Service does not check category status or merge duplicate lines.

### 18.6 primaryImageUrl(images)

Input: Product.images array. Output: optional string. Single reduce over positions picks earliest minimum-position image. Caller: snapshot() when variant image is nullish. No I/O and no fallback placeholder image. An undefined/malformed images array from legacy data can throw before insert try; normal schema supplies an array.

### 18.7 toPaise(value, productId)

Input: selected numeric source price and ID used only in error message. Output: converted nonnegative safe-integer price. Algorithm and tolerance are in section 9. Caller: snapshot(). Error: 422 INVALID_PRODUCT_PRICE with `Product ${productId} has invalid pricing`.

It checks computed arithmetic rather than explicitly `typeof value === 'number'`; trusted current Mongoose Product fields are numeric, but malformed raw legacy values can undergo JavaScript arithmetic coercion. DTO does not accept a source-price input.

### 18.8 safeMultiply(unitPrice, quantity)

Input: converted unit price and submitted validated quantity. Output: product when Number.isSafeInteger(result). Error: 422 ORDER_TOTAL_OUT_OF_RANGE with “Line total exceeds the supported range”. Caller: snapshot().

This helper does not independently require quantity >=1, <=100, or integer. Those are HTTP decorators; internal callers bypassing DTO validation need to honor the contract. No rounding is applied at multiplication stage.

### 18.9 fingerprint(dto)

Returns lowercase hex SHA-256 of canonical(dto). Caller: create() once per call, before idempotency lookup. Does not call access.hash() even though both helpers use SHA-256. Its digest is persisted for matching-retry validation but not exposed.

### 18.10 canonical(value)

Recursive deterministic textual representation for ordinary JSON-like values, sorted object keys and order-preserving arrays. Caller: fingerprint() and recursive calls. Detailed algorithm is in section 8. JSON.stringify cannot handle arbitrary cyclic objects/BigInt; ordinary HTTP JSON does not contain them. Direct internal calls can provide values outside normal JSON and cause an error before the create try block.

### 18.11 replay(order, fingerprint, token, user?)

Compares exact stored fingerprint string. Mismatch throws 409 IDEMPOTENCY_CONFLICT. Match maps stored order and forms `{ order, accessToken: token }`.

Without user, returns that object immediately. With user, returns the CustomerService.addOrder Promise chained to the result. The caller's async create adopts that Promise. It does not reprice, rewrite order.customer, regenerate number, append timeline, update timestamps, or return a replay marker.

`$addToSet` in CustomerRepository avoids duplicate references for the same Customer/order pair. It does not prevent references being added to a different Customer. There is no original-owner comparison or guest-claim policy enforcement.

### 18.12 isDuplicate(error)

Input: unknown error. Output: Boolean. Requires non-null object, `code` property present, and numeric code exactly 11000. Caller: create catch. Does not inspect keyPattern, index name, nested cause, or string `"11000"`.

### 18.13 OrderAccessService methods

Constructor loads secret. derive(key), hash(value), require(raw?), and matches(raw, expectedHash) are all the class methods; their inputs, output formats, algorithms, and unused matching status are documented in section 7. It has no database or Firebase dependency.

### 18.14 Transactions and partial success

No transaction wraps the insert and Customer reference update. If Order insert succeeds and addOrder rejects, Order remains saved, but client gets an error. A retry can find it and retry addOrder without inserting another Order.

CustomerRepository.addOrder does not check matchedCount; updating a nonexistent customer without a database error can resolve successfully without adding a reference. Guard normally upserts current Customer first, but concurrent deletion/manual internal calls remain possible. History reads omit dangling references whose Orders no longer exist; no reconciliation is implemented.

## 19. Error handling

### 19.1 ApplicationException and global filter

`ApplicationException` extends Nest HttpException, stores public errorCode, and passes `{ message, errorCode }` to super. Default status is BAD_REQUEST, but every Order service use supplies its desired status explicitly.

AllExceptionsFilter catches all errors. For HttpException it uses getStatus(); otherwise 500. It returns:

```ts
{
  success: false,
  timestamp: new Date().toISOString(),
  path: request.originalUrl,
  statusCode,
  message: details.message,
  errorCode: details.errorCode,
}
```

For a string HttpException response it uses ERROR_CODES.HTTP_ERROR. For an object response it preserves valid string/string-array message and string errorCode, otherwise falls back to exception.message and `HTTP_${status}`. For non-HTTP errors it returns generic message/internal code and logs method/URL plus Error stack.

ResponseInterceptor only maps successful values; failures do not have `data`. `path` uses originalUrl and therefore includes a query string if present.

### 19.2 Complete Order error inventory

| Status/code                             | Message                                                     | Throw site/condition                                                                  |
| --------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 400 / HTTP_400                          | `A UUID v4 Idempotency-Key header is required`              | OrderController.create missing/invalid UUID-v4 key                                    |
| 400 / HTTP_400                          | Validator-generated string array                            | GlobalValidationPipe DTO/query violations/unknown fields                              |
| 401 / HTTP_401                          | `A valid X-Order-Access-Token header is required`           | OrderAccessService.require missing/malformed credential                               |
| 404 / PRODUCT_NOT_FOUND                 | `Product at item ${index} was not found`                    | snapshot cannot resolve Product; index zero-based                                     |
| 404 / ORDER_NOT_FOUND                   | `Order not found`                                           | detail's number-and-hash lookup returns null                                          |
| 409 / IDEMPOTENCY_CONFLICT              | `Idempotency-Key was already used with a different request` | replay fingerprint mismatch                                                           |
| 409 / ORDER_CREATE_FAILED               | `Unable to create order`                                    | Any unrecovered error in insert/linkage/mapping try block; includes unrecovered 11000 |
| 422 / PRODUCT_UNAVAILABLE               | `Product ${input.productId} is unavailable`                 | Product nonactive or isAvailable falsy                                                |
| 422 / TEXT_CUSTOMIZATION_NOT_ALLOWED    | `Text customization is not allowed`                         | Text present but Product flag not exactly true                                        |
| 422 / IMAGE_CUSTOMIZATION_NOT_ALLOWED   | `Image customization is not allowed`                        | Images present but Product flag not exactly true                                      |
| 422 / SPOTIFY_CUSTOMIZATION_NOT_ALLOWED | `Spotify customization is not allowed`                      | Spotify link present but Product flag not exactly true                                |
| 422 / VARIANT_UNAVAILABLE               | `Variant ${input.variantId} is unavailable`                 | Selected variant not found or inactive                                                |
| 422 / INVALID_PRODUCT_PRICE             | `Product ${productId} has invalid pricing`                  | toPaise precision/sign/range validation fails                                         |
| 422 / ORDER_TOTAL_OUT_OF_RANGE          | `Line total exceeds the supported range`                    | safeMultiply fails                                                                    |
| 422 / ORDER_TOTAL_OUT_OF_RANGE          | `Order total exceeds the supported range`                   | Sum of line subtotals not safe integer                                                |
| 500 / INTERNAL_SERVER_ERROR             | `Internal server error`                                     | Unhandled non-HTTP errors, especially outside create try block or during reads        |

### 19.3 Authentication and related history errors

| Status/code                 | Message                                                  | Source                                                                                        |
| --------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 401 / HTTP_401              | `Bearer token is required`                               | FirebaseAuthGuard protected route, including Customer history; not anonymous Order controller |
| 401 / HTTP_401              | `A valid Bearer token is required`                       | Supplied Authorization has wrong scheme/missing token/extra space-delimited part              |
| 401 / HTTP_401              | `Invalid or expired Firebase ID token`                   | FirebaseTokenService verifyIdToken(token,true) rejects                                        |
| 401 / HTTP_401              | `Firebase account does not have a verified phone number` | Decoded token has no phone_number                                                             |
| 404 / CUSTOMER_NOT_FOUND    | `Customer not found`                                     | CustomerService.requireCustomer during authenticated history                                  |
| 500 / INTERNAL_SERVER_ERROR | Generic internal message                                 | Customer upsert/read/query failure not translated to an HttpException                         |

Bearer scheme comparison is case-insensitive, but header splitting is the exact `header.split(' ')`. Extra pieces or missing token can reject unusual spacing. Authentication runs before Order DTO validation.

### 19.4 Exception classes: present versus absent

OrderController directly constructs BadRequestException; access service directly constructs UnauthorizedException. OrderService uses ApplicationException with 404/409/422 rather than constructing NotFoundException or ConflictException. There is no direct InternalServerErrorException in Order; the global filter maps unhandled non-HTTP errors to 500. No ForbiddenException/admin authorization error or invalid-transition exception exists here.

Do not assume all 409 responses imply a duplicate Order: ORDER_CREATE_FAILED is deliberately broad. Conversely, a create error does not prove no Order exists; customer linkage/mapping can fail after insert.

## 20. Security boundaries

### 20.1 Implemented protections

| Protection                 | Implementation                                                    | Scope of guarantee                                                                        |
| -------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Guest token derivation     | HMAC-SHA256 with server secret and versioned-prefix message       | Predictable key does not locally yield server token without secret                        |
| Credential storage         | Plain SHA-256 of raw token; select:false                          | Raw token not saved or selected from DB; no encryption claim                              |
| Read scope                 | MongoDB equality filter by accessTokenHash, plus number on detail | Number knowledge alone is insufficient for detail                                         |
| Existence masking          | Detail mismatch/absence both ORDER_NOT_FOUND                      | Does not separately expose another scope's number                                         |
| Input validation           | Global whitelist/forbid settings and nested DTO decorators        | Rejects undeclared DTO prices/totals/query options; has missing-object/null/coercion gaps |
| Backend pricing            | Selected Product/variant pricing, never client price              | Client cannot choose calculated price through accepted fields                             |
| Price range checks         | Safe-integer and hundredths checks                                | Avoids unsupported arithmetic results on checked create path                              |
| Snapshot reads             | Saved Order item fields, no Product rejoin                        | Later Product changes do not reprice/relabel snapshots                                    |
| Duplicate prevention       | Prelookup + deployed unique scope/key index + replay fingerprint  | Per exact scope/key, not per cart/person/global UUID                                      |
| Firebase identity          | verifyIdToken(token,true), required phone_number, Customer upsert | Optional authenticated linkage; not admin role authorization                              |
| Response allowlist         | OrderMapper explicit selection                                    | No hashes/fingerprint/customer root/metadata/transactionId/root _id emitted               |
| Logging exposure reduction | RequestLoggingInterceptor logs URL/method/status/duration only    | It does not log body or credential headers in its own code                                |

### 20.2 Limits and sensitive data

Shipping and billing fullName/phone/email/address are returned in guest detail/list and authenticated history. Customization URLs/text are also returned. Thus the raw token protects sensitive personal/order content and should be handled as a credential.

Shared maskEmail/maskPhone helpers exist but are not called by OrderMapper. No field-level encryption, PII masking, retention policy, data erasure route, consent enforcement, or role-based admin access is implemented in Order.

Metadata is omitted from API but stored as Mixed without nested limits. Unknown nested metadata content is not rejected simply because whitelist is enabled. The Order DTO places no maximum lengths on personalization text/URLs or maximum image count. No Order-specific payload-size settings or upload limits exist.

### 20.3 Ownership and replay boundary

Customer linkage is separate from guest authority. Matching replay with user adds the saved Order to that user's Customer.orders array, without verifying original owner. Authenticated history trusts that array. This can expose the saved snapshot to the retrying account even when embedded customerId remains absent/different.

The idempotency key should also be considered sensitive pending-checkout state: with no supplied token, matching body/key can recover the HMAC-derived token by replaying POST. UUID-v4 syntax does not prove a key was generated unpredictably. Avoid placing keys, tokens, or complete request snapshots in analytics URLs/logs.

### 20.4 Missing controls must not be assumed

There is no guest token expiration/revocation, issued-token registry, rotation API, order-owner claim endpoint, administrative permission guard, verified image ownership, Spotify API validation, inventory hold, or enforced throttler guard. CORS limits browser origins but is not authorization for nonbrowser clients. Helmet middleware is configured but does not supply any of these Order business controls.

TLS termination, secure browser storage, external request-size/rate policies, database access control, secret management, and backup policy are deployment/client concerns not established by this module. Section 22's frontend handling advice is guidance for integrating the actual contract, not a claim of an already implemented frontend.

## 21. Swagger documentation

### 21.1 UI and global definitions

`src/main.ts` builds a document titled `Ecommerce API`, description `Public catalog and platform API`, version `1.0`, and mounts Swagger UI at `/docs`. No route prefix changes that path.

It defines named schemes:

| Name                 | Definition                             |
| -------------------- | -------------------------------------- |
| `firebase-auth`      | HTTP bearer, Firebase ID token         |
| `order-access-token` | API key in header X-Order-Access-Token |

Defining schemes does not automatically attach endpoint security requirements. OrderController uses ApiHeader rather than ApiBearerAuth/ApiSecurity for these routes; its metadata describes headers but does not bind the named schemes. CustomerController explicitly uses ApiBearerAuth('firebase-auth').

### 21.2 Route decorator matrix

| Route                     | Operation summary                               | Header decorators                                                               | Response decorators                                                                                                                         |
| ------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| POST /orders              | Create an order from authoritative product data | Idempotency-Key required; Authorization optional; X-Order-Access-Token optional | ApiCreatedResponse(CreateOrderResponseDto), ApiBadRequestResponse, ApiConflictResponse, ApiNotFoundResponse, ApiUnprocessableEntityResponse |
| GET /orders               | List orders in the supplied guest access scope  | X-Order-Access-Token required                                                   | ApiOkResponse(description: Paginated orders), ApiUnauthorizedResponse                                                                       |
| GET /orders/{orderNumber} | Get an order only when the token scope matches  | X-Order-Access-Token required                                                   | ApiOkResponse(OrderResponseDto), ApiUnauthorizedResponse, ApiNotFoundResponse                                                               |

All Order routes appear under `Orders` tag. Create body classes are inferred from typed Body DTO and property decorators. Query metadata comes from OrderQueryDto and inherited PaginationDto. Response customization classes have explicit references through item DTOs.

### 21.3 OpenAPI versus actual response limitations

- Declared successful Order types describe the inner service result, not ResponseInterceptor's success/timestamp/data envelope.
- OrderResponseDto does not declare billing, although mapper emits it.
- Pricing/shipping/payment are unknown and timeline is unknown[], not rich nested response DTOs.
- Status is String rather than a documented enum in OrderResponseDto.
- Guest list has no concrete output model/meta schema.
- Error decorators mostly have no body models, so global filter's errorCode/message/path envelope is not fully specified.
- POST can return authentication 401/outer errors 500 even though those are not all documented by route decorators.
- Required nested customer/shipping in Swagger does not fix missing IsDefined enforcement.

Controller tests assert OpenAPI path existence and customization references; they do not establish a complete accurate schema for every runtime envelope. A new API client should follow this document's concrete runtime shapes rather than assuming every generated response type is exhaustive.

## 22. Frontend integration guide

### 22.1 Checkout data preparation

Use current Product data for presentation, but submit only actual DTO fields. Use response `_id` for item productId. Do not submit Product's public ten-character productId, front-end subtotal/grandTotal/price, payment status, order status, timeline, customerId, or accessTokenHash.

Gather customer and shipping information even for authenticated checkout; Firebase identity does not replace those DTOs. Optional billing is a full AddressDto, not a partial override. Omit billing to copy shipping. Optional paymentMethod defaults to cod; send cod/partial_cod/upi only, understanding that create does not execute payment.

Show customization fields only where Product capability flags permit them. References to already-uploaded images can be submitted, but this backend does not provide the upload flow. Do not build current variant checkout around a presumed variant _id; resolve the schema/API mismatch first.

### 22.2 Stable logical checkout attempt

A logical attempt consists of a stable triple: UUID-v4 key, exact submitted body, and scope choice. Persist enough pending-attempt state to retry that same triple after a timeout/page reload. Generate a new key when intentionally starting a different order or editing the payload for a new attempt.

For the first guest order, omit X-Order-Access-Token unless you already have a legitimate retained token. Once POST succeeds, retain returned accessToken. For later orders in the same guest history, supply it with a new key. A token collection/order-to-token mapping may be necessary if earlier checkouts created independent scopes.

Do not generate a repeated placeholder token such as `a` 43 times: server only checks format for supplied tokens and will accept weak scope credentials. Prefer the server-derived returned token.

### 22.3 Guest sequence

```mermaid
sequenceDiagram
    participant U as User
    participant F as Frontend
    participant API as Order API
    U->>F: Confirm checkout
    F->>F: Generate UUID v4, freeze body and scope choice
    F->>API: POST /orders with stable key/body, optional retained token
    alt Response received
        API-->>F: 201 data.order + data.accessToken
        F->>F: Retain access token and orderNumber securely
        F->>API: GET /orders/:number with returned token
        API-->>F: 200 data is mapped order
        F->>API: GET /orders?page=1&limit=20 with same token
        API-->>F: 200 data.items + data.meta
    else Network outcome unknown
        F->>API: Repeat exact POST triple, not a new UUID
        API-->>F: 201 replay or original error/conflict
    end
```

Token storage is not prescribed by an implemented frontend here. Choose storage consistent with your threat model, prevent leakage to logs/analytics, and remember browser-readable persistence is accessible to injected script. Server has no HttpOnly guest-token cookie endpoint or automatic cookie authentication; it expects a header.

### 22.4 Minimal TypeScript integration example

This is illustrative client code, not an existing source file or a new backend feature. `checkoutBody` must already conform to CreateOrderDto. `apiBaseUrl` must be the actual deployment URL; 3001 in earlier examples was not an application default.

```ts
type PendingCheckout = {
  key: string;
  body: unknown;
  guestToken?: string;
};

const attempt: PendingCheckout = {
  key: crypto.randomUUID(),
  body: checkoutBody,
  guestToken: retainedGuestToken,
};

async function submitSameAttempt(firebaseIdToken?: string) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Idempotency-Key': attempt.key,
  };
  if (attempt.guestToken) headers['X-Order-Access-Token'] = attempt.guestToken;
  if (firebaseIdToken) headers.Authorization = `Bearer ${firebaseIdToken}`;

  const response = await fetch(`${apiBaseUrl}/orders`, {
    method: 'POST',
    headers,
    body: JSON.stringify(attempt.body),
  });
  const envelope = await response.json();
  if (!response.ok || !envelope.success) {
    // Distinguish envelope.errorCode; do not treat every 409 as key conflict.
    throw envelope;
  }
  return envelope.data; // { order, accessToken }
}

async function readGuestOrder(orderNumber: string, accessToken: string) {
  const response = await fetch(
    `${apiBaseUrl}/orders/${encodeURIComponent(orderNumber)}`,
    { headers: { 'X-Order-Access-Token': accessToken } },
  );
  const envelope = await response.json();
  if (!response.ok || !envelope.success) throw envelope;
  return envelope.data; // mapped order directly
}
```

Do not re-run the attempt initializer for a retry. In a real client, preserve the stable snapshot across reloads and separate known failure from uncertain network outcome. Updating Firebase bearer credentials on retry does not affect fingerprint, but current implementation's authenticated replay can change which Customer gets an order reference; do not treat that as a safe claim/transfer protocol.

### 22.5 Authenticated sequence

Acquire current Firebase ID token from your established client authentication workflow; Order has no login/OTP endpoint. Add Authorization on POST. Guest raw token still comes back, so the same guest-detail workflow remains available.

For account history, call GET /customers/me/orders with Firebase bearer; parse envelope.data as an array. Supplying guest header to that route is unnecessary. Sending Firebase bearer to GET /orders does not switch it to account history. Sending invalid bearer on otherwise valid guest reads causes 401 instead of anonymously continuing.

### 22.6 Error and retry policy guidance

| Outcome                       | Integration action consistent with implementation                                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Network timeout/lost response | Preserve and repeat original key/body/token choice; do not assume insert failed                                                  |
| 400                           | Fix invalid request; if body changes, use a new intentional attempt/key, keeping awareness of any earlier uncertain save         |
| 401 guest format              | Verify retained token exactly and correct header; do not substitute random text                                                  |
| 401 Firebase                  | Refresh/fix Firebase credentials or intentionally omit Authorization for guest flow; do not silently claim authenticated success |
| 404 Product                   | Refresh catalog IDs/availability; correct _id usage/case                                                                         |
| 404 detail                    | Check both number and original scope token; no bearer-only fallback exists                                                       |
| 409 IDEMPOTENCY_CONFLICT      | Original pair has a different payload; restore original body for replay or deliberately create a new attempt                     |
| 409 ORDER_CREATE_FAILED       | Investigate partial save/linkage/database cause; exact retry can recover saved Order; do not blindly replace key                 |
| 422                           | Address availability/capability/price/range issue; do not resend frontend prices                                                 |
| 500                           | Potential database/guard/replay issue; exact retry preserves duplicate protection while investigating                            |

Automatic unbounded retries are not implemented or recommended by the code. A bounded client retry strategy must be chosen separately. Idempotency prevents only exact-pair duplicate inserts; it does not guarantee availability or authorize new business operations.

## 23. Environment variables

### 23.1 Direct Order setting

| Variable            | Config property   | Requirement                        | Purpose/missing consequence                                                                              |
| ------------------- | ----------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| ORDER_ACCESS_SECRET | orderAccessSecret | Required string, min 32 characters | HMAC derivation secret; missing/short rejects startup through Joi; consistency required across instances |

The access service's getOrThrow checks property presence, while the environment schema supplies substantive length validation at normal startup. Secret is not logged or returned by Order code. No Order number prefix, shipping fee, currency, item limit, token TTL, or idempotency TTL environment variable exists.

### 23.2 Application and database settings affecting Order

Source: `src/config/validation.ts`, `configuration.ts`, and `src/database/database.providers.ts`.

| Variable                            | Validation/default                                     | Config usage and effect                                                 |
| ----------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------- |
| PORT                                | Required valid port number                             | Listening port; no default 3001 is supplied                             |
| NODE_ENV                            | Required development/test/production                   | nodeEnv; autoIndex enabled only for development                         |
| MONGODB_URI                         | Required string beginning mongodb:// or mongodb+srv:// | database.uri; shared persistence connection                             |
| MONGODB_CONNECT_TIMEOUT_MS          | Positive integer, default 10000                        | connectTimeoutMS                                                        |
| MONGODB_SOCKET_TIMEOUT_MS           | Positive integer, default 45000                        | socketTimeoutMS                                                         |
| MONGODB_SERVER_SELECTION_TIMEOUT_MS | Positive integer, default 10000                        | serverSelectionTimeoutMS                                                |
| MONGODB_RETRY_ATTEMPTS              | Integer >=0, default 5                                 | Nest Mongoose connection retryAttempts                                  |
| MONGODB_RETRY_DELAY_MS              | Positive integer, default 2000                         | Connection retryDelay                                                   |
| MONGODB_MIN_POOL_SIZE               | Integer >=0, default 0                                 | minPoolSize                                                             |
| MONGODB_MAX_POOL_SIZE               | Positive integer, default 10                           | maxPoolSize                                                             |
| MONGODB_MAX_IDLE_TIME_MS            | Positive integer, default 60000                        | maxIdleTimeMS                                                           |
| MONGODB_WAIT_QUEUE_TIMEOUT_MS       | Positive integer, default 5000                         | waitQueueTimeoutMS                                                      |
| FRONTEND_URL                        | Required string                                        | Validated but not consumed by the current frontendOrigins configuration |

Missing required variables abort environment validation. Omitted optional database settings receive Joi defaults. Invalid values also abort startup. Database connection failures follow configured connection retry behavior; these are not checkout-level application retry loops.

`configuration.ts` hardcodes allowed origins to `https://harshhasthkala--harsh-hasthkala-c2d79.asia-southeast1.hosted.app` and `http://localhost:3000`. Changing FRONTEND_URL does not alter that array. Credentials-enabled CORS and this mismatch are relevant when debugging browser checkout failures.

### 23.3 Firebase settings: global startup/auth/storage dependencies

| Variable                | Requirement           | Purpose                                                                            |
| ----------------------- | --------------------- | ---------------------------------------------------------------------------------- |
| FIREBASE_PROJECT_ID     | Required string       | Service-account projectId                                                          |
| FIREBASE_CLIENT_EMAIL   | Required email string | Service-account clientEmail                                                        |
| FIREBASE_PRIVATE_KEY    | Required string       | Service-account privateKey; loader replaces literal escaped `\n` with real newline |
| FIREBASE_STORAGE_BUCKET | Required string       | Firebase app default storage bucket; bucket provider used by storage utility       |

AuthModule initializes Firebase providers globally, so these are required for normal application startup even if only guest checkout is used. Missing variables fail Joi validation; malformed credential values can fail SDK initialization. Supplying a valid Firebase ID token then uses the configured Auth provider for verification/revocation checking.

Order does not directly read FIREBASE_* or write files to that bucket. The storage dependency exists through global Auth infrastructure, not through an Order upload path. Test setup/mocks can replace these dependencies and do not demonstrate valid production credentials.

### 23.4 Configuration validation helper

`validateEnvironment(config)` calls Joi validation with abortEarly false and convert true, unknown variables allowed. On error it throws `Error('Environment validation failed: ...')`; on success returns converted/defaulted values for ConfigModule processing. It validates URI prefix, not database connectivity, and private-key presence, not real credential validity.

Never put actual secrets in this document, diagnostics shared with users, or application examples. The synthetic token fixture in section 15 is not sourced from environment files.

## 24. Performance considerations

### 24.1 Already implemented

| Mechanism                      | Source                               | Benefit and limit                                                                                       |
| ------------------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Batched checkout Product query | create() Set + `$in`                 | One lookup for all lines instead of one per line; exact-string dedup only                               |
| Product projection             | create().select(...)                 | Avoids unneeded Product category/SEO/descriptions/etc.; includes entire selected variants/images arrays |
| Lean Product/Order reads       | Service query and repository methods | Reduces hydrated-document overhead; no full Mongoose document methods on reads                          |
| Guest compound indexes         | OrderSchema.index declarations       | Equality filter + chronological sorting; need actual deployed indexes                                   |
| Unique indexes                 | Order schema                         | Race protection and replay/number lookup support                                                        |
| Pagination                     | Guest list skip/limit; limit <=100   | Bounds response document count, not per-document personalization/metadata payload size                  |
| Concurrent find/count          | repository Promise.all               | Overlaps database operations; no transactional consistency guarantee                                    |
| Snapshot reads                 | OrderMapper over saved items         | No Product population or lookup on list/detail                                                          |
| Connection pool/timeouts       | createMongooseOptions                | Shared configurable bounds on MongoDB connection resources                                              |
| Compression                    | bootstrap middleware                 | Compression middleware enabled; exact response/network benefit depends on negotiated runtime behavior   |
| Config cache                   | ConfigModule cache true              | ConfigService lookup caching configured globally                                                        |

### 24.2 Scaling caveats present in this implementation

No Order application cache, event-driven read model, cursor pagination, sharding strategy, async checkout queue, rate guard, or archival job exists. Product-module catalog caches are not consulted by checkout. That bypass ensures this workflow queries database values but adds database workload.

Guest deep offsets degrade versus shallow pages; countDocuments is requested for every list. CreatedAt-only sorting lacks a stable tie-breaker. Count/list can drift under concurrent writes. Customer history is unpaginated and its Customer.orders array grows with linked Orders; it queries all referenced IDs and returns full mapped snapshots.

Item count is bounded at 100 and quantity at 100 per line over HTTP, but customization strings/image counts and opaque metadata are not similarly bounded. Large individual documents can still cost memory/serialization/database capacity. MongoDB document constraints and adapter limits are not replaced by DTO limits.

Fingerprints recursively serialize the complete DTO, including metadata; that work scales with input size. Primary-image selection is linear in images; variant lookup is linear in selected Product's variants per line. Batched Product lookup eliminates network N+1, not every per-line in-memory traversal.

Supplying Authorization on public reads adds Firebase verification and a Customer upsert before history logic, even when identity is unused. Omitting unnecessary Authorization on purely guest requests avoids that implemented work; this is not a recommendation to bypass authentication where it is required.

## 25. Debugging guide

### 25.1 Starting points

First record method/path, HTTP status, envelope.errorCode, and whether the client received a response or had an uncertain network outcome. Keep raw tokens, full PII bodies, and credentials out of shared logs. Correlate timing with RequestLoggingInterceptor and read non-HTTP stacks from AllExceptionsFilter.

The logging interceptor reads `response.statusCode` when its RxJS finalizer runs; it does not coordinate that value with the exception filter. On failure, do not assume its logged status is the final status sent after filtering. Guard failures happen before interceptors, so this interceptor is not a complete audit of every rejected request. The actual HTTP response and failure envelope are the authoritative client-visible result.

For 409 ORDER_CREATE_FAILED, inspect the exact failing operation inside OrderService.create() with an appropriate local debugger or controlled diagnostics: generic translation does not retain original cause. Check database state before assuming failure means no Order was inserted. Do not begin by deleting rows or resetting keys.

### 25.2 Duplicate Orders

Inspect:

1. Whether frontend generated a new UUID on retry/double-click.
2. Whether original and retry sent the same token choice/value.
3. Exact key casing/whitespace and payload changes.
4. Actual unique indexes via `db.orders.getIndexes()`; production autoIndex is false.
5. Consistent ORDER_ACCESS_SECRET across processes and deployments.
6. Whether secret rotated between no-token attempts.

Debug sites: controller UUID check; create() raw-token selection/hash/prelookup; OrderRepository.findByIdempotency(); schema compound unique index; isDuplicate()/catch recovery.

Different key or scope is not a duplicate to the implemented idempotency system. Repeated Product lines inside one Order are a separate issue: snapshot preserves input lines by design.

### 25.3 Invalid access token or empty guest history

Verify header is X-Order-Access-Token, not Authorization, query token, or cookie. Raw value must be exactly 43 allowed characters, no `Bearer ` prefix, whitespace, or base64 padding. Use data.accessToken from POST; do not use accessTokenHash from database.

401 means format/absence or optional Firebase failure; 200 empty guest list means format passed but no matching scope/filter/page; 404 detail means number+hash pair missed. Check original scope and status filter before concluding data loss.

Debug sites: order.constants.ts regex/header constant; OrderAccessService.require()/hash(); repository filters. `matches()` is not involved. No token-expiry mechanism exists, so “expired guest token” is not an implemented error explanation.

### 25.4 Missing idempotency key

Verify outbound headers on the actual POST after proxies/client wrappers. Key must be UUID v4, not an order number/cart ID/UUID v1. Headers names are case-insensitive at HTTP boundary; header values are exact strings. Manual controller check happens after DTO validation, so body errors may be returned first.

Debug site: OrderController.create(). Swagger marks Idempotency-Key required, but this check is the executable requirement. Service-only tests bypass it.

### 25.5 Pricing mismatch

Inspect selected Product pricing/variant price in database and calculate current `round(value * 100)` exactly. Establish whether stored catalog numbers are already paise; existing Product documentation and Order conversion are inconsistent. Check nullish variant fallback, zero-price values, and whether a requested variant actually matched.

Do not compare old Order price to current Product price as if they should always agree: snapshots and replay intentionally keep captured price. Check whether displayed Order money is divided by 100 exactly once. Inspect toPaise precision tolerance and safeMultiply/range checks for 422s. Direct Product mock decimal values do not prove schema-valid Product writes.

Debug sites: Product.pricing schema integer validator, DTO request IDs, snapshot price selection, toPaise(), pricing construction, mapper output. No shipping/tax/discount logic can explain a nonzero charge because all create-path discount/shipping fields are zero and no tax field exists.

### 25.6 Product not found or variant unavailable

Use MongoDB Product `_id`, not public ten-character Product.productId. Preserve normal lowercase ObjectId text to match service's Map key. Confirm selected product is active and isAvailable. For variant failure, inspect actual stored variant `_id`; normal ProductVariantSchema disables it and API response does not expose it. SKU is not a supported variantId fallback.

Debug sites: create() ObjectId conversion/Map and snapshot() byId lookup/variant find. PRODUCT_NOT_FOUND item number is zero-based. Product found in MongoDB but not in Map can indicate identifier-case mismatch.

### 25.7 Order not found

Detail queries both number and scope. Check exact number, original token, correct database/deployment, and whether initial creation actually saved. A valid Firebase identity is insufficient for this route. Customer history may contain the Order through references but guest detail still needs its scope token.

Debug sites: detail(), findAuthorized(), access hash computation. The error deliberately does not distinguish another scope's Order from absence; no unscoped public lookup should be introduced for debugging.

### 25.8 Customization or snapshot issues

Check Product capability Booleans exactly true. Even empty images/text presence can trigger capability checks. Validate Spotify prefix and image-string element types. For text-only customization, Mongoose can materialize images:[]; that is persistence default behavior, not proof client sent an image request.

For primary image, inspect position values and ties; no primary flag is used. Broken image URL means saved reference may point to removed/changed external storage. Order stores no image binary. Metadata/customer/transactionId absent from API is mapper policy, not necessarily missing persistence. Billing visible in JSON but absent from generated OpenAPI is a DTO documentation gap.

Debug sites: customization DTO, snapshot() presence gates, primaryImageUrl(), embedded schemas, OrderMapper.toResponse(). FirebaseStorageService is not called by current Order requests.

### 25.9 Authenticated history misses an Order

Inspect Customer.orders reference array and whether create had a valid Authorization token. A saved embedded customerId alone is not the history filter. If insert succeeded but addOrder failed, retry original attempt under controlled handling; replay can append the reference. Check whether referenced Order still exists.

Debug sites: FirebaseAuthGuard request.user; AuthenticatedCustomerService.findOrCreate(); create()/replay() addOrder calls; CustomerRepository `$addToSet`; CustomerService.listOrders() `_id $in` query.

Do not assume setting customer.customerId in database repairs history. Conversely, adding a reference can expose an Order in that Customer's history without changing embedded customerId. Any repair should follow an explicit ownership policy; none is defined by this module.

### 25.10 Unexpected 409, 500, or invalid body accepted

409 ORDER_CREATE_FAILED can hide Mongoose required-field validation, customer write failure, number generation/collision, or response mapping error. 500 can indicate initial idempotency query, Product query, guard/customer upsert, read query, malformed legacy shape, or early replay linkage failure outside broad catch.

Missing nested customer/shipping can pass DTO validators because IsDefined is absent. Explicit null paymentMethod passes IsOptional but fails storage requirement. Numeric scalar text may transform to string before validation. Reproduce with installed class-transformer/class-validator and GlobalValidationPipe settings, not plain object assumptions.

Debug sites: GlobalValidationPipe; CreateOrderDto decorators/default; precise create() try boundary; AllExceptionsFilter.getErrorDetails(). Do not “fix” unexplained responses by changing this documentation's status table without checking those boundaries.

### 25.11 Browser CORS and deployment startup

If browser cannot read response but server logs show route execution, inspect CORS/preflight and actual hardcoded origins. FRONTEND_URL is required in environment but ignored by frontendOrigins loader. Network-layer CORS failure is not an Order service errorCode.

For startup failure, inspect environment validation, Firebase credential initialization, MongoDB connectivity/timeouts, and compiled imports. Guest-only use does not remove Firebase startup dependencies. For duplicate behavior only in production, check indexes before code changes because development autoIndex differs.

## 26. Complete request lifecycle

### 26.1 End-to-end successful checkout walkthrough

1. User confirms checkout in a client UI. The backend contains no frontend/cart implementation; client supplies a DTO-compatible snapshot.
2. Client creates a UUID-v4 Idempotency-Key and freezes body plus existing-token choice for retries.
3. Request reaches Express/Nest application. Bootstrap middleware applies configured Helmet/compression/CORS behavior.
4. Global FirebaseAuthGuard checks @Public metadata. No Authorization permits guest request. Supplied Authorization is parsed, verified using Firebase with revocation check, requires phone_number, then upserts Customer and attaches request.user.
5. Logging interceptor records start time; response interceptor installs success mapping.
6. GlobalValidationPipe transforms request to DTO instances, applies defaults/implicit conversion, and validates accepted nested/scalar fields/unknown keys.
7. OrderController.create checks UUID-v4 header and forwards body, key, guest token, current user.
8. Service reuses pattern-valid supplied token or HMAC-derives raw token from key/secret.
9. Service hashes raw token/key and computes canonical-body fingerprint.
10. Repository checks token/key pair, explicitly selecting hidden fingerprint. Existing match uses replay and skips Product lookup; different fingerprint returns conflict.
11. For new pair, service deduplicates Product ID strings and performs one projected lean Product query.
12. Each line resolves Product, validates active/available, checks requested customization flags, optionally matches variant by `_id`, and captures item snapshot.
13. Service converts source price with `*100`, checks precision/range, safely multiplies quantity, then checks aggregate subtotal.
14. Service constructs now/number and initializes customer, addresses, INR pricing, pending payment/status, one pending timeline entry, metadata.
15. OrderRepository.create asks Mongoose/MongoDB to save. Defaults/casts/schema validations/timestamps and installed unique indexes apply.
16. If authenticated, CustomerService.addOrder updates Customer.orders via `$addToSet`; no transaction includes Order insert.
17. OrderMapper emits public snapshot and service returns it with raw token.
18. ResponseInterceptor wraps `{ success: true, timestamp, data }`. Controller's create status is 201 even for replay.
19. Logging finalizer emits method, original URL, status, elapsed milliseconds. Client retains token/number and pending-attempt result.

### 26.2 Full sequence with shared infrastructure

```mermaid
sequenceDiagram
    participant F as Frontend
    participant G as Global FirebaseAuthGuard
    participant V as GlobalValidationPipe
    participant C as OrderController
    participant S as OrderService
    participant A as OrderAccessService
    participant P as Product Mongoose model
    participant R as OrderRepository
    participant DB as MongoDB
    participant CS as CustomerService/Repository
    participant M as OrderMapper
    participant I as ResponseInterceptor
    F->>G: POST /orders, headers and JSON
    opt Firebase Authorization supplied
        G->>G: Verify ID token and phone_number
        G->>DB: Upsert Customer
        G->>G: Attach request.user
    end
    G->>V: Public route permitted
    Note over V,I: Interceptors wrap the pipe/handler execution
    V->>V: Transform, default, whitelist, validate
    V->>C: DTO and extracted parameters
    C->>C: Require UUID-v4 key
    C->>S: create(dto, key, guestToken, user)
    S->>A: Select raw token; SHA-256 token/key
    S->>S: Canonical request + SHA-256 fingerprint
    S->>R: Find scope/key pair
    R->>DB: findOne with hidden fields selected
    DB-->>S: No existing order for new path
    S->>P: Find all Product _ids, select, lean
    P->>DB: Batched Product query
    DB-->>S: Checkout Products
    S->>S: Validate each Product/customization/variant
    S->>S: Snapshot and safe-integer totals
    S->>R: Create initialized Order
    R->>DB: Insert with schema + unique indexes
    DB-->>S: Saved Order
    opt Authenticated user
        S->>CS: addOrder(customerId, order._id)
        CS->>DB: Customer updateOne with addToSet
    end
    S->>M: toResponse(savedOrder)
    M-->>S: Public Order
    S-->>I: order plus raw accessToken
    I-->>F: HTTP 201 success envelope
```

Error branches skip success mapping and reach AllExceptionsFilter. On duplicate-key insert, service re-reads scope/key and compares fingerprint. No status update, storage upload, payment request, inventory mutation, or notification is hidden inside this lifecycle.

### 26.3 Read lifecycle

Guest reads execute the same global guard/interceptor/pipe infrastructure, then service require()/hash() and scoped Order queries. They do not derive tokens using the secret, fetch Products, update timeline, verify payment, or mutate Order. A supplied Firebase header can still cause Customer upsert in the guard even though Order read handler ignores identity.

Customer history follows protected guard → current user → CustomerService.requireCustomer → Order `_id $in` lean query → OrderMapper → common success envelope. Its authorization/data shape are distinct from guest listing.

## 27. Internal and shared helper reference

### 27.1 All Order-local helper methods

| Helper                       | Inputs                                   | Output                            | Algorithm/callers                                                                                |
| ---------------------------- | ---------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------ |
| OrderAccessService.derive    | Exact key string                         | Raw 43-character token            | HMAC-SHA256(secret, `order-access:v1:${key}`), base64url; create when no truthy supplied token   |
| OrderAccessService.hash      | String                                   | 64-character hex digest           | SHA-256 UTF-8; create token/key hashes and require                                               |
| OrderAccessService.require   | Optional raw string                      | `{ raw, hash }` or 401            | Token regex + hash; create supplied scope/list/detail                                            |
| OrderAccessService.matches   | Raw string, expected hex hash            | Boolean                           | SHA-256 raw, decode hex Buffers, equal length, timingSafeEqual; no production callers            |
| OrderService.snapshot        | DTO line, Product/undefined, index       | OrderItem or business error       | Product/capability/variant checks and field copy/price calculation; create item map              |
| OrderService.primaryImageUrl | Product image array                      | URL/undefined                     | Reduce minimum position with first tie retained; snapshot fallback                               |
| OrderService.toPaise         | Numeric price, ID for errors             | Nonnegative safe integer          | round(*100), precision tolerance/range check; snapshot                                           |
| OrderService.safeMultiply    | Unit price, quantity                     | Safe integer subtotal             | Multiply + safe-integer check; snapshot                                                          |
| OrderService.fingerprint     | DTO                                      | SHA-256 hex                       | canonical + crypto digest; create                                                                |
| OrderService.canonical       | Unknown JSON-like value                  | Canonical text                    | Recursive arrays/order, object keys sorted, JSON primitive/null fallback; fingerprint/recursion  |
| OrderService.replay          | Order, fingerprint, token, optional user | Result or Promise/result/conflict | Compare fingerprint, map, optionally add Customer reference; create prelookup/duplicate recovery |
| OrderService.isDuplicate     | Unknown error                            | Boolean                           | Non-null object and numeric code 11000; create catch                                             |
| OrderMapper.toResponse       | Order                                    | Record<string,unknown>            | Explicit public fields and item ID strings; create/replay/list/detail/customer history           |

There are no extra functions in an Order utils folder; no such folder exists. Inline callbacks in create, snapshot, mapper, canonical, image selection, and repository queries implement the listed steps rather than additional exported APIs.

### 27.2 Order number and pagination helpers

| Helper/type          | Inputs/output                                            | Actual callers and behavior                                                                          |
| -------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| generateOrderNumber  | Date default now → public number                         | OrderService.create and shared utility test; UTC date plus 6 random bytes hex                        |
| paginate<T>          | items, totalItems, PaginationDto → PaginatedResult<T>    | OrderService.list; totalPages ceil(total/limit), hasNext page<pages, hasPrevious page>1              |
| getPaginationOptions | PaginationDto → `{ skip, limit }`                        | Available in shared helper, not called by OrderRepository; repository inlines identical skip formula |
| PaginationOptions    | skip/limit type                                          | Shared declaration, not Order query validation                                                       |
| PaginationMeta       | page, limit, totalItems, totalPages, navigation Booleans | Shared result metadata contract                                                                      |
| PaginatedResult<T>   | items + meta                                             | OrderService.list return type                                                                        |

For zero matches, totalPages is 0. For page 2 with zero matches, hasPreviousPage is still true because it is calculated from page alone. No helper clamps a requested page to last page or throws for beyond-end pagination.

### 27.3 HTTP/decorator/filter helpers used in the request boundary

| Helper/method                       | Inputs/output                             | Behavior/caller                                                                                   |
| ----------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Public()                            | No args → class/method metadata decorator | SetMetadata('isPublic', true); OrderController marker, consumed by FirebaseAuthGuard              |
| CurrentUser                         | Nest parameter decorator → request.user   | Extracts AuthenticatedRequest user; create handler only within Order                              |
| GlobalValidationPipe constructor    | No args → configured ValidationPipe       | Transform/whitelist/forbid/implicit settings; APP_PIPE                                            |
| ResponseInterceptor.intercept       | Context, next CallHandler → Observable    | RxJS map to success envelope; APP_INTERCEPTOR                                                     |
| RequestLoggingInterceptor.intercept | Context, next → Observable                | Starts Date.now, logs in finalize; APP_INTERCEPTOR                                                |
| AllExceptionsFilter.catch           | Exception, ArgumentsHost → response write | Determines HTTP status, delegates detail selection, logs non-HTTP, sends failure JSON; APP_FILTER |
| AllExceptionsFilter.getErrorDetails | Unknown exception → message/errorCode     | HTTP body/string checks or generic internal fallback; private catch helper                        |
| ApplicationException constructor    | Message, errorCode, status default 400    | Custom HttpException body; service business errors                                                |

### 27.4 Auth/customer/config/database helper path

| Helper                                    | Inputs/output                                        | Order-related behavior                                                                                   |
| ----------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| FirebaseAuthGuard.canActivate             | ExecutionContext → Promise<Boolean>                  | Reflects public metadata, parses optional bearer, verifies identity, findOrCreate, attaches user         |
| FirebaseTokenService.verify               | Token → FirebaseIdentity                             | verifyIdToken(token,true); requires phone_number; name trimmed or Customer fallback                      |
| AuthenticatedCustomerService.findOrCreate | FirebaseIdentity → AuthenticatedUser                 | Upsert by firebaseUid; set phone every time; setOnInsert uid/name/orders=[]; return customer ID/identity |
| CustomerService.addOrder                  | Customer ID, Order ObjectId → Promise<void>          | Delegates to CustomerRepository.addOrder                                                                 |
| CustomerRepository.addOrder               | Customer ID, Order ObjectId → Promise<void>          | updateOne `_id` + `$addToSet.orders`; no matchedCount check                                              |
| CustomerService.listOrders                | Customer ID → mapped Order array                     | requireCustomer, query referenced Order IDs newest first lean, map                                       |
| CustomerService.requireCustomer           | Customer ID → Customer/404                           | Private findById + throwNotFound; authenticated history                                                  |
| CustomerService.throwNotFound             | No args → throws                                     | 404 CUSTOMER_NOT_FOUND                                                                                   |
| CustomerRepository.findById               | Customer ID → hydrated Customer/null                 | History reference lookup                                                                                 |
| configuration default factory             | Environment → ApplicationConfig                      | Maps secret/database/Firebase, hardcodes origins                                                         |
| validateEnvironment                       | Environment record → validated/defaulted environment | Joi conversion/defaults, aggregated validation error                                                     |
| createMongooseOptions                     | ConfigService → connection options                   | Reads config, autoIndex only development, retryWrites true, pool/timeouts                                |

CustomerService.getMe/updateMe/toResponse and CustomerRepository.updateName handle profile operations, not Order creation/history internals; no Order method calls them. Firebase provider factories initialize/reuse Firebase app and expose Auth/bucket using symbols; the storage utility methods are available but not executed by Order, as detailed in section 11.

### 27.5 Nearby helpers not used by Order

Shared BaseRepository, search/sort/date helpers, generateSlug, maskPhone, maskEmail, IdentifierValidationPipe, roles decorator, shared ORDER_STATUS/PAYMENT_STATUS constants, Product caches/services/repository, and FirebaseStorageService are not called by Order business code. Their mere presence does not establish search/admin authorization/masking/uploads/inventory or status enforcement.

Product `generateProductId()` is a schema default for the catalog public identifier and is unrelated to generateOrderNumber or checkout productId selection. It is not invoked as an Order helper.

## 28. Cross-module dependencies

### 28.1 Dependency matrix

| Dependency                   | Wiring/source                                                                     | Actual interaction                                                                                       |
| ---------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Product schema/model         | OrdersModule.forFeature(Product.name, ProductSchema); InjectModel in OrderService | Batched authoritative query and snapshot input; no ProductService import                                 |
| Product status constants     | common/constants/product-status.constant.ts                                       | ACTIVE equality required for checkout                                                                    |
| CustomersModule              | Direct module import; exported CustomerService                                    | Authenticated create/replay appends references; CustomerService also queries Order history independently |
| CustomerRepository/model     | Indirect via CustomerService                                                      | `$addToSet` Order IDs; related history reference lookup                                                  |
| AuthModule                   | AppModule global guard and providers                                              | Optional Firebase identity on public Order controller; required identity for Customer history            |
| ConfigModule                 | Global ConfigService, cache true                                                  | Access secret; shared DB/Firebase/bootstrap settings                                                     |
| DatabaseModule/Mongoose      | Root connection plus feature model registration                                   | Orders/products/customers persistence, lean reads, unique indexes                                        |
| Shared order-number utility  | Direct generateOrderNumber import                                                 | Human-facing random/date identifier                                                                      |
| Shared pagination DTO/helper | Direct PaginationDto extension and paginate import                                | Query defaults/validation and list metadata                                                              |
| Common ApplicationException  | Direct service import                                                             | Structured business error codes/statuses                                                                 |
| Common global HTTP providers | APP_PIPE/APP_FILTER/APP_INTERCEPTOR in AppModule                                  | DTO enforcement and actual success/failure envelopes/logging                                             |
| Firebase Storage             | AuthModule exports service/bucket, no Order injection                             | Available infrastructure only; customization remains references                                          |
| Category                     | No Order import/provider/query                                                    | Product has catalog category, but checkout does not verify category or update counts                     |
| Wishlist                     | No Order import/provider interaction                                              | No automatic move/clear after checkout                                                                   |
| Inventory                    | Product schema has hidden stockReference, not used by checkout                    | No reservation, stock validation, or stock mutation                                                      |
| Health/database services     | App infrastructure, not Order service dependencies                                | Operational health can help diagnose connection trouble; not checkout business flow                      |

### 28.2 Customer module relationship without Nest circular import

OrdersModule imports CustomersModule. CustomersModule registers Order schema and imports OrderMapper/response DTO as source-level dependencies, but does not import OrdersModule as a Nest module. There is no forwardRef call or service-to-service circular dependency in this pair.

```mermaid
flowchart TD
    APP[AppModule] --> OM[OrdersModule]
    APP --> CM[CustomersModule]
    APP --> AUTH[AuthModule]
    OM --> CM
    OM --> OS[OrderService]
    OS --> CS[CustomerService]
    CM --> CS
    CS --> ORDM[Order model registered in CustomersModule]
    CS -. static mapping .-> MAP[OrderMapper source]
    AUTH --> GG[Global FirebaseAuthGuard]
    GG --> ACS[AuthenticatedCustomerService]
    ACS --> CUST[(Customer collection)]
```

Data dependencies are more tightly coupled than the module export suggests: Customers history relies on the same OrderMapper and Order schema. Changing response projection can affect both guest reads and account history; changing ownership/linkage must assess both the embedded customerId and reference-array authorization path.

### 28.3 Extension boundaries

If extending this module, distinguish existing behavior from new design decisions. Admin authorization, status transition enforcement, payment verification, variant selection repair, price-unit repair, token lifecycle, file ownership, inventory semantics, and transactional customer linkage require implementation choices not supplied by current code.

For example, adding a status endpoint requires a DTO, actual permission boundary, consumer of ORDER_STATUS_TRANSITIONS, consistent root/timeline update, and concurrency/error policy. Simply using the existing enum does not enforce transitions. Removing @Public would require Firebase authentication, not prove administrative rights.

Changing price units or variant identifiers affects Product data and frontend contracts as well as checkout. Introducing token revocation/rotation must account for deterministic no-token replay recovery and multi-instance secret consistency. Strengthening ownership must account for replay's existing reference append and Customer history query by references.

## 29. Verification, test coverage, and maintenance checklist

### 29.1 Verification performed for this document

Source inspection covered all 17 Order module files and the request/config/database/Product/Auth/Customers/shared helper files referenced above. No application source changes were made to produce the documentation.

Focused installed-dependency test command:

```powershell
npm test -- --runInBand --watch=false modules/orders modules/customers/services/customer.service.spec.ts modules/auth/guards/firebase-auth.guard.spec.ts modules/auth/services/firebase-token.service.spec.ts
```

Result at documentation time: **6 suites passed, 29 tests passed**. These are unit/controller-contract tests, not a live MongoDB/Firebase checkout integration run. No live database writes, deployed index changes, or external account operations were performed.

Additional in-memory probes used installed class-transformer/class-validator and Mongoose schemas, without opening a database connection, to confirm:

- Ordinary valid DTO transforms/defaults and validates.
- Missing customer/shipping values yield no class-validator errors under the configured transformation/whitelist settings.
- Explicit null customer fails nested validation; null paymentMethod passes optional validation.
- Numeric customization text becomes a string, whereas numeric image member remains invalid.
- Uppercase valid ObjectId text passes IsMongoId; quantity numeric string becomes a number.
- Null customization passes optional DTO checks.
- Unknown item unitPrice produces whitelistValidation.
- Product variants generated from current schema have no `_id` path/value.
- Text-only stored customization materializes images:[] in Mongoose.
- All five Order index declarations match this document's index table.

The synthetic example token/hash were computed using Node crypto and a documentation-only secret. They were not read from environment files.

### 29.2 Existing test coverage by file

| Spec                                         | What it establishes                                                                                                                                                                                                                      | Important limits                                                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| orders/services/order.service.spec.ts        | Snapshot/math, enabled customization persistence, disabled-field rejection, one batched query, authenticated create linkage, missing/inactive Product errors, replay/conflict, authoritative pricing, scoped detail query, list contract | Mocks crypto, repository, Products and Customer; no actual unique-index race, DB transaction, token HMAC, or schema-valid variant checkout |
| orders/controllers/order.controller.spec.ts  | All Swagger paths, customization model references, empty cart, quantity/unknown total rejection, invalid customization format                                                                                                            | Mock OrderService; uses validation pipe, not full app guard/filter/interceptor wiring                                                      |
| orders/schemas/order.schema.spec.ts          | Unique number/idempotency declarations, select:false hashes/fingerprint, customization embedding/no nested IDs                                                                                                                           | Checks schema definitions, not deployed indexes or database enforcement                                                                    |
| customers/services/customer.service.spec.ts  | Referenced IDs history query and mapping, profile methods                                                                                                                                                                                | Mock Customer/Order queries; no replay ownership enforcement test                                                                          |
| auth/guards/firebase-auth.guard.spec.ts      | Public absent auth allowed, protected valid bearer attaches user, protected missing/malformed rejected                                                                                                                                   | Firebase verification/customer persistence mocked                                                                                          |
| auth/services/firebase-token.service.spec.ts | Phone identity/default name and invalid-token translation                                                                                                                                                                                | Mock Firebase Auth; no external verification                                                                                               |
| shared/utils/shared.utils.spec.ts            | Order number format with date/random suffix, other shared utilities                                                                                                                                                                      | Order number test exists but was not part of the focused command above                                                                     |
| test/app.e2e-spec.ts                         | Application health endpoint envelope                                                                                                                                                                                                     | No Order integration scenarios; Firebase modules mocked; application DB still external to pure unit tests                                  |

There is no order-access.service.spec.ts or OrderRepository-specific spec. Existing tests do not demonstrate deployed index provisioning, concurrent creates with different payloads, automatic collision retries, token expiry, inventory enforcement, status updates, payment gateway flow, uploads, or strict original-owner replay validation.

### 29.3 Implemented gaps to keep visible

| Gap/inconsistency                              | Current observable consequence                                                   | Relevant source                                                 |
| ---------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Product money units versus Order conversion    | Source price always multiplied by 100 even when catalog documentation says paise | Product schema/response DTO, toPaise, product documentation     |
| Variant IDs disabled in Product                | Current normal variants cannot match variantId                                   | ProductVariantSchema, snapshot variant branch                   |
| Required nested objects lack IsDefined         | Missing customer/shipping can reach generic 409 rather than DTO 400              | CreateOrderDto, create try boundary                             |
| Optional null paymentMethod                    | DTO allows null, storage rejects required method                                 | CreateOrderDto, Payment schema                                  |
| Replay has no original-owner check             | Matching replay can add reference to another authenticated Customer              | replay, CustomerRepository.addOrder, CustomerService.listOrders |
| Broad catch hides cause                        | Many insertion/linkage/mapping failures labeled conflict                         | create catch, global filter                                     |
| No insert/link transaction                     | Saved pending Order can coexist with failed reference write/error response       | create and addOrder                                             |
| Production autoIndex disabled                  | Declared unique indexes must be provisioned separately                           | createMongooseOptions                                           |
| Arbitrary valid-format supplied token accepted | Caller can choose low-entropy/new scope without issuance verification            | require and create token selection                              |
| Secret rotation affects derivation             | No-token old-key retry can create new scope/order                                | derive, scoped unique pair                                      |
| Status transitions unused                      | Enum membership enforced, transition sequence not enforced                       | transition constant and no write consumer                       |
| Swagger differs from runtime                   | Envelope/billing/list meta/nested responses underdescribed                       | response DTOs, controller, ResponseInterceptor                  |
| FRONTEND_URL ignored by origins loader         | Changing variable does not change CORS allowlist                                 | configuration and environment validation                        |
| Throttler configured without guard             | No Order enforced rate-limit evidence                                            | AppModule, AuthModule APP_GUARD                                 |

These are findings from the inspected implementation, not changes made as part of this task.

### 29.4 Documentation maintenance checklist

When changing Order code, update this document alongside the implementation:

1. Route/header/auth contract and both success/error envelope examples.
2. Request and nested response DTO property/validation tables, including coercion/default/null behavior.
3. Schema fields/defaults, mapper exclusions, and every index declaration/deployment requirement.
4. Token algorithm/input format/secret behavior and idempotency scope/fingerprint/replay rules.
5. Product identifier, variant schema, money units, availability/capability semantics, snapshots.
6. Status/payment transitions and actual consumers, if implemented.
7. Customer ownership/reference logic, partial-success/transaction boundaries, authenticated history shape.
8. New storage/payment/inventory/provider dependencies and their error/retry behavior.
9. Environment mappings versus validation, particularly currently unused settings.
10. Test evidence and known gaps; a declaration-only test must not be relabeled as deployed enforcement.

The central mental model is: **a saved Order snapshot belongs to a guest-token scope; creation is idempotent per exact scope/key and exact transformed payload; Firebase identity optionally appends Customer history references but does not replace guest read authorization.** All other behavior should be understood against that implemented boundary.
