# Variant-first Order checkout migration

This is the current checkout contract after the variant-first refactor. [ORDER_CHECKOUT_AUDIT.md](ORDER_CHECKOUT_AUDIT.md) contains the pre-edit findings and line numbers. [ORDER_MODULE.md](ORDER_MODULE.md) is preserved as an explicitly archived pre-refactor implementation reference, not the current create contract.

## 1. Scope and rollout warning

The Nest Controller → Service → Repository → Mongoose architecture remains. The three Order routes, customer-history route, Firebase optional authentication, guest-token headers, HMAC algorithm, hidden hashes, idempotency compound unique index, fingerprint conflict handling, POST 201 replay semantics, and saved historical orders remain.

**This is a breaking create/item contract change.** The inspected neighboring frontend currently identifies variants by SKU and explicitly blocks variant checkout. Its `prepareOrderItems()` still sends productId and images[]. Backend fixes do not remove that frontend guard. Deploy catalog data, backend, and the listed frontend changes together; do not advertise complete browser-checkout readiness before that coordinated rollout.

No production database, Firebase bucket, deployment, or frontend source was modified during this implementation. Database backfill/index provisioning requires deliberate operator execution against the intended environment after backup and review.

## 2. Every changed contract

| Boundary                     | Before                                                                                      | Now                                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Catalog variant              | No embedded ID; optional price; isActive only                                               | Persistent `_id`; required rupee price with at most two decimals; isActive plus default-true isAvailable                            |
| Catalog projection/Swagger   | sku/name/attributes/price/imageUrl/isActive                                                 | Also exposes `_id` and isAvailable; price documented as required INR rupees                                                         |
| Catalog index                | No variant-ID index                                                                         | `product_variant_id_unique`, unique/sparse `{ 'variants._id': 1 }`                                                                  |
| Order request item           | Required productId, optional variantId, quantity, customization                             | Required variantId and quantity, optional customization; productId/variantSku/client prices are forbidden unknown fields            |
| Owning Product resolution    | Query by submitted Product ID                                                               | One batched query by `variants._id`; maps exact normalized IDs; no SKU construction                                                 |
| New persisted item           | productId/variantId/name/slug/imageUrl/quantity/unitPrice/subtotal/attributes/customization | variantSnapshot/quantity/subtotal/customization only                                                                                |
| Snapshot                     | Product fallback/name concatenation, flat fields                                            | Variant ID/name/price/attributes/optional image; no Product name/price/slug/image fallback                                          |
| Snapshot price               | Flat unitPrice                                                                              | variantSnapshot.price in integer INR paise                                                                                          |
| Customization image          | Optional images:String[]                                                                    | Optional image:String, one uploaded HTTPS URL per item                                                                              |
| Customization text           | Implicit String conversion possible                                                         | Exact submitted string; no trimming/coercion; non-string/null rejected                                                              |
| Customization Spotify        | Prefix-only check                                                                           | Exact submitted HTTPS Spotify track/playlist URL; malformed link rejected                                                           |
| Required customer/shipping   | Swagger/TypeScript required but missing nested values could pass                            | IsDefined + IsObject + nested validation; missing/null/nonobject rejected at HTTP boundary                                          |
| Payment method               | Omitted defaults COD, explicit null passed IsOptional                                       | Omitted still defaults COD, explicit null rejected                                                                                  |
| Shipping/discount            | Hardcoded zeros                                                                             | Server-configured integer-paise flat amounts, defaults zero; discount capped at merchandise subtotal                                |
| Grand total                  | Subtotal only                                                                               | subtotal + shippingFee − applied discount                                                                                           |
| Insert failure               | Broad generic 409 for DB/linkage/mapping failures                                           | Unexpected insert failure logs cause and returns 500 ORDER_CREATE_FAILED; unrecovered uniqueness conflict 409 ORDER_CREATE_CONFLICT |
| Order-number collision       | No generation retry                                                                         | Up to three insert attempts only for duplicate orderNumber; same token/key/body/pricing retained                                    |
| History linkage failure      | Could return checkout error after saving Order                                              | Saved Order returns successful create; linkage failure logged, same-owner replay can repair                                         |
| Authenticated replay linkage | Added to any retrying customer's history                                                    | Only adds/repairs when stored customerId equals current customer; guest replay is not a claim endpoint                              |
| JSON mapping                 | Hydrated documents on insert vs plain records on replay                                     | Hydrated orders converted to plain objects/flattened maps first; consistent JSON results                                            |
| Swagger responses            | Inner result only; missing billing; unknown nested fields/list                              | Actual success envelopes, typed nested fields, billing, list/meta, error envelope, historical/new item union                        |
| Historical Order GET items   | Original flat snapshots                                                                     | Still original flat snapshots unchanged; no catalog lookup/repricing/fabricated variant snapshot                                    |

No inventory subsystem, payment gateway, coupon authorization, upload endpoint, order-status/admin workflow, token TTL/revocation, or transaction system was added. Product capability name `customization.images` remains plural Boolean; Order content uses singular `customization.image`.

## 3. New HTTP create contract

Route: `POST /orders`.

Headers are unchanged:

```http
Content-Type: application/json
Idempotency-Key: 86b155a8-7ce8-4fb6-81bd-f183caee6478
Authorization: Bearer <optional valid Firebase ID token>
X-Order-Access-Token: <optional retained guest scope token>
```

Omit optional headers rather than sending the placeholder text. `Idempotency-Key` remains required UUID v4. Use the persisted `_id` from the Product response's selected variant for variantId.

```json
{
  "customer": { "name": "Guest", "phone": "+919876543210" },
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
    {
      "variantId": "66b1c191e25b504f8f123456",
      "quantity": 1,
      "customization": {
        "text": "  Preserve this exactly  ",
        "image": "https://firebasestorage.googleapis.com/v0/b/example/o/custom.png?alt=media&token=example",
        "spotifyLink": "https://open.spotify.com/track/123456?si=example"
      }
    }
  ],
  "paymentMethod": "cod"
}
```

IDs/URLs above are illustrative; no corresponding live catalog/upload was created. Optional billing uses the existing AddressDto; omitted/null billing defaults to shipping. Optional metadata remains an object. COD remains the omitted paymentMethod default. Payment methods remain cod/partial_cod/upi; creation stores pending and executes no payment.

Items remain bounded to 1–100 and quantity to integer 1–100 per line. Repeated variant IDs are legal: each input line retains its own quantity and customization, in input order. They are never merged by the backend. IDs normalize hexadecimal letter case at the DTO boundary and lookup.

Supported customization: text-only, image-only, Spotify-only, any pair, all three, empty object, or omitted object. Explicit null customization or null members are invalid. Enabling a Product capability does not make that customization content mandatory: text-only can succeed when the Product also permits images. A **supplied** empty/local/non-HTTPS image fails with Image upload missing. HTTPS validation proves URL format, not remote file existence or ownership.

## 4. New response item and historical reads

Successful POST remains HTTP 201:

```json
{
  "success": true,
  "timestamp": "2026-09-17T10:00:00.000Z",
  "data": {
    "order": {
      "orderNumber": "ORD-20260917-A1B2C3D4E5F6",
      "status": "pending",
      "timeline": [
        { "status": "pending", "timestamp": "2026-09-17T10:00:00.000Z" }
      ],
      "items": [
        {
          "variantSnapshot": {
            "variantId": "66b1c191e25b504f8f123456",
            "name": "Small gift",
            "price": 59900,
            "attributes": { "size": "Small" },
            "imageUrl": "https://example.com/variant.jpg"
          },
          "quantity": 1,
          "subtotal": 59900,
          "customization": { "text": "  Preserve this exactly  " }
        }
      ],
      "pricing": {
        "currency": "INR",
        "subtotal": 59900,
        "shippingFee": 5000,
        "discount": 1000,
        "grandTotal": 63900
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
      "createdAt": "2026-09-17T10:00:00.000Z",
      "updatedAt": "2026-09-17T10:00:00.000Z"
    },
    "accessToken": "<actual 43-character token returned by backend>"
  }
}
```

This separate illustrative response uses text-only customization and nondefault configured adjustments; it is not a byte-for-byte captured reply to section 3's all-fields request. With default settings, shippingFee/discount are zero and grandTotal is 59900. Snapshot imageUrl is absent when the variant has no nonempty imageUrl; Product primary images are never substituted. Optional undefined fields are omitted by JSON serialization.

GET `/orders/:orderNumber` still returns envelope.data as the Order directly. GET `/orders` still returns envelope.data `{ items, meta }`. GET `/customers/me/orders` still returns envelope.data array and requires Firebase identity. Guest GETs still require X-Order-Access-Token even with valid Firebase bearer.

Old database records return their saved flat fields (productId, optional variantId, name, slug, imageUrl, unitPrice, quantity, subtotal, attributes, customization.images[]). Check `"variantSnapshot" in item` to distinguish the new read shape. Swagger describes this union, including for Customer history. Do not rewrite old records from today's catalog and do not silently discard their multiple image references.

## 5. Money units and the 59,900 regression

The runtime contract is explicit:

```text
Catalog variant.price: INR rupees (e.g. 599 or 10.25)
          ↓ exactly one * 100 conversion
Order variantSnapshot.price: INR paise (59900 or 1025)
Order item.subtotal / pricing.*: integer INR paise
          ↓ exactly one / 100 for display
Displayed INR 599.00 / INR 10.25
```

All price selection is variant-only; no Product.pricing fallback exists. New Order query does not select Product pricing/name/images/slug. `variantPriceToPaise()` rejects missing/nonnumber/nonfinite/negative/unrepresentable/>2-decimal prices. Zero is valid. `lineSubtotal()` and `calculateOrderPricing()` check safe integers, including aggregate subtotal and shipping addition.

No hardcoded 59900/599 value existed in runtime source. 59900 **paise** for INR 599 is valid, not itself a bug. If catalog variant.price already contains 59900 intended as paise, the current frontend interprets it as INR 59,900 before Order submission; operator must correct/catalog-migrate the authoritative unit deliberately. No live record proves which values caused the reported display. The confirmed fallback bug is removed and the one-conversion path regression-tested. Do not double-convert old snapshots or guess a correction using amount thresholds.

## 6. Shipping and discount policy

No shipping/coupon/discount source exists in the pre-refactor repository. Pending a supplied business rule, this implementation offers a minimal **explicit flat server policy**, not client-selected amounts:

```dotenv
# All adjustments are paise: 5000 = INR 50; 1000 = INR 10.
ORDER_SHIPPING_FEE_PAISE=5000
ORDER_DISCOUNT_PAISE=1000
```

Both default to zero; invalid negative/fractional/unsafe settings fail normal environment validation. Config properties are orderPricing.shippingFeePaise and orderPricing.discountPaise. Runtime pricing also checks values to protect custom/internal configuration.

Applied discount = min(configured discount, merchandise subtotal), so discount does not subsidize shipping or create negative merchandise payable. grandTotal = subtotal + shippingFee − applied discount. This clamp is an explicit safety policy chosen for the flat adjustment implementation, not a discovered legacy business rule. A zero-merchandise order still pays configured shipping. No tax/free-shipping threshold/destination/coupon logic is assumed.

Initial save captures the applied adjustments. Idempotent replay never recalculates them, even after environment changes. Keep policy configuration consistent across instances during rollout. If a richer business policy is required, replace the configuration inputs with an authoritative calculation rather than accepting DTO shippingFee/discount.

## 7. Catalog data migration (operator-run, not executed here)

1. Pause checkout while changing catalog identifiers and deploying the coordinated contract.
2. Back up Products/Orders and export a reviewed catalog mapping.
3. For every selectable variant, establish an explicit price in **rupees**, name, attributes, isActive, and intended availability. Missing prices require an explicit business value. Never backfill variant prices from Product.pricing automatically.
4. Products with no variants need a deliberately created sellable variant and explicit price before they can be purchased under variant-first checkout. No implicit/default base-product Order path remains.
5. Allocate an ObjectId once for every variant missing one and persist it. Keep existing valid IDs unchanged. Check duplicates globally and within each Product. A unique multikey index does not independently prevent repeated IDs within one document; service rejects ambiguity too.
6. Persist isAvailable:true for variants that intentionally retain previous availability; preserve explicit false. Verify flag types, price/name/attributes, and missing IDs after migration.
7. Deploy new catalog projection/DTOs and provision indexes in a reviewed maintenance process.
8. Refresh client catalog/cache and invalidate/reconcile pre-ID cart snapshots.

Illustrative **review-first** mongosh backfill for IDs/absent availability only (never prices). Review the dry-run output; the actual script below deliberately does not write. Do not run against an unintended database or print full catalog/PII:

```javascript
// Dry run. The selected database must be explicitly chosen by the operator.
db.products.find({}, { variants: 1 }).forEach((product) => {
  const missingIds = product.variants.filter((variant) => !variant._id).length;
  const missingAvailability = product.variants.filter(
    (variant) => variant.isAvailable === undefined,
  ).length;
  const missingPrices = product.variants.filter(
    (variant) => typeof variant.price !== 'number',
  ).length;
  printjson({
    productId: product._id,
    missingIds,
    missingAvailability,
    missingPrices,
  });
});
```

For an approved write migration, load each Product, preserve every original variant field, add `new ObjectId()` only where `_id` is absent and isAvailable only where absent, validate reviewed price units, and update conditionally against the original variants array to avoid overwriting concurrent catalog edits. Record allocated IDs for rollback. Do not expose freshly generated in-memory IDs through a read endpoint before persistence. Do not replace the entire variants array later while dropping those IDs.

Index verification:

```javascript
db.products.getIndexes();
db.orders.getIndexes();
```

Required declarations: product_variant_id_unique; order_number_unique; order_scope_idempotency_unique; guest-list indexes. Production autoIndex remains false. Provision the new catalog index after duplicate review/backfill and verify existing Order uniqueness. Do not blindly call syncIndexes, drop indexes, or delete duplicate Orders.

Historical Orders need **no data rewrite** for supported reads. New Item schema requires variantSnapshot; old records are consumed through lean reads and a legacy mapper branch. Do not hydrate/save an old flat item using the new write schema as a migration shortcut. Genuine historical variant name/price cannot always be recovered from old Product-centric snapshots; copying current catalog would fabricate history.

## 8. Required frontend changes

The client is outside this backend write task. Its current source was inspected read-only. Make these changes before claiming smooth browser checkout:

1. `src/types/product.ts`: expose `_id` and isAvailable on ProductVariant, make price required rupees.
2. Selected variant/cart snapshot: retain the real persistent variant ID from catalog. Do not reconstruct an ID from SKU or Product ID. Selection may still display SKU, but checkout authority is variantId.
3. Cart-line identity: support separate lines for different customizations of the same variant. Current `productId::variantSku` identity merges them and replaces customization. Use stable per-line identity or variantId plus canonical customization identity; do not share customization between lines.
4. `prepareOrderItems()`: remove the deliberate “cannot safely submit selected option yet” guard only after IDs are persisted/exposed. Validate actual selected variant ID/active/available/price, not SKU reconstruction. Submit `{ variantId, quantity, customization? }` and omit productId.
5. Upload exactly one image for each new Order line; pass the resulting URL in image. Existing UI/storage supports multiple images, so do not silently take the first or drop extras. Decide explicitly how users select/reconcile a single image for the new contract; retain all old historical image references for reads.
6. Preserve customization text/URL strings instead of trimming in cart creation or prepareOrderItems. Order cannot restore whitespace already removed by frontend.
7. Order request types: required variantId, no productId/variantSku/client prices, singular image.
8. Order response types/rendering: new variantSnapshot.price/name/attributes/optional image; price/total paise → divide once for display. Support historical flat items separately. A generic UI placeholder is acceptable for absent image, but do not attribute a Product image to the variant snapshot.
9. Preview final shipping/discount from server policy/confirmed result, not invented client charges. Confirmation uses server pricing.grandTotal.
10. Keep original key, submitted body, and original guest-token choice fixed on every retry. Frontend currently stores body fingerprint/key separately and reads current token storage when sending; freeze the scope too to avoid a concurrent checkout changing the retry scope.

Old cart or pending body cannot be transparently upgraded while preserving its old fingerprint. Refresh/reconcile catalog selection and uploaded image choice, then start a new **intentional** checkout attempt. If an old network outcome was unknown, investigate using retained guest GET/history before starting another attempt; do not blindly change key and order again. Old create bodies are now rejected by strict DTO validation.

## 9. Idempotency/access compatibility and security

Raw tokens remain HMAC-SHA256(secret, `order-access:v1:${exactKey}`) encoded base64url, then plain SHA-256 hashed for storage. Supplied retained tokens skip derivation but retain existing format validation. No raw token is persisted; schema select:false and mapper exclusions remain. Guest token reads continue hashing independent of HMAC secret; changing secret still changes no-token derivation, so preserve secrets across instances/rollouts and retain original scope for retry.

Unique pair is still (accessTokenHash, idempotencyKeyHash). Changed body under the same pair is 409 IDEMPOTENCY_CONFLICT. Arrays remain order-sensitive; object keys canonicalize. New normalized variant ID is part of transformed payload. Initial prelookup and 11000 re-read/replay remain; actual deployed unique indexes are mandatory for concurrent duplicate prevention. Replay returns the stored snapshots/totals and raw token, not fresh catalog prices.

Authenticated history no longer gains references from another customer's or a guest Order on replay. A guest-to-account claim mechanism was not introduced. Optional history-link failure logs a diagnostic and does not undo/misreport the committed Order; same stored-owner retry attempts link repair. Guest reads remain available using returned token.

## 10. Error contract changes

The global failure envelope remains success:false/timestamp/path/statusCode/message/errorCode. DTO errors remain HTTP_400 with message arrays; service errors supply precise application error codes. Full invalid body can fail DTO before reaching variant checks.

| Status / code                                      | Message / meaning                                                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 400 HTTP_400                                       | Required nested fields, invalid/null customization, invalid upload/Spotify, unknown old productId/images[]/prices, missing key |
| 400 IMAGE_UPLOAD_MISSING                           | Image upload missing: provide an uploaded HTTPS image URL (service/internal caller)                                            |
| 400 INVALID_SPOTIFY_LINK                           | Invalid Spotify link (service/internal caller)                                                                                 |
| 400 INVALID_CUSTOMIZATION / INVALID_ORDER_QUANTITY | Internal-caller type/quantity rejection                                                                                        |
| 401 HTTP_401                                       | Existing missing/malformed guest token or invalid Firebase header/token                                                        |
| 404 VARIANT_NOT_FOUND                              | Variant not found                                                                                                              |
| 404 ORDER_NOT_FOUND                                | Existing number-and-scope read mismatch                                                                                        |
| 422 VARIANT_INACTIVE                               | Variant inactive                                                                                                               |
| 422 VARIANT_UNAVAILABLE                            | Variant unavailable                                                                                                            |
| 422 PRODUCT_UNAVAILABLE                            | Product unavailable (owning Product inactive or unavailable)                                                                   |
| 422 CUSTOMIZATION_NOT_SUPPORTED                    | Customization not supported: text/image/spotifyLink                                                                            |
| 422 INVALID_VARIANT_PRICE                          | Invalid rupee variant price, no base fallback                                                                                  |
| 422 ORDER_TOTAL_OUT_OF_RANGE                       | Unsupported line/aggregate/shipping safe-integer range                                                                         |
| 409 IDEMPOTENCY_CONFLICT                           | Original key/scope used for different body                                                                                     |
| 409 ORDER_CREATE_CONFLICT                          | Unrecovered unique conflict or exhausted public-number retries; retry same key/body/scope                                      |
| 500 ORDER_CREATE_FAILED                            | Unexpected insert failure, not a payload/key conflict                                                                          |
| 500 INVALID_ORDER_PRICING_CONFIG                   | Invalid authoritative shipping/discount configuration                                                                          |
| 500 DUPLICATE_VARIANT_ID                           | Ambiguous catalog IDs require repair, not SKU guessing                                                                         |

Product not found for a submitted productId is no longer a new-checkout error: Product ID is not accepted. Variant lookup identifies its owner; missing ID is Variant not found. Other non-HTTP query/guard errors still use global INTERNAL_SERVER_ERROR and logs. Link failures produce no checkout failure response after Order commit.

## 11. Verification checklist and evidence

The checkboxes below describe local regression evidence, not deployed/frontend/Firebase/MongoDB verification. The full local regression run (`npm test -- --runInBand --watch=false`) passed **19 suites and 137 tests**. `npm run build` also passed. The HTTP workflow harness uses real DTO validation, service, cryptography, Mongoose schema validation, and response mapping with in-memory database operations; it does not prove live database concurrency or Firebase behavior.

- [x] Single customized item: OrderService tests cover each of text/image/Spotify and every combination, persisting via actual in-memory Mongoose Order schema.
- [x] Multiple customized products: batched Product lookup plus separate line customizations and exact totals tested.
- [x] Different customizations of same variant: separate lines/quantities/customization retained; changing client object cannot change saved snapshot.
- [x] Variant snapshot: exact variant ID/name/paise price/attributes; no Product pricing/name/slug/reference fields in new item; schema declaration test.
- [x] Variant image: captured only from variant; no Product image fallback; absent/empty variant image omitted.
- [x] Grand total: sum of variant price × quantity + shipping − applied discount; integer/range cases tested.
- [x] Shipping: nonzero configured amount contributes exactly once; validation/range tests.
- [x] Discount: nonzero amount subtracted once, capped at merchandise subtotal; no negative payable/shipping discount.
- [x] Idempotency: exact replay, canonical object-key order, changed customization conflict, duplicate-key recovery/conflict, no reprice on replay, bounded public-number collision retries.
- [x] Guest token: real HMAC/hash unit tests, preserved supplied token, malformed-token rejection, scoped repository/detail/list behavior.
- [x] Historical reads: old snapshots/plural images/money unchanged and secret fields excluded.
- [x] Validation/Swagger: new body acceptance, required customer/shipping/variant, old fields rejected, exact text and case normalization, concrete response schema.
- [ ] Production catalog backfill and deployed unique index verification — operator action required.
- [ ] Frontend cart identity/singular-image/variantId migration and browser checkout — coordinated client work required.
- [ ] Live Firebase verification, real upload existence/ownership, real MongoDB concurrency and deployment smoke tests — not run in this task.

## 12. Rollback and final rollout checks

Keep backups and the ID/price/availability mapping from catalog migration. Adding persisted IDs/isAvailable generally lets old catalog consumers ignore the new fields; do not remove them merely to roll back a client. Restoring old backend code would not understand new variantSnapshot Orders, so rollback must retain the new snapshot read mapper or be tested against all new Orders. Do not delete new Orders to make an old reader work.

Before enabling checkout: build/type/lint/unit verification; actual indexes; reviewed catalog units/prices; retained IDs on catalog writes; new frontend payloads and separate customized lines; one-image decision/UI; exact text; current Swagger envelopes; same key/body/scope timeout retry; guest detail/list; authenticated history; nonzero shipping/discount confirmation; explicit legacy history rendering.

The current contract source is `create-order.dto.ts`, `order.service.ts`, `order-pricing.util.ts`, `order.schema.ts`, `order.interface.ts`, `order.mapper.ts`, and `order-response.dto.ts`. Product `_id`/price/isAvailable registration/projection must be deployed with them. This guide describes deliberate changed contracts, not an automatic production migration.
