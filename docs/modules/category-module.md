# Category Module — Developer Documentation

Implementation reviewed: 2026-09-16. Source of truth: `src/modules/category/` and the shared application components linked below. This document describes implemented behavior, not a proposed CRUD module. Example records and timestamps are illustrative; they are not extracted production data.

## 1. Overview

The Category module exposes the active, hierarchical e-commerce taxonomy used for navigation, category pages, and category-scoped product discovery. It returns category metadata, SEO, an optional image, stored product counts, direct children, descendants, and a nested tree. Product listings include the selected category and its reachable active descendants.

The implementation separates HTTP contracts from business orchestration and Mongoose queries:

```mermaid
flowchart TD
    Client[Website or other API client] --> Controller[CategoryController]
    Controller --> Service[CategoryService]
    Service --> Repository[CategoryRepository]
    Repository --> Mongo[(MongoDB: categories)]
    Service -->|Subtree product listing only| Products[ProductService]
    Products --> ProductRepository[ProductRepository]
    ProductRepository --> ProductMongo[(MongoDB: products)]
```

### Implemented scope versus admin expectations

| Capability | Actual implementation |
| --- | --- |
| Public category reads | Seven GET endpoints under `/categories` |
| Admin reads/writes | No admin controller, admin authentication workflow, or Category CRUD endpoints |
| Create/update DTOs | Not implemented |
| Get category by ID | No HTTP endpoint; inherited repository `findById()` exists internally |
| Hierarchy | Stored `parent`, `children`, and `level`; reads follow `children` references |
| Slug generation/duplicate checks | No generation, suffix retries, or service-level duplicate checks |
| Product counts | Persisted field, not calculated or maintained by this module |
| Search category names/SEO | Text index declared, but no category search endpoint/query |
| Caching | HTTP `Cache-Control` headers, not a server-side cache implementation |
| Category media uploads | Not implemented |
| RBAC | No Category role checks or admin authorization |

An internal dashboard can consume the public GET endpoints, but this backend supplies no category creation, editing, activation, deletion, or dashboard-specific API. The base repository's internal persistence helpers are not HTTP capabilities.

There is no global URL prefix or controller version configured in `src/main.ts`; paths below begin directly with `/categories`. The server port comes from validated `PORT`; examples use `http://localhost:8080`.

## 2. Folder Structure

All 12 files currently inside the module:

```text
src/modules/category/
├── category.controller.ts
├── category.service.ts
├── category.repository.ts
├── category.module.ts
├── dto/
│   ├── category-param.dto.ts
│   ├── category-product-query.dto.ts
│   ├── category-query.dto.ts
│   └── category-response.dto.ts
├── interfaces/
│   └── category.interface.ts
├── schemas/
│   ├── category.schema.ts
│   └── category.schema.spec.ts
└── validation/
    └── category.validation.ts
```

| File | Why it exists / responsibilities | Dependents |
| --- | --- | --- |
| [`category.controller.ts`](../src/modules/category/category.controller.ts) | HTTP routing, cache headers, Swagger endpoint contracts, extraction of validated params/query, products-route error filter | `category.module.ts`; HTTP clients through Nest |
| [`category.service.ts`](../src/modules/category/category.service.ts) | Active category lookup, not-found errors, tree assembly, children/descendant orchestration, delegation to Product service | Controller; exported for other modules to import |
| [`category.repository.ts`](../src/modules/category/category.repository.ts) | Public projection, lean active-category reads, population, iterative subtree traversal; exports public result types | Service, controller result types, module |
| [`category.module.ts`](../src/modules/category/category.module.ts) | Nest registration and DI boundary; imports Product and registers Category model | `src/app.module.ts`; future consumers of exported service/repository |
| [`dto/category-param.dto.ts`](../src/modules/category/dto/category-param.dto.ts) | `CategorySlugParamDto` validates each dynamic slug route | Controller |
| [`dto/category-product-query.dto.ts`](../src/modules/category/dto/category-product-query.dto.ts) | Derives product filters/pagination while removing client-supplied `category` | Controller |
| [`dto/category-query.dto.ts`](../src/modules/category/dto/category-query.dto.ts) | Optional nonnegative integer level filter | Controller |
| [`dto/category-response.dto.ts`](../src/modules/category/dto/category-response.dto.ts) | Swagger models for category/image/SEO/tree/children/product pagination/envelopes/errors; not runtime output validation | Controller Swagger decorators and other DTOs in this file |
| [`interfaces/category.interface.ts`](../src/modules/category/interfaces/category.interface.ts) | Compile-time contracts for embedded image, SEO, and category data | Schema classes |
| [`schemas/category.schema.ts`](../src/modules/category/schemas/category.schema.ts) | Category and embedded schemas, model type, defaults, constraints, collection options, indexes | Module, repository, schema tests |
| [`schemas/category.schema.spec.ts`](../src/modules/category/schemas/category.schema.spec.ts) | Four Jest tests assert canonical fields, collection/version options, product count options, and declared index keys | Jest runner; no runtime dependencies on this test |
| [`validation/category.validation.ts`](../src/modules/category/validation/category.validation.ts) | Shared field-length constants to avoid divergent schema/path limits | Schema and slug-param DTO |

Important dependencies outside the module:

| Source | Role |
| --- | --- |
| [`src/app.module.ts`](../src/app.module.ts) | Imports Category module; installs global validation, logging, success interceptor, exception filter |
| [`src/main.ts`](../src/main.ts) | Helmet/compression/CORS, Swagger UI at `/docs`, HTTP listener |
| [`database/database.providers.ts`](../src/database/database.providers.ts) | Connection options; `autoIndex` enabled only in development |
| [`common/pipes/global-validation.pipe.ts`](../src/common/pipes/global-validation.pipe.ts) | DTO transformation and strict validation |
| [`common/decorators/public.decorator.ts`](../src/common/decorators/public.decorator.ts) | Public-route metadata |
| [`modules/auth/guards/firebase-auth.guard.ts`](../src/modules/auth/guards/firebase-auth.guard.ts) | Global optional authentication on public routes |
| [`common/interceptors/response.interceptor.ts`](../src/common/interceptors/response.interceptor.ts) | Success envelope |
| [`common/filters/all-exceptions.filter.ts`](../src/common/filters/all-exceptions.filter.ts) | Normal category error envelope |
| [`common/exceptions/application.exception.ts`](../src/common/exceptions/application.exception.ts) | Domain error code and HTTP status |
| [`shared/repositories/base.repository.ts`](../src/shared/repositories/base.repository.ts) | Inherited generic persistence helpers |
| [`modules/product/product.module.ts`](../src/modules/product/product.module.ts) | Exports Product service consumed by Category |
| [`modules/product/dto/product-query.dto.ts`](../src/modules/product/dto/product-query.dto.ts) | Inherited product filters |
| [`shared/dto/pagination.dto.ts`](../src/shared/dto/pagination.dto.ts) | Page/limit defaults and validation |
| [`modules/product/validation/product.validation.ts`](../src/modules/product/validation/product.validation.ts) | Custom price-range decorator |
| [`modules/product/product.repository.ts`](../src/modules/product/product.repository.ts) | Actual product query/filter/sort implementation |
| [`modules/product/dto/product-response.dto.ts`](../src/modules/product/dto/product-response.dto.ts) | Product result schema and product error model |
| [`modules/product/filters/product-exception.filter.ts`](../src/modules/product/filters/product-exception.filter.ts) | Different error envelope on `/:slug/products` |

## 3. Module Registration

Real registration from `category.module.ts`:

```typescript
@Module({
  imports: [
    ProductModule,
    MongooseModule.forFeature([
      { name: Category.name, schema: CategorySchema },
    ]),
  ],
  controllers: [CategoryController],
  providers: [CategoryService, CategoryRepository],
  exports: [CategoryService, CategoryRepository],
})
export class CategoryModule {}
```

- `ProductModule` makes its exported `ProductService` available for category-subtree product reads. Product does not import Category; there is no circular feature-module dependency here.
- `MongooseModule.forFeature()` registers the `Category` model on the application connection. The schema explicitly uses the `categories` collection.
- `CategoryController` is the only controller.
- Service and repository are injectable providers and are both exported. The model registration itself is not re-exported by Category module.
- `AppModule` imports Category and Product. `DatabaseModule` establishes the Mongoose connection through `forRootAsync()`.

Real constructor injection:

```typescript
// CategoryController
constructor(private readonly categoryService: CategoryService) {}

// CategoryService
constructor(
  private readonly repository: CategoryRepository,
  private readonly productService: ProductService,
) {}

// CategoryRepository
constructor(
  @InjectModel(Category.name) categoryModel: Model<CategoryDocument>,
) {
  super(categoryModel);
}
```

The repository passes the model to the base class, where `protected readonly model` is available to specialized queries. Consumers should import `CategoryModule`, not recreate the service without its Product and repository dependencies.

## 4. Data Model

Real collection declaration:

```typescript
@Schema({ timestamps: true, collection: 'categories', versionKey: false })
export class Category implements CategoryTreeItem {
  // Field definitions documented below.
}

export type CategoryDocument = HydratedDocument<Category>;
export const CategorySchema = SchemaFactory.createForClass(Category);
```

### Complete persisted field table

“Required” below means Mongoose `required: true`, not TypeScript's `!` assertion. Defaults do not make a field an explicit required validator. Optional fields may be absent in JSON.

| Field | Type | Required | Default | Description / actual constraints |
| --- | --- | --- | --- | --- |
| `_id` | MongoDB ObjectId | Automatically generated identity | Mongoose-generated ObjectId | Returned as a hex string in JSON; not explicitly declared on `Category` class |
| `name` | String | Yes | None | Trimmed; maximum 120 characters; not unique |
| `slug` | String | Yes | None | Trimmed and lowercased; maximum 140 characters; unique index; no schema regex or name-derived default |
| `description` | String | No | None | Trimmed; maximum 1,000 characters |
| `image` | Embedded `CategoryImageSchema` | No | None | One optional image object, not an array |
| `image.url` | String | Yes, if image subdocument is supplied | None | Trimmed; no URL-format validator |
| `seo` | Embedded `CategorySeoSchema` | No explicit required validator | New `{}` per document | Normally produces nested `keywords: []`; no nested `_id` |
| `seo.title` | String | No | None | Trimmed; maximum 70 characters |
| `seo.description` | String | No | None | Trimmed; maximum 170 characters |
| `seo.keywords` | String array | No explicit required validator | `[]` | No maximum count, per-keyword length, trim, or uniqueness validator |
| `parent` | ObjectId referencing `Category`, or null | No | `null` | Root marker; reference existence not validated |
| `children` | ObjectId array referencing `Category` | No explicit required validator | `[]` | Stored direct-child IDs; traversal source; no duplicate/cycle validator |
| `level` | Number | No | `0` | Minimum 0; no Mongoose integer validator; not derived from `parent` |
| `productCount` | Number | No | `0` | Minimum 0; no Mongoose integer validator; stored, not computed |
| `isActive` | Boolean | No | `true` | Used in public filters; excluded from public output projection |
| `createdAt` | Date | Managed by timestamps | Timestamp on Mongoose insert | Exposed in public output as ISO date string |
| `updatedAt` | Date | Managed by timestamps | Timestamp on insert/update | Reads do not change it |

Not present: `categoryId`, `status`, `isFeatured`, ancestors/materialized path, sort position, image alt text, image ID, category SEO canonical URL, or `__v`. Product has some similarly named fields; they are not category fields.

`CategoryImageSchema` and `CategorySeoSchema` use `@Schema({ _id: false })`. Private `CategoryImageDefinition` and `CategorySeoDefinition` are embedded schema definitions created with `SchemaFactory.createForClass()`, not separately registered collections or injectable providers.

### Declared indexes

| Name | Keys | Options / actual use |
| --- | --- | --- |
| `category_slug_unique` | `{ slug: 1 }` | Unique across active and inactive records; supports slug lookup |
| `category_children_listing` | `{ parent: 1, isActive: 1 }` | Declared for parent-based access; current direct-child repository queries use `_id: { $in: ids }`, not `parent` |
| `category_tree_listing` | `{ isActive: 1, level: 1 }` | Supports active/level predicates; does not include `name` required by list sorting |
| `category_product_count_listing` | `{ productCount: 1, isActive: 1 }` | Declared; current module does not filter/sort by product count |
| `category_text_search` | `{ name: 'text', description: 'text', 'seo.keywords': 'text' }` | Weights: name 10, SEO keywords 5, description 2; language `english`; no current Category `$text` query |

MongoDB also supplies the normal `_id` unique index. The schema tests assert five explicitly declared Category indexes, not the complete physical collection index list.

`database.providers.ts` sets `autoIndex: environment === 'development'`. Declaring a unique index in TypeScript does not prove it exists in a production database. Production/test index creation is not automatic through this option; inspect deployed indexes and use the project's operational deployment process. No Category index migration script is implemented in this module.

### Illustrative stored record

The following is API-style JSON for a database record; actual MongoDB IDs are ObjectIds and timestamps are Dates:

```json
{
  "_id": "507f1f77bcf86cd799439011",
  "name": "Gifts",
  "slug": "gifts",
  "description": "Handcrafted gifts for every occasion.",
  "image": { "url": "https://cdn.example.com/categories/gifts.jpg" },
  "seo": {
    "title": "Handcrafted Gifts",
    "description": "Explore handmade gifts for people you love.",
    "keywords": ["gifts", "handmade"]
  },
  "parent": null,
  "children": ["507f1f77bcf86cd799439012"],
  "level": 0,
  "productCount": 1,
  "isActive": true,
  "createdAt": "2026-09-01T10:00:00.000Z",
  "updatedAt": "2026-09-10T10:00:00.000Z"
}
```

## 5. Interfaces and Exported Types

Interfaces are compile-time contracts only. They do not validate HTTP payloads or MongoDB contents and are not DI providers.

| Interface | Fields | Why / usage |
| --- | --- | --- |
| `CategoryImage` | `url: string` | Embedded image contract implemented by `CategoryImageSchema`; referenced by `CategoryTreeItem.image` |
| `CategorySeo` | `title?: string`, `description?: string`, `keywords: string[]` | Embedded SEO contract implemented by `CategorySeoSchema`; referenced by `CategoryTreeItem.seo` |
| `CategoryTreeItem` | `name`, `slug`, optional `description`/`image`, `seo`, optional/null `parent`, `children`, `level`, `productCount`, `isActive`, `createdAt`, `updatedAt` | Full Category class contract; IDs use `Types.ObjectId`, timestamps use `Date` |

Related exported types:

| Type / location | Definition / consumers |
| --- | --- |
| `CategoryDocument` / schema | `HydratedDocument<Category>`; used to type the injected model and base repository |
| `PublicCategory` / repository | `Omit<Category, 'isActive'> & { _id: Types.ObjectId }`; standard lean category results used by service/controller |
| `PublicCategoryChild` / repository | Pick of `_id`, `name`, `slug`, `image`, `level`; populated child shape |
| `PublicCategoryWithChildren` / repository | `PublicCategory` with `children` replaced by `PublicCategoryChild[]`; details result |
| `CategoryTreeNode` / service | `PublicCategory` with `children` replaced by recursive `CategoryTreeNode[]`; in-memory tree result |

Schema types use ObjectId/Date, while response DTOs advertise string IDs and serialized dates. Response DTOs mirror public projections, not the entire stored model. Type aliases on `.lean<T>()` are compile-time assertions, not field validators or database migrations.

## 6. DTO Documentation

There is no `CreateCategoryDto`, `UpdateCategoryDto`, writable SEO DTO, or writable image DTO. All request DTOs here are params/query DTOs. Image/SEO DTOs in the response file are Swagger descriptions only.

### `CategorySlugParamDto`

| Property | Validation | Description |
| --- | --- | --- |
| `slug` | `@IsString()`, `@MaxLength(140)`, `@Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i)` | Required path value; alphanumeric segments separated by single hyphens; uppercase accepted |

Real pattern and custom message:

```typescript
@Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i, {
  message: 'slug must contain only letters, numbers, and hyphens',
})
slug!: string;
```

The pattern is stricter than the message suggests: leading/trailing/repeated hyphens are rejected. Spaces, underscores, Unicode letters, punctuation, and an empty string do not match. There is no trim transformer for path slugs.

### `CategoryQueryDto`

| Property | Validation | Description |
| --- | --- | --- |
| `level?: number` | `@IsOptional()`, `@Type(() => Number)`, `@IsInt()`, `@Min(0)` | Flat list: filter exact stored level. Tree: select roots at exact stored level, retaining all reachable active children below those roots |

Omitting `level` means no level restriction on list; for tree it selects categories whose `parent` is falsy. `level=0` is an explicit level selection, not necessarily identical to root-by-parent selection in inconsistent data.

### `CategoryProductQueryDto`

Real implementation:

```typescript
export class CategoryProductQueryDto extends OmitType(ProductQueryDto, [
  'category',
] as const) {}
```

`OmitType` preserves inherited validation and Swagger metadata for retained fields. Product's generic `category` query is removed because the service computes the entire category scope from the slug. A client-supplied `category` query is therefore rejected by the global whitelist.

| Property | Validation / conversion | Description / default |
| --- | --- | --- |
| `page` | `@Type(() => Number)`, `@IsInt()`, `@Min(1)` | Inherited from `PaginationDto`; default 1 |
| `limit` | `@Type(() => Number)`, `@IsInt()`, `@Min(1)`, `@Max(100)` | Inherited; default 20; no `@IsOptional`, but omitted input retains the default |
| `search?: string` | `@IsOptional()`, `@IsString()`, `@MaxLength(100)` | Product full-text search; not category search |
| `minPrice?: number` | `@IsOptional()`, `@Type(() => Number)`, `@IsNumber()`, `@Min(0)` | Inclusive product `pricing` lower bound; decimal query values are not prohibited |
| `maxPrice?: number` | `@IsOptional()`, `@Type(() => Number)`, `@IsNumber()`, `@Min(0)`, `@IsValidPriceRange(...)` | Inclusive upper bound; must be at least supplied `minPrice` |
| `rating?: number` | `@IsOptional()`, `@Type(() => Number)`, `@IsNumber()`, `@Min(0)`, `@Max(5)` | Minimum `ratings.average`, not equality |
| `available?: boolean` | `@IsOptional()`, `@Transform(...)`, `@IsBoolean()` | Requests availability filter; transformer explicitly maps string `true`/`false`; see coercion caveat in sections 14 and 23 |
| `sort` | `@IsOptional()`, `@IsEnum(ProductSort)` | Default `newest`; accepted: `newest`, `price_asc`, `price_desc`, `rating` |

`ProductQueryDto.category` has `@IsMongoId()`, but that property is omitted from this endpoint DTO. No Category request field uses `@IsMongoId()` directly. `ProductLimitQueryDto` is not used by Category products and its 12/50 limits do not apply here.

### All response DTOs

None of these classes has class-validator decorators. “Validation” in the tables below is therefore “none (Swagger only)”; `minimum`/`default` in `@ApiProperty` are documentation, not response enforcement.

| `CategoryImageResponseDto` property | Validation | Description |
| --- | --- | --- |
| `url: string` | None; `@ApiProperty()` | Image URL; required in documented image shape |

| `CategorySeoResponseDto` property | Validation | Description |
| --- | --- | --- |
| `title?: string` | None; `@ApiPropertyOptional()` | Optional SEO title |
| `description?: string` | None; `@ApiPropertyOptional()` | Optional SEO description |
| `keywords: string[]` | None; `@ApiProperty({ type: [String] })` | SEO keyword array |

| `CategoryResponseDto` property | Validation | Description |
| --- | --- | --- |
| `_id: string` | None; `@ApiProperty()` | Category ObjectId JSON string |
| `name: string` | None; `@ApiProperty()` | Display name |
| `slug: string` | None; `@ApiProperty()` | Slug |
| `description?: string` | None; `@ApiPropertyOptional()` | Optional description |
| `image?: CategoryImageResponseDto` | None; optional nested Swagger type | Optional image |
| `seo: CategorySeoResponseDto` | None; required nested Swagger type | SEO metadata |
| `parent?: string \| null` | None; optional, `nullable: true` | Parent reference or null |
| `children: string[]` | None; string-array Swagger type | Direct-child references |
| `level: number` | None; Swagger `minimum: 0` | Stored depth |
| `productCount: number` | None; Swagger `minimum: 0, default: 0` | Stored count |
| `createdAt: Date` | None; `@ApiProperty()` | Creation date serialized to ISO string |
| `updatedAt: Date` | None; `@ApiProperty()` | Update date serialized to ISO string |

| DTO | Property | Validation | Description |
| --- | --- | --- | --- |
| `CategoryTreeResponseDto` | All `CategoryResponseDto` fields except `children`; `children: CategoryTreeResponseDto[]` | None; inherited Swagger plus lazy recursive array type | Complete nested tree nodes, not ID arrays |
| `CategoryChildResponseDto` | `_id: string`, `name: string`, `slug: string` | None; `@ApiProperty()` | Compact populated child identity/display fields |
| `CategoryChildResponseDto` | `image?: CategoryImageResponseDto` | None; optional nested Swagger type | Optional child image |
| `CategoryChildResponseDto` | `level: number` | None; Swagger `minimum: 0` | Child stored depth |
| `CategoryDetailsResponseDto` | All `CategoryResponseDto` fields except `children`; `children: CategoryChildResponseDto[]` | None; inherited Swagger plus compact child array | Details response with populated direct children |
| `PaginationMetaResponseDto` | `page`, `limit`, `total`, `totalPages`: number | None; examples 1, 20, 42, 3 | Product pagination metadata |
| `PaginatedCategoryProductsResponseDto` | `products: ProductResponseDto[]` | None; nested array Swagger type | Public products |
| `PaginatedCategoryProductsResponseDto` | `pagination: PaginationMetaResponseDto` | None; nested Swagger type | Pagination metadata |
| `CategoryListApiResponseDto` | `success: boolean`, `timestamp: string`, `data: CategoryResponseDto[]` | None; Swagger examples/types | Flat category-array success envelope |
| `CategoryTreeApiResponseDto` | Inherited `success`, `timestamp`; replacement `data: CategoryTreeResponseDto[]` | None; `OmitType` and replacement Swagger type | Tree success envelope |
| `CategoryDetailApiResponseDto` | `success: boolean`, `timestamp: string`, `data: CategoryResponseDto` | None; Swagger examples/types | Single category success envelope |
| `CategoryDetailsApiResponseDto` | Inherited `success`, `timestamp`; replacement `data: CategoryDetailsResponseDto` | None; `OmitType` and replacement Swagger type | Populated-details success envelope |
| `CategoryProductsApiResponseDto` | `success: boolean`, `timestamp: string`, `data: PaginatedCategoryProductsResponseDto` | None; Swagger examples/types | Product listing success envelope |

The recursive, populated, and envelope DTOs use `OmitType` so their changed `children`/`data` types do not conflict with inherited Swagger models. They add no callable business methods.

| `CategoryErrorResponseDto` property | Validation | Description |
| --- | --- | --- |
| `success: boolean` | None; example false | Failure flag |
| `timestamp: string` | None; ISO example | Error response time |
| `path: string` | None; example `/categories/unknown` | Original request URL, including query |
| `statusCode: number` | None; example 404 | HTTP status |
| `message: string \| string[]` | None; Swagger `oneOf` string/string array | Domain message or validation messages |
| `errorCode: string` | None; example `CATEGORY_NOT_FOUND` | Machine-readable global-filter code |

The products route instead advertises imported `ProductErrorResponseDto`: `success: false`, `timestamp: string`, and `error: { code: string; message: string }`, all Swagger-only fields.

### Imported product result and nested DTOs

`ProductResponseDto` supplies the product item shape for `PaginatedCategoryProductsResponseDto`; the category module does not redefine or populate its category field. All imported product response decorators are also Swagger-only.

| DTO | Properties | Validation / meaning |
| --- | --- | --- |
| `ProductResponseDto` | `_id`, `productId`, `name`, `slug`, optional `shortDescription`/`longDescription`, `category`, `images`, `variants`, `attributes`, `customization`, `pricing`, `seo`, `tags`, `ratings`, `reviewCount`, `isAvailable`, `isFeatured`, `createdAt`, `updatedAt` | None at output time; IDs are strings; `pricing` is numeric paise; internal `status`/stock references are projected out |
| `ProductImageResponseDto` | `url`, optional `altText`, `position` | None; image ordering uses position |
| `ProductVariantResponseDto` | `sku`, `name`, string-valued `attributes` object, optional `price`, optional `imageUrl`, `isActive` | None; repository does not filter the variant array by `isActive` |
| `ProductAttributeResponseDto` | `name`, `values: string[]` | None; catalog attribute options |
| `ProductCustomizationResponseDto` | `text`, `images`, `spotifyLink`: boolean | None; documented defaults false |
| `ProductSeoResponseDto` | Optional `title`/`description`/`canonicalUrl`, `keywords: string[]` | None; product SEO canonical URL is not category SEO |
| `ProductRatingResponseDto` | `average`, numeric-valued `distribution` object | None; Swagger average minimum 0, maximum 5 |

## 7. Request Lifecycle

1. HTTP middleware installed in `main.ts` applies Helmet, compression, and configured CORS.
2. Nest matches the Category route. The global `FirebaseAuthGuard` checks `@Public()` metadata. No Authorization header is required; if one is supplied it must be valid (section 18).
3. Global interceptors enter the handler pipeline: logging measures handler duration; the response interceptor awaits the returned value.
4. Before invoking the controller method, `GlobalValidationPipe` transforms and validates decorated path/query DTOs. Validation failures skip controller/service execution.
5. Controller delegates to Category service without wrapping results or adding write logic.
6. Service performs lookup/tree/traversal orchestration and invokes Category repository. For products, it delegates the derived ID scope to Product service/repository.
7. Repository executes Mongoose queries against MongoDB, using explicit projections and lean results for specialized public reads.
8. The service/controller return raw data. Global `ResponseInterceptor` wraps it once with `success`, `timestamp`, and `data`.
9. Failures go to the route-specific products filter or the global exception filter instead of receiving a success envelope. Logging finalizes for requests that entered the interceptor pipeline; guard failures occur earlier.

### Single category read

```mermaid
sequenceDiagram
    participant C as Client
    participant G as FirebaseAuthGuard
    participant V as GlobalValidationPipe
    participant K as CategoryController
    participant S as CategoryService
    participant R as CategoryRepository
    participant M as MongoDB
    participant I as ResponseInterceptor / exception filter
    C->>G: GET /categories/Gifts
    G->>V: Public request; validate supplied token if any
    V->>K: CategorySlugParamDto (validated)
    K->>S: findBySlug("Gifts")
    S->>R: findPublicBySlug("gifts")
    R->>M: findOne({slug, isActive: true}), projection, lean
    M-->>R: Category or null
    R-->>S: Result
    alt Active category found
        S-->>K: PublicCategory
        K-->>I: Raw category
        I-->>C: 200 success envelope
    else Not found or inactive
        S-->>I: ApplicationException CATEGORY_NOT_FOUND
        I-->>C: 404 error envelope
    end
```

### Subtree product read

```mermaid
sequenceDiagram
    participant C as Client
    participant K as CategoryController
    participant S as CategoryService
    participant R as CategoryRepository
    participant P as ProductService
    participant PR as ProductRepository
    participant M as MongoDB
    C->>K: GET /categories/gifts/products?page=1 (after guard and DTO validation)
    K->>S: findProducts(slug, query)
    S->>R: findPublicBySlug(lowercase slug)
    R->>M: Active root lookup
    M-->>R: Root
    R-->>S: Root
    S->>R: findDescendantIds(root._id)
    loop Each reachable active breadth-first batch
        R->>M: find({_id: {$in: batch}, isActive: true}), select _id children
        M-->>R: Active nodes
    end
    R-->>S: Root + reachable active descendant IDs
    S->>P: findAll({...query, category: string IDs})
    P->>PR: findPublicProducts(options)
    par Product page
        PR->>M: find active scoped products, sort, skip, limit
    and Total
        PR->>M: countDocuments(same filter)
    end
    M-->>PR: Items and total
    PR-->>P: Ordered images + total
    P-->>S: products + pagination
    S-->>K: Result
    K-->>C: 200 via global success interceptor
```

## 8. Controller and Endpoint Reference

Class annotations from the implementation:

```typescript
@ApiTags('Categories')
@Public()
@Controller('categories')
export class CategoryController { /* seven GET handlers */ }
```

Shared rules for all endpoints:

- No request body DTO is accepted or inspected by these GET handlers; do not send a body.
- No authentication required when Authorization is absent. A supplied malformed/expired/unverified-phone Firebase token can produce 401 on public requests.
- All success responses are HTTP 200 with `{ "success": true, "timestamp": "...", "data": ... }`.
- No Category write, ID lookup, admin, featured, search, or count endpoint exists.
- Unexpected database/runtime failures can produce 500; authentication failures can produce 401 even though Swagger here declares only 200/400/404 as appropriate.

| Handler | Route | Data type | Cache-Control |
| --- | --- | --- | --- |
| `findAll` | `GET /categories` | `PublicCategory[]` | `public, max-age=300, s-maxage=900` |
| `findTree` | `GET /categories/tree` | `CategoryTreeNode[]` | Same category header |
| `findChildren` | `GET /categories/:slug/children` | `PublicCategory[]` | Same category header |
| `findDescendants` | `GET /categories/:slug/descendants` | `PublicCategory[]` | Same category header |
| `findDetails` | `GET /categories/:slug/details` | `PublicCategoryWithChildren` | Same category header |
| `findProducts` | `GET /categories/:slug/products` | `{ products, pagination }` | `public, max-age=60, s-maxage=300` |
| `findBySlug` | `GET /categories/:slug` | `PublicCategory` | Same category header |

Static `tree` is declared before `:slug`; a stored category with slug `tree` cannot be read through the single-slug route because `/categories/tree` invokes the tree handler.

### GET /categories — List categories

- Purpose: retrieve a flat list of all active categories, optionally restricted to one exact `level`.
- Handler/service: `findAll(query)` → `CategoryService.findAll(query.level)`.
- Authentication: public, subject to the optional-token rule above.
- Body/path params: none.
- Query: `level` only, optional integer ≥ 0. Unknown fields (including `page`, `limit`, `search`) produce 400 because this route validates `CategoryQueryDto`.
- Ordering: stored `level` ascending, then MongoDB `name` ascending. No pagination or total.
- Swagger: operation “List active categories, optionally by level”; `@ApiQuery` level; 200 `CategoryListApiResponseDto`; 400 `CategoryErrorResponseDto` (“Invalid level”).
- Errors: 400 invalid/unknown query, possible 401/500. Empty results return 200 with `data: []`, not 404.

Request: `GET /categories?level=0`.

```json
{
  "success": true,
  "timestamp": "2026-09-16T12:00:00.000Z",
  "data": [{
    "_id": "507f1f77bcf86cd799439011",
    "name": "Gifts",
    "slug": "gifts",
    "description": "Handcrafted gifts for every occasion.",
    "image": { "url": "https://cdn.example.com/categories/gifts.jpg" },
    "seo": { "title": "Handcrafted Gifts", "description": "Explore handmade gifts.", "keywords": ["gifts", "handmade"] },
    "parent": null,
    "children": ["507f1f77bcf86cd799439012"],
    "level": 0,
    "productCount": 1,
    "createdAt": "2026-09-01T10:00:00.000Z",
    "updatedAt": "2026-09-10T10:00:00.000Z"
  }]
}
```

### GET /categories/tree — Get the hierarchy

- Purpose: nested active category navigation. `children` becomes recursively expanded full category objects.
- Handler/service: `findTree(query)` → `CategoryService.findTree(query.level)`.
- Authentication: public; body/path params: none.
- Query: same `CategoryQueryDto` as list. With no level, roots have no parent; with level, all active categories at that stored level become roots. The query does not cap subtree depth.
- Ordering: roots retain repository level/name order; each node's children are sorted using JavaScript `name.localeCompare()`.
- Swagger: operation “Get the active category hierarchy, optionally rooted at a level”; level `@ApiQuery`; 200 `CategoryTreeApiResponseDto`; 400 Category error (“Invalid level”).
- Errors: 400 query; possible 401/500. No roots yields 200 `[]`. Cyclic reachable child references can create unserializable results (section 23).

Request: `GET /categories/tree` (or `/categories/tree?level=1`).

```json
{
  "success": true,
  "timestamp": "2026-09-16T12:00:00.000Z",
  "data": [{
    "_id": "507f1f77bcf86cd799439011",
    "name": "Gifts",
    "slug": "gifts",
    "seo": { "keywords": [] },
    "parent": null,
    "level": 0,
    "productCount": 1,
    "createdAt": "2026-09-01T10:00:00.000Z",
    "updatedAt": "2026-09-10T10:00:00.000Z",
    "children": [{
      "_id": "507f1f77bcf86cd799439012",
      "name": "Gifts for Her",
      "slug": "gift-for-her",
      "seo": { "keywords": [] },
      "parent": "507f1f77bcf86cd799439011",
      "children": [],
      "level": 1,
      "productCount": 1,
      "createdAt": "2026-09-01T10:00:00.000Z",
      "updatedAt": "2026-09-10T10:00:00.000Z"
    }]
  }]
}
```

Descriptions/images are omitted here because they are optional, not because tree projections exclude them.

### GET /categories/:slug/children — Direct children

- Purpose: list full public records for direct child IDs stored on an active parent.
- Handler/service: `findChildren(params)` → `CategoryService.findChildren(params.slug)`.
- Authentication: public; body: none; path: `slug`, validated by `CategorySlugParamDto`.
- Query: no query DTO or query filtering is bound. Extra query strings are not validated by a Category query DTO here and do not affect the result.
- Response: flat full category objects, not compact children; active children only, name ascending. Missing/inactive referenced children are omitted. Empty stored children return `[]` without another children query.
- Swagger: operation “List direct active children of a category”; slug example `mens-shoes`; 200 list DTO, 400 Category error (“Invalid slug”), 404 Category error (“Category not found”).
- Errors: 400 invalid slug; 404 absent/inactive parent; possible 401/500.

Request: `GET /categories/gifts/children`.

```json
{
  "success": true,
  "timestamp": "2026-09-16T12:00:00.000Z",
  "data": [{
    "_id": "507f1f77bcf86cd799439012",
    "name": "Gifts for Her",
    "slug": "gift-for-her",
    "seo": { "keywords": [] },
    "parent": "507f1f77bcf86cd799439011",
    "children": [],
    "level": 1,
    "productCount": 1,
    "createdAt": "2026-09-01T10:00:00.000Z",
    "updatedAt": "2026-09-10T10:00:00.000Z"
  }]
}
```

### GET /categories/:slug/descendants — All nested categories

- Purpose: retrieve every reachable active category below the selected active root, excluding the root itself.
- Handler/service: `findDescendants(params)` → `CategoryService.findDescendants(params.slug)`.
- Authentication: public; body: none; path: validated `slug`; query: no bound DTO or options.
- Flow: active root lookup → visited-set traversal through active children → remove root ID → fetch full descendant records, sorted by name. The final list is not depth/traversal ordered and not nested.
- Swagger: operation “List every nested active category below a category”; slug example `gift-for-her`; 200 list, 400 invalid slug, 404 category not found using Category error DTO.
- Errors: 400 slug; 404 absent/inactive root; possible 401/500. Leaf root returns 200 `[]`.

Request: `GET /categories/gifts/descendants`. For the one-child example taxonomy its JSON response is identical to the children example above. With grandchildren, their full records appear in the same flat `data` array, sorted alphabetically; they do not appear inside `children` as objects.

Example leaf response for `GET /categories/gift-for-her/descendants`:

```json
{
  "success": true,
  "timestamp": "2026-09-16T12:00:00.000Z",
  "data": []
}
```

### GET /categories/:slug/details — Category with populated children

- Purpose: one active category with compact direct child objects replacing its child-ID array.
- Handler/service: `findDetails(params)` → `CategoryService.findDetails(params.slug)`.
- Authentication: public; body: none; path: validated `slug`; query: no bound DTO/options.
- Response: root has normal public fields; children have only `_id`, `name`, `slug`, optional `image`, `level`. No grandchildren population and no explicit child sort.
- Important implementation discrepancy: Swagger says active direct children, but `.populate()` has no `match: { isActive: true }`. An inactive referenced child may therefore appear in this route. Do not assume it matches `/children`.
- Swagger: operation “Get an active category with its populated direct children”; slug example `gift-for-her`; 200 `CategoryDetailsApiResponseDto`, 400/404 Category error.
- Errors: 400 slug; 404 absent/inactive root; possible 401/500.

Request: `GET /categories/gifts/details`.

```json
{
  "success": true,
  "timestamp": "2026-09-16T12:00:00.000Z",
  "data": {
    "_id": "507f1f77bcf86cd799439011",
    "name": "Gifts",
    "slug": "gifts",
    "seo": { "keywords": [] },
    "parent": null,
    "children": [{
      "_id": "507f1f77bcf86cd799439012",
      "name": "Gifts for Her",
      "slug": "gift-for-her",
      "image": { "url": "https://cdn.example.com/categories/gift-for-her.jpg" },
      "level": 1
    }],
    "level": 0,
    "productCount": 1,
    "createdAt": "2026-09-01T10:00:00.000Z",
    "updatedAt": "2026-09-10T10:00:00.000Z"
  }
}
```

### GET /categories/:slug/products — Products across the subtree

- Purpose: paginated active products whose `category` is the active root or any active descendant reachable through active nodes.
- Handler/service: `findProducts(params, query)` → `CategoryService.findProducts(params.slug, query)`.
- Authentication: public; body: none; path: validated `slug`.
- Query: all properties in the Category product query table in section 6. Client `category`, `level`, unknown fields, and invalid values produce 400.
- Response: `data.products` contains public product fields; `data.pagination` is `{ page, limit, total, totalPages }`. Product category remains an ObjectId string, not a populated category object.
- Filters: active product status always; optional `$text`, inclusive paise pricing range, minimum average rating, availability. Product availability is not automatically required unless the query filter is supplied.
- Sorting: `newest` → creation descending, except nonempty search with default newest → text score; price sorts → numeric `pricing`; rating → average descending then review count descending.
- Swagger: operation “List active products in a category and all its descendants”; slug example `mens-shoes`; 200 `CategoryProductsApiResponseDto`; 400 imported Product error (“Invalid slug or query parameters”); 404 imported Product error (“Category not found”). Retained query properties are described through inherited DTO Swagger metadata.
- Errors: 400 validation; 404 root missing/inactive; possible 401/500. Its `ProductExceptionFilter` maps all 404s to `PRODUCT_NOT_FOUND`, even when the message is `Category not found`.
- No products yields 200 with `products: []`, `total: 0`, `totalPages: 0`. A page beyond the end can return `[]` with a nonzero total.

Request: `GET /categories/gifts/products?page=1&limit=20&minPrice=10000&maxPrice=50000&rating=4&sort=price_asc`.

```json
{
  "success": true,
  "timestamp": "2026-09-16T12:00:00.000Z",
  "data": {
    "products": [{
      "_id": "507f1f77bcf86cd799439021",
      "productId": "AbC123xyz0",
      "name": "Handmade Gift Box",
      "slug": "handmade-gift-box",
      "shortDescription": "A curated handmade gift.",
      "category": "507f1f77bcf86cd799439012",
      "images": [{ "url": "https://cdn.example.com/products/gift-box.jpg", "altText": "Handmade gift box", "position": 0 }],
      "variants": [],
      "attributes": [],
      "customization": { "text": false, "images": false, "spotifyLink": false },
      "pricing": 24900,
      "seo": { "keywords": ["gift box"] },
      "tags": ["handmade"],
      "ratings": { "average": 4.5, "distribution": { "5": 2, "4": 2 } },
      "reviewCount": 4,
      "isAvailable": true,
      "isFeatured": false,
      "createdAt": "2026-09-01T10:00:00.000Z",
      "updatedAt": "2026-09-10T10:00:00.000Z"
    }],
    "pagination": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
  }
}
```

### GET /categories/:slug — Category by slug

- Purpose: one active category with its stored direct-child IDs.
- Handler/service: `findBySlug(params)` → `CategoryService.findBySlug(params.slug)`.
- Authentication: public; body: none; path: validated `slug`; query: no bound DTO/options.
- Slug is lowercased by the service before exact repository lookup. No MongoDB ID interpretation or alias/redirect behavior.
- Swagger: operation “Get an active category by slug”; slug example `mens-shoes`; 200 `CategoryDetailApiResponseDto`, 400 invalid slug, 404 category not found using Category error DTO.
- Errors: 400 slug; 404 absent/inactive category; possible 401/500.

Request: `GET /categories/gifts` (also accepts `GET /categories/Gifts`).

```json
{
  "success": true,
  "timestamp": "2026-09-16T12:00:00.000Z",
  "data": {
    "_id": "507f1f77bcf86cd799439011",
    "name": "Gifts",
    "slug": "gifts",
    "seo": { "keywords": [] },
    "parent": null,
    "children": ["507f1f77bcf86cd799439012"],
    "level": 0,
    "productCount": 1,
    "createdAt": "2026-09-01T10:00:00.000Z",
    "updatedAt": "2026-09-10T10:00:00.000Z"
  }
}
```

## 9. Service Layer

`CategoryService` is injectable. Its constructor receives Category repository and Product service; it has no direct model access. Every method below is implemented; there are no create/update/delete service methods.

| Method | Parameters / return | Purpose, internal flow, rules, edge cases |
| --- | --- | --- |
| `findAll` | `level?: number` → `Promise<PublicCategory[]>` | Pass-through to `findPublicCategories(level)`. Relies on HTTP DTO for level validity; internal callers are not automatically pipe-validated. Empty list is valid. |
| `findTree` | `level?: number` → `Promise<CategoryTreeNode[]>` | Load all active categories without level filter. First pass: map each `_id.toString()` to copied node with empty children. Second pass: resolve stored child IDs into mapped active nodes, drop missing IDs, sort children by name. Select roots by falsy parent or exact requested stored level. No parent-link reconstruction, cycle detection, deduplication, or depth limit. |
| `findBySlug` | `slug: string` → `Promise<PublicCategory>` | Calls private `getBySlug`; returns raw public category, not an envelope. Missing/inactive category throws. |
| `findChildren` | `slug: string` → `Promise<PublicCategory[]>` | Validate existence via `getBySlug`; return `[]` immediately when children array empty; otherwise query active records for stored IDs. Does not query children by their own `parent`. |
| `findDescendants` | `slug: string` → `Promise<PublicCategory[]>` | Lookup root, collect active subtree IDs, remove root using `ObjectId.equals()`, short-circuit if empty, fetch full active records sorted by name. Traversal itself is cycle-safe. |
| `findDetails` | `slug: string` → `Promise<PublicCategoryWithChildren>` | Lowercase slug and call populated repository query directly; throw shared category-not-found exception for null. Does not reuse `getBySlug` or apply active population matching. |
| `findProducts` | `slug: string`, `query: ProductQueryDto` → `ReturnType<ProductService['findAll']>` | Lookup active root; gather active root+descendant IDs; spread query then override `category` with string ID array; delegate `ProductService.findAll`. HTTP accepts narrower `CategoryProductQueryDto`. Does not use `productCount` or perform separate product validation. |
| Private `getBySlug` | `slug: string` → `Promise<PublicCategory>` | Centralize lowercase exact active lookup and null handling for detail/children/descendants/products. No trim, generation, schema-write validation, or duplicate check. |
| Private `throwCategoryNotFound` | No params → `never` | Always throws `ApplicationException('Category not found', 'CATEGORY_NOT_FOUND', HttpStatus.NOT_FOUND)`. Shared error keeps service-level domain behavior consistent even though products filter remaps the outgoing code. |

Real tree root selection:

```typescript
return categories
  .filter((category) =>
    level === undefined ? !category.parent : category.level === level,
  )
  .map((category) => nodes.get(category._id.toString())!);
```

Real subtree product delegation:

```typescript
const category = await this.getBySlug(slug);
const categoryIds = await this.repository.findDescendantIds(category._id);
return this.productService.findAll({
  ...query,
  category: categoryIds.map((id) => id.toString()),
});
```

There are no name-uniqueness checks, slug-generation helpers, parent/child write invariants, SEO defaults from names, event handlers, or category mutation business rules in this service.

## 10. Repository Layer

`CategoryRepository extends BaseRepository<CategoryDocument>`. The repository pattern keeps persistence predicates/projections/traversal out of HTTP controllers and gives the service a focused data-access dependency. It also enables service tests with a mocked repository. The base class supplies generic CRUD, while the Category subclass owns publication-safe reads.

### Public projection and result behavior

Private `PUBLIC_CATEGORY_FIELDS` joins these exact fields into a Mongoose select string:

```text
_id name slug description image seo parent children level productCount createdAt updatedAt
```

All specialized reads use `.lean().exec()`: ordinary objects rather than hydrated Mongoose documents. They do not have `.save()`, document methods, or runtime DTO construction. `_id`/references remain ObjectIds until JSON serialization. No category aggregation pipeline is implemented.

| Function | Real query / return | Filtering, sorting, behavior |
| --- | --- | --- |
| Constructor | Inject `Model<CategoryDocument>`; call `super(categoryModel)` | Model token is Category class name |
| `findPublicCategories(level?)` | `.find({ isActive: true, ...(level === undefined ? {} : { level }) }).select(PUBLIC_CATEGORY_FIELDS).sort({ level: 1, name: 1 }).lean().exec()` → public array | No pagination, no count, no name/search filter |
| `findPublicBySlug(slug)` | `.findOne({ slug, isActive: true }).select(...).lean().exec()` → public category/null | Repository expects caller-normalized slug; no lowercasing helper in this method |
| `findChildrenByIds(ids)` | `.find({ _id: { $in: ids }, isActive: true }).select(...).sort({ name: 1 }).lean().exec()` → public array | Does not filter by parent/level; duplicate input IDs do not duplicate MongoDB documents; unknown IDs omitted |
| `findBySlugWithChildren(slug)` | Active root `findOne`, public projection, `.populate({ path: 'children', select: 'name slug image level' }).lean().exec()` → populated category/null | Child `_id` included by Mongoose default; no active-child `match`, nested population, or explicit sort |
| `findDescendantIds(rootId)` | Repeated `.find({ _id: { $in: batch }, isActive: true }).select('_id children').lean().exec()` → ObjectId array | Iterative breadth-first batching; includes active root; inactive/missing nodes stop that branch; visited set avoids repeated traversal/cycles |

### `findDescendantIds()` algorithm

1. Initialize `visited = new Set<string>()`, empty results, `pending = [rootId]`.
2. Filter pending IDs into a batch and mark each string ID visited before querying.
3. Stop if no unvisited IDs remain.
4. Query only active records in that batch and select `_id`/`children`.
5. Add returned IDs to results; queue their stored children for the next iteration.
6. Repeat until pending is empty. Return results, including root when active.

This is application-side traversal, not recursive `$graphLookup`. MongoDB batch result order is not explicitly sorted; do not expose ID discovery order as a contract. Marking a missing/inactive node visited prevents revisiting it, and its descendants are not discovered through that branch. An alternative active path can still reach a descendant.

### Inherited internal persistence methods

These methods are callable on Category repository but are not used by its current read-only service and are not endpoints. They do not automatically add `isActive: true` or the public projection; raw hydrated documents may include internal fields.

| Method | Parameters / return | Actual Mongoose behavior |
| --- | --- | --- |
| `create(data)` | Partial document → document promise | `model.create(data)`; Mongoose insert casting/defaults/document validation |
| `findById(id, projection?, options?)` | String ID → document/null | `model.findById(id, projection, options).exec()`; invalid ID can cause CastError |
| `findOne(filter, projection?, options?)` | Filter → document/null | `model.findOne(...).exec()` |
| `findMany(filter = {}, projection?, options?)` | Filter → document array | `model.find(...).exec()`; options may supply skip/limit/sort, but no built-in pagination metadata |
| `updateOne(filter, update, options = {})` | Filter/update/options → updated document/null | `findOneAndUpdate(filter, update, { ...options, new: true }).exec()`; despite name, returns a document, not UpdateResult; caller cannot override `new: true`; no default `runValidators: true` |
| `deleteOne(filter)` | Filter → deleted document/null | `findOneAndDelete(filter).exec()`; hard delete, not deactivation; no cascade/reference cleanup |
| `count(filter = {})` | Filter → number | `countDocuments(filter).exec()`; not category `productCount` |
| `exists(filter)` | Filter → boolean | `await model.exists(filter) !== null` |

Exported base `RepositoryFilter<T>` combines partial keys with arbitrary string filter keys. It is a TypeScript query helper, not input sanitization. Base updates/deletes do not maintain hierarchy or product counts and do not check related products.

### Delegated product persistence

Product repository constructs `{ status: PRODUCT_STATUS.ACTIVE }`, then optional query predicates. Category IDs become `$in` of ObjectIds. Simplified actual shape:

```typescript
const filter = {
  status: PRODUCT_STATUS.ACTIVE,
  category: { $in: categoryIds.map((id) => new Types.ObjectId(id)) },
  // Optional: $text, pricing bounds, ratings.average, isAvailable.
};
const skip = (options.page - 1) * options.limit;
const [items, total] = await Promise.all([
  model.find(filter).select(PUBLIC_PRODUCT_FIELDS)
    .sort(sort).skip(skip).limit(options.limit).lean().exec(),
  model.countDocuments(filter).exec(),
]);
```

`buildFilter()` applies `$text: { $search: search }` only when search is truthy; prices compare numeric `pricing`; rating uses `$gte`; availability uses exact Boolean. `getSort()` uses text score for truthy search plus `newest`, otherwise the four enum mappings. `orderImages()` copies each product and sorts images by position. Product service renames `items` to `products` and computes `totalPages = Math.ceil(total / limit)`.

## 11. Slug Handling

No slug is generated from a category name. The unused generic [`shared/utils/slug.util.ts`](../src/shared/utils/slug.util.ts) does not create a Category write workflow; Category does not import it.

Two separate layers apply:

| Layer | Behavior |
| --- | --- |
| Mongoose schema writes | Required string, trim, lowercase, max 140; no regex match validator |
| HTTP path validation | Max 140 and case-insensitive alphanumeric/single-hyphen pattern; no trim |
| Service lookup | `slug.toLowerCase()` followed by exact active lookup |
| Unique index | Unique stored slug across the whole collection, including inactive records, when physically installed |

Examples:

- A Mongoose write of `" Mens-Shoes "` stores `"mens-shoes"`.
- HTTP `/categories/Mens-Shoes` validates and looks up `mens-shoes`.
- HTTP slug `mens--shoes`, `mens_shoes`, or a decoded slug containing spaces returns 400.
- A schema-only write could store a lowercased slug containing spaces or underscores because the schema lacks the HTTP regex. Such a record is not reachable through these slug-validated routes.
- Duplicate names are allowed. Duplicate slugs cause MongoDB E11000 only if the unique index exists; no Category conflict translation/retry is implemented.
- Renaming a category does not regenerate its slug. There is no HTTP update workflow; a future/internal slug change has no alias or redirect and old URLs can return 404.
- `tree` matches the slug regex but collides with the static tree route.

## 12. Product Count Logic

`productCount` is stored in each category, defaults to 0, has minimum 0, is indexed, and appears in all full public category shapes. Compact populated child records omit it.

No Category or Product hook, service write, background job, aggregation backfill, increment/decrement, order event, or reconciliation mechanism in this repository maintains category counts. It changes only when a separate data writer explicitly changes it. The current implementation does not define whether it means direct-category products, subtree products, active products, or all products.

The products endpoint ignores it completely. Its `pagination.total` comes from `ProductRepository.countDocuments()` using active status, the root+active-descendant scope, and supplied filters. It can differ from `productCount` for legitimate query filters or stale/undefined count semantics. Do not use the stored count as an authoritative pagination total or hide a category solely because it is zero.

Product's `category` is a required single ObjectId reference to Category. Changing product category/status or placing an order does not update category counts in the implemented flows.

## 13. SEO Object

| Field | Storage rule | Potential frontend use |
| --- | --- | --- |
| `seo.title` | Optional, trim, max 70 | Page `<title>` or metadata title; fall back to category name client-side |
| `seo.description` | Optional, trim, max 170 | Metadata description; client may fall back to category description |
| `seo.keywords` | String array, default `[]` | Optional metadata/internal discovery; included in declared Category text index |

Fallbacks are frontend integration suggestions, not server behavior. The backend does not derive SEO values, generate HTML tags, sanitize HTML, enforce keyword SEO usefulness, or return a category canonical URL. `seo` normally defaults to `{ keywords: [] }` for Mongoose-created records; explicitly null or legacy data can require defensive handling.

There is no SEO-only endpoint or update DTO. Changing SEO through a separate internal writer must respect schema limits and cache visibility windows.

## 14. Validation Rules

### Automatic HTTP validation

Real global pipe:

```typescript
@Injectable()
export class GlobalValidationPipe extends ValidationPipe {
  constructor() {
    super({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: true },
    });
  }
}
```

`AppModule` registers `{ provide: APP_PIPE, useClass: GlobalValidationPipe }`. The pipe runs automatically on bound DTO arguments before controller invocation. `transform` creates DTO instances and applies defaults/conversion. `whitelist` permits properties carrying validation metadata; `forbidNonWhitelisted` rejects unknown fields instead of silently accepting them. Implicit conversion can change input types before validators inspect them.

| Decorator / rule | Actual use and reason |
| --- | --- |
| `@IsString()` | Slug and inherited search must validate as strings after transformation |
| `@MaxLength()` | Slug ≤ 140; product search ≤ 100; limits unbounded input length |
| `@Matches()` | Slug path pattern; restricts URL lookup vocabulary |
| `@IsOptional()` | Skips other validators for undefined/null optional properties; does not make empty strings equivalent to omission |
| `@Type(() => Number)` | Converts level, pagination, prices, rating before validation; transformation, not a validator |
| `@IsInt()` | Level, page, limit must be integers; prevents fractional depth/pagination |
| `@Min()` | Level/prices/rating ≥ 0; page/limit ≥ 1 |
| `@Max()` | Limit ≤ 100; rating ≤ 5 |
| `@IsNumber()` | Prices/rating must be numeric; standard checks reject NaN/Infinity; decimals allowed |
| `@Transform()` | Product availability string normalization; applied along with implicit conversion |
| `@IsBoolean()` | Inherited availability must be a Boolean after transformation |
| `@IsEnum(ProductSort)` | Sort must be one of the four allowed values; avoids arbitrary client sort keys |
| `@IsValidPriceRange()` | Custom product validator on maxPrice; accepts absent max, requires numeric present max and max ≥ present min |
| `@IsMongoId()` | Present on generic Product query `category`, deliberately omitted from Category product HTTP query |
| `@ValidateNested()` | Not used by Category; there are no nested request DTOs |

### Schema-write rules

| Rule | Meaning / why |
| --- | --- |
| Required name/slug | Category identity/display fields cannot be missing or empty after Mongoose required-string validation |
| Required image URL when embedded image supplied | An image object must identify an asset; format is not checked |
| Name 120, slug 140, description 1,000 | Shared `CATEGORY_VALIDATION` constants bound stored text sizes |
| SEO title 70, SEO description 170 | Shared limits for stored metadata |
| Trim name/slug/description/image URL/SEO title/SEO description | Normalize surrounding whitespace on Mongoose writes |
| Lowercase slug | Normalize stored slug case |
| Level/productCount minimum 0 | Reject negative values during applicable schema validation; does not enforce integers |
| Unique slug index | Database-level uniqueness, not a class-validator/Mongoose required validator |
| ObjectId references | Mongoose casting validates ID representation, not referenced document existence |

Mongoose document validation and DTO validation are separate. Direct MongoDB writes bypass Mongoose setters/defaults/validators/timestamps. Base repository `updateOne()` does not enable update validators by default; callers must explicitly request `runValidators: true` where validation is required.

### Coercion caveats

`Number('')` is 0: an empty `level=` can become valid level 0, empty price/rating can become 0, while empty page/limit becomes 0 and fails minimum 1. Whitespace-only numeric strings can behave similarly. HTTP query strings representing the text `null` are not JavaScript null and should not be used as omission.

Global implicit Boolean conversion runs before the availability transformer for the current DTO/pipe combination. A direct, database-free probe of the real `GlobalValidationPipe` with `CategoryProductQueryDto` confirmed that `"false"` and `"nonsense"` both become Boolean `true` and pass validation. The custom string comparison is therefore ineffective for those HTTP query values. This is observed behavior, not merely a theoretical warning. See section 23 for debugging guidance.

| Input to the actual pipe | Verified transformed result / error |
| --- | --- |
| Product query `{}` | `{ page: 1, limit: 20, sort: 'newest' }` |
| Product query `{ available: 'false' }` | `available: true` with default pagination/sort |
| Product query `{ available: 'nonsense' }` | `available: true`, not a validation error |
| Product query `{ category: '507f1f77bcf86cd799439011' }` | 400, `property category should not exist` |
| Category query `{ level: '' }` | `{ level: 0 }` |
| Category query `{ level: 'abc' }` | 400, nonnegative/integer validation failures |
| Slug params `{ slug: 'Mens-Shoes' }` | Accepted unchanged by pipe; lowercasing happens later in service |

These probes did not start the application or connect to MongoDB. An in-memory Category model probe also confirmed trim/lowercase setters and default `parent`, `children`, `level`, `productCount`, `isActive`, and `seo.keywords`; document timestamps are assigned on persistence, not on merely constructing an unsaved document.

## 15. Error Handling

There are two outward error contracts. The examples reflect actual filters; messages generated by class-validator can include multiple validation failures and their ordering should not be relied on.

### Normal Category routes: global filter

| Status | Trigger / code |
| --- | --- |
| 400 | Slug/query/unknown-property validation → typically `HTTP_400` |
| 401 | Supplied invalid Authorization/token/verified-phone failure → typically `HTTP_401` |
| 404 | Missing/inactive slug → `CATEGORY_NOT_FOUND` |
| 404 | Unmatched route, including unsupported writes → normally `HTTP_404` with Nest route-not-found message |
| 500 | Non-HTTP exception, MongoDB failure, malformed stored-data handling → `INTERNAL_SERVER_ERROR` |

Not-found example:

```json
{
  "success": false,
  "timestamp": "2026-09-16T12:00:00.000Z",
  "path": "/categories/unknown",
  "statusCode": 404,
  "message": "Category not found",
  "errorCode": "CATEGORY_NOT_FOUND"
}
```

Invalid level example (`GET /categories?level=-1`):

```json
{
  "success": false,
  "timestamp": "2026-09-16T12:00:00.000Z",
  "path": "/categories?level=-1",
  "statusCode": 400,
  "message": ["level must not be less than 0"],
  "errorCode": "HTTP_400"
}
```

Unknown query example message: `["property page should not exist"]` for `/categories?page=1`. Bad slug example message includes `slug must contain only letters, numbers, and hyphens`.

Unexpected errors are logged with method/URL and stack by the global filter; clients receive:

```json
{
  "success": false,
  "timestamp": "2026-09-16T12:00:00.000Z",
  "path": "/categories",
  "statusCode": 500,
  "message": "Internal server error",
  "errorCode": "INTERNAL_SERVER_ERROR"
}
```

`AllExceptionsFilter` uses a provided `HttpException` body `errorCode` when present, otherwise `HTTP_<status>` for object bodies. A string-valued HTTP exception response falls back to `HTTP_ERROR`.

### Products route: `ProductExceptionFilter`

Applied with `@UseFilters(ProductExceptionFilter)` on `findProducts()` only. It handles route exceptions, including validation and service failures, using HTTP status for its code, ignoring the original domain `errorCode`.

| Status | Filter code | Notes |
| --- | --- | --- |
| 400 and other non-special 4xx | `VALIDATION_ERROR` | Validation messages joined with comma+space into one string |
| 401 | `UNAUTHORIZED` | Includes optional Firebase-auth failures for a matched products route |
| 404 | `PRODUCT_NOT_FOUND` | Can be a missing category; message remains `Category not found` |
| 409 | `PRODUCT_CONFLICT` | Filter supports this, but current Category read workflow does not intentionally raise conflict |
| 500 / non-HTTP exception | `INTERNAL_SERVER_ERROR` | Generic message; this filter has no logger of its own |

Missing category on `/categories/unknown/products`:

```json
{
  "success": false,
  "timestamp": "2026-09-16T12:00:00.000Z",
  "error": { "code": "PRODUCT_NOT_FOUND", "message": "Category not found" }
}
```

Invalid price range:

```json
{
  "success": false,
  "timestamp": "2026-09-16T12:00:00.000Z",
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "maxPrice must be greater than or equal to minPrice"
  }
}
```

Malformed bearer header can produce `A valid Bearer token is required`; token verification failure produces `Invalid or expired Firebase ID token`; lacking Firebase `phone_number` produces `Firebase account does not have a verified phone number`.

No HTTP Category create/update route raises a duplicate-name/slug 409 because none exists. Internal writes can encounter raw E11000 (duplicate slug) or Mongoose ValidationError/CastError. These are not translated by Category service; if propagated through an HTTP handler as non-HTTP exceptions they become generic 500 rather than automatically 400/409.

## 16. Swagger Documentation

`src/main.ts` builds an OpenAPI document titled `Ecommerce API`, description `Public catalog and platform API`, version `1.0`, and mounts Swagger UI at `/docs`. Firebase bearer and guest-order API-key security schemes are configured globally as available schemes, not category authentication requirements.

| Annotation | Category usage |
| --- | --- |
| `@ApiTags('Categories')` | Groups all seven Category operations |
| `@ApiOperation({ summary })` | Describes each handler's operation |
| `@ApiQuery` | Explicit optional level docs on list/tree |
| `@ApiParam` | Slug example on dynamic routes |
| `@ApiOkResponse({ type })` | 200 category/list/tree/details/products envelope model |
| `@ApiBadRequestResponse({ type, description })` | 400 error model and validation description |
| `@ApiNotFoundResponse({ type, description })` | 404 on slug-based handlers, not list/tree |
| `@ApiResponse` | Generic decorator not directly used; specialized response decorators above are used instead |
| `@ApiProperty` | Required response-model fields, examples, nested types, array types, documented minima/defaults |
| `@ApiPropertyOptional` | Optional query/response fields and nullable parent metadata |
| `OmitType` | Reuses product query metadata and response contracts while replacing/removing specific fields |

Real products annotation:

```typescript
@ApiOkResponse({ type: CategoryProductsApiResponseDto })
@ApiBadRequestResponse({
  type: ProductErrorResponseDto,
  description: 'Invalid slug or query parameters',
})
@ApiNotFoundResponse({
  type: ProductErrorResponseDto,
  description: 'Category not found',
})
@UseFilters(ProductExceptionFilter)
```

Category controller has no `@ApiBearerAuth()` or admin security annotation. Response DTOs model the global wrapper, while controllers return unwrapped values; do not wrap service results again. Swagger does not enforce response shape or verify deployed database invariants. Known documentation/runtime mismatches include inactive populated details children, availability coercion, and lack of declared 401/500 responses.

## 17. MongoDB Behavior

- IDs: `_id`, `parent`, `children`, and Product `category` use ObjectId representation. Public HTTP Category lookup is by slug only. ObjectIds serialize to strings; frontend IDs should remain opaque identifiers.
- Referential integrity: `ref: 'Category'` enables population; it is not a foreign-key constraint. Parent/child/product references can dangle. No Mongoose middleware validates reciprocal links or category existence.
- Hierarchy: the model stores both parent and children; no automatic synchronization. Tree/descendants/products follow `children`; default tree roots use `parent`; exact level selection trusts `level`.
- Unique slug: database index, not service validation. Inactive records still occupy slugs. Index installation matters because production `autoIndex` is false.
- Timestamps: Mongoose-managed inserts/updates use `timestamps: true`; reads and population do not update timestamps; direct MongoDB writes must manage them separately. Base `findOneAndUpdate` normally updates `updatedAt` through Mongoose timestamps.
- Versioning: `versionKey: false` means no `__v`; no explicit optimistic-concurrency setting exists.
- Reads: public methods use lean/projections; normal references remain IDs except details population and service-generated trees.
- Updates: only inherited internal `findOneAndUpdate` helper; updated document returned, validators not enabled by default, no transactions/count/link synchronization.
- Delete: only inherited internal hard-delete helper; no soft-delete endpoint, related-product guard, cascade, image cleanup, or reference cleanup. `isActive: false` is a possible stored state, not a provided HTTP deletion workflow.
- Consistency: subtree traversal and product page/count span multiple database operations. No snapshot transaction guarantees that taxonomy/page/count cannot change between queries.

## 18. Security Considerations

Actual authentication is Firebase ID-token verification through a globally registered `FirebaseAuthGuard` in Auth module, not a custom Category JWT/Passport/admin guard.

`@Public()` does not mean “ignore every Authorization header.” Real guard logic starts with:

```typescript
const header = request.headers.authorization;
if (!header && isPublic) return true;
if (!header) throw new UnauthorizedException('Bearer token is required');

const [scheme, token, extra] = header.split(' ');
if (scheme?.toLowerCase() !== 'bearer' || !token || extra) {
  throw new UnauthorizedException('A valid Bearer token is required');
}
```

A supplied token is verified by `verifyIdToken(token, true)` and must contain `phone_number`. The guard calls `AuthenticatedCustomerService.findOrCreate()`, which performs an upsert and attaches `request.user`. Category handlers do not use that identity or return personalized data. Anonymous requests avoid this Firebase/customer work.

Other implemented controls and boundaries:

| Control | Actual scope |
| --- | --- |
| Input validation / whitelist | Bound DTO properties validated; unknown category list/tree/products query properties rejected |
| Restricted filters | Services/repositories construct predicates; no raw client MongoDB filter or arbitrary sort is accepted |
| Public projection | Excludes root `isActive`; details still may expose compact inactive child records because population lacks match |
| Helmet / CORS | Shared middleware; CORS uses configured `frontendOrigins` with credentials; not an authentication substitute |
| Error masking | Unexpected exception details are not sent to clients |
| Public cache headers | Responses are shared-cache eligible; Category currently has no personalized output |
| Throttler configuration | App sets 100 requests per 60 seconds, but no `ThrottlerGuard` registration is present; do not claim enforced Category rate limiting |
| Sanitization | Trim/lowercase setters and structural validation only; no HTML sanitizer, media URL allowlist, or keyword sanitization |
| Admin/RBAC | Not implemented; roles metadata elsewhere does not establish Category role enforcement |

Do not expose inherited repository writes as admin endpoints without adding real authorization and mutation rules. Frontends should render descriptions/names as text or escape/sanitize at any HTML boundary; the schema itself does not remove markup. Category image URLs should not be treated as proof of trusted uploaded assets.

## 19. Integration with Other Modules

| Consumer / relationship | Actual data flow |
| --- | --- |
| Product module | Category imports Product module and delegates subtree listings to Product service. Product records have one required Category ObjectId ref; public product output keeps this ID unpopulated. Generic `/products` filtering is a separate Product API; Category route overrides scope with root+descendants. |
| Orders module | No Category service/repository import or category lookup in Orders. Orders registers Product model for authoritative checkout; category data is only indirectly associated through products. No category counts updated when orders are created. |
| Customers/Auth | Optional supplied Firebase token can cause customer upsert through global guard before any Category handler. No Category customer-specific logic. |
| Wishlist | No direct Category dependency; uses Product data separately. Category does not manage wishlist records. |
| Admin dashboard | No implemented Category admin backend contract. Public reads can support navigation; mutations require a separately authorized future workflow. |
| Frontend | Flat list for cards, tree for navigation, slug read for page metadata, children/descendants for browsing, products for scoped listings. Must respect different `children` shapes and error envelopes. |
| Firebase Storage | Auth exports storage support, but Category does not inject it, upload assets, validate asset ownership, or delete images. `image.url` is only stored metadata. |

No events/webhooks/subscriptions synchronize category changes across modules.

## 20. Frontend Integration Examples

### Shared fetch helper handling both error contracts

```typescript
const API_BASE = 'http://localhost:8080';

async function getCategoryApi<T>(path: string): Promise<T> {
  // Public catalog reads do not need an Authorization header.
  const response = await fetch(`${API_BASE}${path}`);
  const body = await response.json();
  if (!response.ok || !body.success) {
    const message = body.error?.message ?? body.message ?? 'Request failed';
    throw new Error(Array.isArray(message) ? message.join(', ') : String(message));
  }
  return body.data as T;
}

type CategoryCard = {
  _id: string;
  name: string;
  slug: string;
  image?: { url: string };
  productCount: number;
};

const categories = await getCategoryApi<CategoryCard[]>('/categories?level=0');
```

`CategoryCard` is a local frontend subset, not an exported backend DTO. Additional returned fields are still present on the fetched objects.

### Display category cards (React/TSX)

```tsx
function CategoryCards({ categories }: { categories: CategoryCard[] }) {
  return (
    <div>
      {categories.map((category) => (
        <a key={category._id} href={`/categories/${encodeURIComponent(category.slug)}`}>
          {category.image?.url && (
            <img src={category.image.url} alt={category.name} />
          )}
          <h2>{category.name}</h2>
        </a>
      ))}
    </div>
  );
}
```

Image alt text here is a frontend fallback because Category image has only `url`. Do not label `productCount` as an authoritative active subtree total until an external writer defines and maintains its semantics.

### Category page metadata and paginated products

```typescript
const slug = encodeURIComponent('gift-for-her');
const category = await getCategoryApi<{
  name: string;
  description?: string;
  seo?: { title?: string; description?: string; keywords: string[] };
}>(`/categories/${slug}`);

const metadata = {
  title: category.seo?.title || category.name,
  description: category.seo?.description || category.description,
};

const query = new URLSearchParams({ page: '1', limit: '20', sort: 'price_asc' });
const result = await getCategoryApi<{
  products: Array<{ _id: string; name: string; pricing: number }>;
  pagination: { page: number; limit: number; total: number; totalPages: number };
}>(`/categories/${slug}/products?${query}`);

// Pricing is paise: 24900 is INR 249.00.
const prices = result.products.map((product) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
    .format(product.pricing / 100),
);
```

### Admin create/update integration

Not available. There is no correct production `fetch(..., { method: 'POST' | 'PATCH' | 'DELETE' })` category example to supply. Do not wire a dashboard form to invented endpoints or assume a bearer token grants admin write rights. A future implementation needs explicit authorization, request DTOs, service business rules, repository writes, and documented error contracts first.

## 21. Example API Collection

All seven implemented endpoints are included below. GET requests have no body. IDs/slugs must exist in the target database; examples assume the sample taxonomy in section 4. Substitute your configured server origin.

### cURL

On Windows PowerShell use `curl.exe` if `curl` is aliased to another command. Quoted URLs prevent `&` query separators from being interpreted by the shell.

```bash
# List active categories at one stored level; omit ?level=0 for all levels.
curl --request GET "http://localhost:8080/categories?level=0" --header "Accept: application/json"

# Nested tree; optionally append ?level=1 to choose that root level.
curl --request GET "http://localhost:8080/categories/tree" --header "Accept: application/json"

# Direct active children.
curl --request GET "http://localhost:8080/categories/gifts/children" --header "Accept: application/json"

# All active descendants, excluding the root.
curl --request GET "http://localhost:8080/categories/gifts/descendants" --header "Accept: application/json"

# Active root with compact populated children (not filtered for active state).
curl --request GET "http://localhost:8080/categories/gifts/details" --header "Accept: application/json"

# Active subtree products with pagination and filters.
curl --request GET "http://localhost:8080/categories/gifts/products?page=1&limit=20&search=handmade&minPrice=10000&maxPrice=50000&rating=4&sort=price_asc" --header "Accept: application/json"

# Active category by slug.
curl --request GET "http://localhost:8080/categories/gifts" --header "Accept: application/json"
```

Availability is intentionally omitted in this collection because strict true/false query semantics are not guaranteed by the current implicit conversion; see sections 14/23.

### Raw HTTP / HTTP-client file syntax

These requests can be pasted into an HTTP-client editor; `@baseUrl` and `{{baseUrl}}` are client variables, not server syntax. Expected JSON response shapes are shown individually in section 8.

```http
@baseUrl = http://localhost:8080
@slug = gifts

### List
GET {{baseUrl}}/categories?level=0
Accept: application/json

### Tree
GET {{baseUrl}}/categories/tree
Accept: application/json

### Direct children
GET {{baseUrl}}/categories/{{slug}}/children
Accept: application/json

### Descendants
GET {{baseUrl}}/categories/{{slug}}/descendants
Accept: application/json

### Populated details
GET {{baseUrl}}/categories/{{slug}}/details
Accept: application/json

### Subtree products
GET {{baseUrl}}/categories/{{slug}}/products?page=1&limit=20&sort=newest
Accept: application/json

### By slug
GET {{baseUrl}}/categories/{{slug}}
Accept: application/json
```

### Importable Postman collection JSON

Copy this JSON into Postman via Import → Raw text. Collection auth is `noauth`; all requests are GET without bodies. Change `baseUrl` and `slug` collection variables. The products request demonstrates default pagination and sort; add the allowed filters from section 6 as query parameters when needed.

```json
{
  "info": {
    "name": "Category Module — Public Reads",
    "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
  },
  "auth": { "type": "noauth" },
  "variable": [
    { "key": "baseUrl", "value": "http://localhost:8080" },
    { "key": "slug", "value": "gifts" }
  ],
  "item": [
    { "name": "List categories", "request": { "method": "GET", "header": [{ "key": "Accept", "value": "application/json" }], "url": "{{baseUrl}}/categories?level=0" } },
    { "name": "Category tree", "request": { "method": "GET", "header": [{ "key": "Accept", "value": "application/json" }], "url": "{{baseUrl}}/categories/tree" } },
    { "name": "Direct children", "request": { "method": "GET", "header": [{ "key": "Accept", "value": "application/json" }], "url": "{{baseUrl}}/categories/{{slug}}/children" } },
    { "name": "Descendants", "request": { "method": "GET", "header": [{ "key": "Accept", "value": "application/json" }], "url": "{{baseUrl}}/categories/{{slug}}/descendants" } },
    { "name": "Populated details", "request": { "method": "GET", "header": [{ "key": "Accept", "value": "application/json" }], "url": "{{baseUrl}}/categories/{{slug}}/details" } },
    { "name": "Subtree products", "request": { "method": "GET", "header": [{ "key": "Accept", "value": "application/json" }], "url": "{{baseUrl}}/categories/{{slug}}/products?page=1&limit=20&sort=newest" } },
    { "name": "Category by slug", "request": { "method": "GET", "header": [{ "key": "Accept", "value": "application/json" }], "url": "{{baseUrl}}/categories/{{slug}}" } }
  ]
}
```

Useful negative checks:

```http
### 400: invalid level
GET {{baseUrl}}/categories?level=-1

### 400: unsupported list pagination
GET {{baseUrl}}/categories?page=1

### 400: invalid slug
GET {{baseUrl}}/categories/gifts--for-her

### 404: missing category, normal global error shape
GET {{baseUrl}}/categories/unknown

### 404: missing category, products error shape
GET {{baseUrl}}/categories/unknown/products

### 400: contradictory prices
GET {{baseUrl}}/categories/{{slug}}/products?minPrice=50000&maxPrice=10000

### 400: forbidden client category scope
GET {{baseUrl}}/categories/{{slug}}/products?category=507f1f77bcf86cd799439011
```

No POST/PATCH/DELETE API examples are included because those endpoints are not implemented.

## 22. Common Developer Workflows

### Fetching and navigating categories

1. Use `/categories` for the flat taxonomy or `/categories?level=0` for one depth.
2. Use `/categories/tree` for nested navigation; do not recursively fetch every children endpoint just to build a menu.
3. Navigate using `slug`, not a fabricated category-ID route.
4. Use `/categories/:slug/products` for root+descendant scope and pagination; use `pagination.total` rather than stored `productCount`.
5. Be explicit about endpoint-dependent `children`: IDs on normal reads, full nodes on tree, compact objects on details.

### Creating a category

No supported HTTP workflow exists. If maintaining data through a separately approved writer, the schema requires name and slug and normally supplies defaults. That writer must explicitly manage valid HTTP-reachable slug format, reciprocal parent/children links, level, and any count semantics. Inherited `create()` alone does not establish these business invariants. This is an implementation boundary, not permission to edit production data directly.

### Updating a category

No supported HTTP workflow exists. A separately approved/internal implementation must consider schema setters, `runValidators`, slug collisions, timestamps, reciprocal hierarchy changes, and cache propagation. Updating name alone does not change slug. Updating SEO only has no dedicated method; nested `$set` paths can preserve other SEO fields, whereas replacing the entire object can remove existing title/description. Image changes only alter metadata; no media lifecycle integration exists.

### Deleting or deactivating a category

No HTTP workflow exists. Internal inherited delete is hard deletion with no cascade. Before any separately authorized mutation, inspect parent/child links and Product references; otherwise reads can omit nodes or products become difficult to discover. Setting inactive does not release the slug and can prune descendant traversal through that node. Category module does not enforce a safe-deletion rule.

### Debugging validation issues

1. Check the actual route's DTO; list/tree accept only level, products accept product filters minus category, other slug routes bind only params.
2. Distinguish 400 validation from 404 inactive/missing category and from 401 caused by an unnecessary stale Authorization header.
3. Inspect `message` array on normal errors or `error.message` string on products errors.
4. Check transformed values: numeric empty strings, Boolean implicit conversion, valid integer pagination, enum spelling, and cross-field price bounds.
5. Test with the same global pipe options; direct service calls do not reproduce DTO validation.

### Debugging duplicate slugs

1. Confirm the failing operation is a separate writer, not one of these GET endpoints.
2. Inspect normalized stored slug and any inactive record occupying it.
3. Inspect physical indexes; E11000 refers to MongoDB uniqueness, while absence of E11000 does not prove a missing service check is safe.
4. Choose a collision resolution in the writer; Category has no automatic suffix/merge/reactivation behavior.
5. If duplicates already exist without an index, reconcile data through an approved migration before establishing uniqueness. Do not delete categories as an automatic repair.

### Debugging hierarchy/product mismatches

- Category appears in flat list but not tree: inspect `parent` root status and whether an active reachable parent's `children` includes it.
- Children endpoint and details disagree: details population does not filter active child state.
- Products under a grandchild missing: inspect every active link along the stored children path, product `status`, product category ID, and query filters.
- Count mismatch: stored `productCount` is not maintained; inspect the products count query instead.
- Changes not visible: compare origin response versus browser/CDN cache; Category headers allow browser caching for 300 seconds/shared caching for 900 seconds, products 60/300.

## 23. Edge Cases

| Case | Actual behavior / consequence |
| --- | --- |
| Duplicate category names | Allowed; no name unique index or service check. Sorting tied names has no explicit `_id` tiebreaker. |
| Duplicate slugs | Unique installed index rejects writes; inactive categories still collide; no suffix retries/conflict handling here. |
| Missing/inactive category | Slug endpoints throw same 404 `CATEGORY_NOT_FOUND` internally; products filter changes outgoing code to `PRODUCT_NOT_FOUND`. |
| Invalid ObjectId supplied as route | Route is a slug, not ID; a 24-hex string can validate as a slug and return 404 unless that exact slug exists. No Category ID endpoint. Internal invalid `findById()` can CastError. |
| Client `category` on products query | Rejected as non-whitelisted; service generates category scope itself. |
| Empty optional text | Optional schema description/SEO strings can be empty after trim; no minimum length. Empty search is accepted and ignored because repository checks truthiness. |
| Empty numeric query | Conversion can make it 0; level/price/rating may validate, pagination fails minimum 1. |
| `available=false` or arbitrary nonempty string | Real pipe probes confirmed `false` and `nonsense` query strings become true before custom transformer; do not assume strict Boolean parsing. |
| SEO-only changes | No endpoint; separate internal writer needs partial nested updates or intentionally replace entire SEO object; no server SEO fallback. |
| Image changes/removal | No endpoint/upload/delete workflow; optional metadata only; supplied image needs URL during document validation, not validated URL syntax. |
| Root with no children | Children/descendants `[]`; tree children `[]`; products still include root's active products. |
| Missing/inactive referenced child | Tree/children exclude it; active traversal stops at it; populated details can include inactive child and omits nonexistent referenced array documents. |
| Active grandchild below inactive node | Not discovered through that inactive path; can still be reached through another active reference path. |
| Parent and child arrays disagree | No correction; child reads/traversal trust child IDs, tree roots trust parent, level trusts stored number. |
| Duplicate child IDs | Tree mapping can include same node multiple times; descendants traversal deduplicates visits; `$in` children query returns each stored document once. |
| Child referenced by multiple parents | Tree can repeat the same node under multiple branches; no uniqueness/one-parent validation. |
| Cyclic child IDs | Descendant traversal terminates via visited set; tree builds circular shared node references and can fail JSON serialization if reachable. No cycle validator. |
| Wrong/decimal stored level | Schema only enforces minimum; HTTP level filter requires integers; default roots still use parent. |
| Decimal stored product count | Schema permits nonnegative number; field name does not establish integer semantics. |
| Reserved slug `tree` | Static tree route wins; normal single-category lookup is shadowed. Other subroutes can still use `tree` as a slug. |
| No results/page beyond end | 200 empty arrays; products retain count metadata, zero-result totalPages is 0. |
| Very deep hierarchy | Traversal adds repeated batch queries; tree serialization/recursive client rendering can be costly; no depth maximum. |
| Legacy/direct-write missing fields | Lean reads do not hydrate defaults; service assumes `children` exists and is an ObjectId array. Bad legacy data can throw `.map`, `.length`, or `.toString` errors and return 500. |
| Explicit null optional nested fields | Defaults generally apply to undefined, not explicit null; frontend should not assume every legacy SEO/image object exists. No incoming Category write DTO normalizes null. |
| Concurrent taxonomy/product changes | Multi-query traversal and parallel page/count have no snapshot; results/count may reflect different moments. |
| Valid token on public read | Can trigger Customer upsert before catalog work; malformed/expired token can block an otherwise anonymous-readable resource. |

## 24. Performance Notes

- Public projections reduce document payload and avoid returning active-state internals. Lean reads avoid hydration overhead.
- Flat categories and trees are not paginated. `findTree()` deliberately fetches all active categories even when `level` is supplied, because deeper children must remain available.
- Tree construction uses two map-based passes over nodes and references, plus per-node child sorting. Memory holds all active category objects and resolved links. It is not a repository recursion per node.
- `findDescendantIds()` batches each reachable frontier, queries only `_id`/`children`, and deduplicates visits. Query count depends on subtree depth and possible final missing/visited frontiers, not simply one request per category.
- Descendants endpoint adds a final full-record query; products endpoint adds product page/count queries after traversal. Children endpoint avoids a second query when root's children array is empty.
- Slug uniqueness/index supports point lookups. `_id` index supports children/traversal `$in` predicates.
- `category_tree_listing` does not include list's `name` sort. `category_children_listing` does not include name either and current children reads do not use its parent predicate. Do not infer full sort coverage from schema test names.
- Declared category text/count indexes are not consumed by current Category query methods. They are not evidence of implemented search/count dashboards.
- Product page and count queries execute concurrently. Offset pagination uses `(page - 1) * limit`; limit is capped at 100, but page has no maximum and large skips can cost more.
- Product indexes include `{ category, status, createdAt }`, `{ category, status, pricing }`, and `{ category, status, ratings.average, reviewCount }`, plus catalog text index. Exact query-plan effectiveness depends on scope/filter combinations and physically deployed indexes; inspect explain plans only when investigating observed issues.
- Product images are sorted in application memory on the returned page. Variants and nested public data are otherwise returned by projection, not individually paginated.
- HTTP caching advertises category 300/900-second browser/shared lifetimes and products 60/300. It neither avoids origin database queries without an actual cache nor supplies cache invalidation, ETags configured by Category, or Redis storage.

The appropriate first performance checks are the actual route/query, number of category records/depth, physical indexes, filters, response size, and origin-vs-cache behavior. No extra caching infrastructure or enterprise optimization is required merely to understand this module.

## 25. Maintenance Guide

The following describes safe future development steps; none of these changes is implemented by this documentation task.

### Add a stored field

1. Define whether it is public/internal, optional/required, and how existing records acquire it.
2. Update `CategoryTreeItem` or the relevant nested interface for the compile-time contract.
3. Add `@Prop` schema definition with correct type/default/constraints. Do not mistake a `!` assertion for runtime required validation.
4. If public, update `PUBLIC_CATEGORY_FIELDS`, `CategoryResponseDto`, and any affected compact child pick/populate/DTO. Tree/details inherit most normal fields, but compact children are explicitly picked.
5. If internal, consider that `PublicCategory` currently omits only `isActive`; its type definition must continue matching the runtime projection when additional internal fields are introduced.
6. Update canonical schema field tests: they compare the exact path list. Add behavior/default validation tests as needed.
7. Plan legacy-data backfill and physical index deployment if appropriate; schema edits do not migrate existing lean results.
8. Update this field table, examples, Swagger, and integration guidance.

### Add a read endpoint

1. Define exact result shape, active filtering, cache policy, and error contract.
2. Add typed DTOs for any query/params; Swagger-only properties are not accepted by strict validation without validator metadata.
3. Add repository query and service orchestration, keeping controller thin.
4. Place static routes before generic `:slug` routes and test route collisions.
5. Add real response/error Swagger decorators; decide explicitly whether to use the global or products error format.
6. Add route/DTO/service/repository coverage and an HTTP example. Do not wrap the result twice.

### Add a future admin write endpoint

Before implementing CRUD, explicitly decide and enforce actual admin authorization. Simply removing `@Public()` would require a Firebase-authenticated customer, not prove admin privileges. The class-level public marker makes route security especially important; separating admin/public controllers may make the intended boundary clearer, but no such separation currently exists.

Define create/update DTOs and writable nested DTOs; add business rules for slug uniqueness/reachability, reciprocal hierarchy/level consistency, cycles, active-state changes, linked products, count semantics, and media handling. Use appropriate database error translation and tested concurrent uniqueness behavior. For nested request objects, add proper nested validation/transformation rather than assuming response DTO decorators validate input.

### Add or change validation

- Update shared `CATEGORY_VALIDATION` for existing Category text limits and every affected schema/DTO/Swagger declaration.
- Add class-validator decorators to the bound request DTO, including retained mapped-type metadata where relevant.
- Reproduce tests with `GlobalValidationPipe` options, particularly implicit conversion. Fixing Boolean normalization would require a deliberate code change and regression tests; documenting intended `true`/`false` alone is insufficient.
- Keep schema validation in place for internal writers. Future update methods should set `runValidators: true` when relying on update validation and test its actual nested-update behavior.
- Document null, empty, omitted, boundary, and invalid values separately.

### Change repository/schema/Swagger

- Keep active filtering and public projections consistent; inherited generic helpers are not publication-safe by default.
- If details must truly return active children, change population matching and tests in a future code task; currently this documentation must preserve the observed discrepancy.
- Schema index edits require a separate production deployment plan because `autoIndex` is development-only. Avoid treating `syncIndexes()` or dropping indexes as a routine harmless read check.
- Update Swagger response DTOs alongside real output types. Response decorators neither serialize DTO instances nor validate data.
- Preserve the products error contract or deliberately coordinate a breaking change with frontend clients.
- When counts become maintained, first define direct/subtree and active/all semantics, writer responsibilities, and reconciliation; then update section 12 and examples.

### Testing and current coverage

Category currently contains only `schemas/category.schema.spec.ts`. Its four tests check index key declarations and canonical schema shape/options; they do not execute MongoDB queries, verify physical indexes, validate runtime DTO conversions, or exercise the seven endpoints. There are no Category-specific service/controller/repository test files. `test/app.e2e-spec.ts` covers `/health`, not Category, and imports the complete app.

Documentation verification ran the existing Category schema suite successfully (4/4 tests). All 14 JSON code blocks parsed successfully, all 30 linked local source paths resolved, the embedded Postman collection contains all seven implemented endpoints, and all 34 exported Category declarations are covered. Production-source compilation passed with `tsc --project tsconfig.build.json --noEmit --incremental false`. A full-project `tsc --noEmit --incremental false` check reported existing errors in Customer, Order, and Product test files, not Category implementation files; no code was changed to address them. These checks are not a claim of database-backed Category endpoint coverage.

Useful existing commands:

```bash
# Existing Category schema tests only; no database required.
npm test -- --runInBand --runTestsByPath src/modules/category/schemas/category.schema.spec.ts

# Compile-check production sources without writing build output.
npx tsc --project tsconfig.build.json --noEmit --incremental false

# Full-project check includes tests; currently reports unrelated test type errors.
npx tsc --noEmit --incremental false

# Full unit suite; separate from database-backed E2E.
npm test -- --runInBand
```

`npm run lint` includes `--fix`, and `npm run format` rewrites source files; neither is a read-only documentation verification command. `npm run build` generates output. For documentation-only work, keep code untouched and verify Markdown/examples independently.

High-value future regression coverage: all seven routes and Swagger contracts, strict query whitelist, availability coercion, children-versus-details active filtering, traversal cycles/missing nodes, tree cycles/level roots, stale count behavior, pagination totals, optional-auth behavior, and production index deployment. These are coverage suggestions, not tests claimed to exist.

### Documentation synchronization checklist

- Every file/export/helper/schema/DTO and controller route remains inventoried.
- Endpoint paths, query defaults/validation, projection shapes, caching, and examples match real code.
- No admin/CRUD/count maintenance/slug-generation/security feature is described as implemented before it exists.
- Field/interface/schema/response types and index tables reflect changes, including nested structures.
- Integration notes describe actual imports and data access, not assumed e-commerce relationships.
- Error formats and known mismatches remain explicit until verified code changes resolve them.
