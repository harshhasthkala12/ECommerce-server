import { ProductSchema } from './product.schema';

describe('ProductSchema', () => {
  it('matches the simplified product catalog shape', () => {
    const paths = Object.keys(ProductSchema.paths);

    expect(paths).toEqual(
      expect.arrayContaining([
        'name',
        'slug',
        'shortDescription',
        'longDescription',
        'category',
        'images',
        'variants',
        'attributes',
        'specifications',
        'pricing',
        'stockReference',
        'seo',
        'status',
        'tags',
        'ratings',
        'reviewCount',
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
  });

  it('does not retain removed image fields', () => {
    const imageSchema = ProductSchema.path('images').schema;

    expect(imageSchema).toBeDefined();
    expect(imageSchema?.path('isPrimary')).toBeUndefined();
    expect(imageSchema?.path('position').instance).toBe('Number');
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
    expect(indexes.get('product_category_rating_listing')).toEqual({
      category: 1,
      status: 1,
      'ratings.average': -1,
      reviewCount: -1,
    });
  });
});
