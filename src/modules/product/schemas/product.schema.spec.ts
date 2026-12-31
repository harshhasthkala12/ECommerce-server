import { ProductSchema } from './product.schema';

describe('ProductSchema', () => {
  it('matches the simplified product catalog shape', () => {
    const paths = Object.keys(ProductSchema.paths);

    expect(paths).toEqual(
      expect.arrayContaining([
        'productId',
        'name',
        'slug',
        'shortDescription',
        'longDescription',
        'category',
        'images',
        'variants',
        'attributes',
        'customization',
        'pricing',
        'stockReference',
        'seo',
        'status',
        'tags',
        'review_id',
        'rating',
        'isAvailable',
        'isFeatured',
        'createdAt',
        'updatedAt',
      ]),
    );
    expect(paths).not.toEqual(
      expect.arrayContaining(['discount', 'featuredRank', 'salesCount']),
    );
    expect(ProductSchema.path('pricing').instance).toBe('Number');
    expect(ProductSchema.path('rating').options.default).toBe(0);
    expect(ProductSchema.path('review_id').instance).toBe('Array');
    expect(ProductSchema.path('ratings')).toBeUndefined();
    expect(ProductSchema.path('reviewCount')).toBeUndefined();
    expect(ProductSchema.indexes()).toContainEqual([
      { status: 1, rating: -1 },
      expect.objectContaining({ name: 'product_status_rating_listing_v2' }),
    ]);
  });

  it('models images using position as their only ordering metadata', () => {
    const imageSchema = ProductSchema.path('images').schema;

    expect(imageSchema).toBeDefined();
    expect(Object.keys(imageSchema?.paths ?? {})).toEqual([
      'url',
      'altText',
      'position',
    ]);
    expect(imageSchema?.path('position').instance).toBe('Number');
  });

  it('keeps the canonical variant shape', () => {
    const variantSchema = ProductSchema.path('variants').schema;
    expect(
      Object.keys(variantSchema?.paths ?? {}).filter(
        (path) => !path.endsWith('.$*'),
      ),
    ).toEqual([
      'sku',
      'name',
      'attributes',
      'price',
      'imageUrl',
      'stockReference',
      'isActive',
      'isAvailable',
      '_id',
    ]);
  });
  it('provides persistent variant IDs and mandatory variant-only pricing', () => {
    const variant = ProductSchema.path('variants').schema;
    expect(variant?.path('_id').instance).toBe('ObjectId');
    expect(variant?.path('price').options.required).toBe(true);
    expect(variant?.path('isAvailable').options.default).toBe(true);
    expect(ProductSchema.indexes()).toContainEqual([
      { 'variants._id': 1 },
      expect.objectContaining({
        name: 'product_variant_id_unique',
        unique: true,
        sparse: true,
      }),
    ]);
  });

  it('models customization input availability', () => {
    const customizationSchema = ProductSchema.path('customization').schema;

    expect(customizationSchema).toBeDefined();
    expect(customizationSchema?.path('text').instance).toBe('Boolean');
    expect(customizationSchema?.path('images').instance).toBe('Boolean');
    expect(customizationSchema?.path('spotifyLink').instance).toBe('Boolean');
  });

  it('only accepts integer pricing', () => {
    const pricingPath = ProductSchema.path('pricing');
    const validators = pricingPath.validators.flatMap(({ validator }) =>
      typeof validator === 'function' ? [validator] : [],
    );

    expect(validators.some((validator) => validator(149900))).toBe(true);
    expect(validators.some((validator) => !validator(1499.5))).toBe(true);
  });

  it('indexes category-scoped product sort orders', () => {
    const indexes = new Map(
      ProductSchema.indexes().map(([fields, options]) => [
        options.name,
        fields,
      ]),
    );

    expect(indexes.get('product_catalog_listing')).toEqual({
      category: 1,
      status: 1,
      createdAt: -1,
    });
    expect(indexes.get('product_category_price_listing')).toEqual({
      category: 1,
      status: 1,
      pricing: 1,
    });
    expect(indexes.get('product_category_rating_listing_v2')).toEqual({
      category: 1,
      status: 1,
      rating: -1,
    });
    expect(indexes.get('product_featured_status')).toEqual({
      isFeatured: 1,
      status: 1,
    });
    expect(indexes.get('product_status_availability')).toEqual({
      status: 1,
      isAvailable: 1,
    });
  });
});
