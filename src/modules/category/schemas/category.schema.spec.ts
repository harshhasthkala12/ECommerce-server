import { CategorySchema } from './category.schema';

describe('CategorySchema', () => {
  it('indexes the active category tree in its listing order', () => {
    const treeIndex = CategorySchema.indexes().find(
      ([, options]) => options.name === 'category_tree_listing',
    );

    expect(treeIndex?.[0]).toEqual({
      isActive: 1,
      level: 1,
    });
  });

  it('indexes direct children in their complete listing order', () => {
    const childrenIndex = CategorySchema.indexes().find(
      ([, options]) => options.name === 'category_children_listing',
    );

    expect(childrenIndex?.[0]).toEqual({
      parent: 1,
      isActive: 1,
    });
  });

  it('defines the canonical category fields and disables the version key', () => {
    expect(Object.keys(CategorySchema.paths).sort()).toEqual(
      [
        '_id',
        'ancestors',
        'createdAt',
        'description',
        'image',
        'isActive',
        'level',
        'name',
        'parent',
        'productCount',
        'seo',
        'slug',
        'updatedAt',
      ].sort(),
    );
    expect(CategorySchema.get('versionKey')).toBe(false);
    expect(CategorySchema.get('collection')).toBe('categories');
    expect(CategorySchema.path('productCount').options).toMatchObject({
      default: 0,
      min: 0,
    });
  });

  it('defines each required category index once', () => {
    const indexes = new Map(
      CategorySchema.indexes().map(([fields, options]) => [
        options.name,
        fields,
      ]),
    );

    expect(indexes.get('category_slug_unique')).toEqual({ slug: 1 });
    expect(indexes.get('category_children_listing')).toEqual({
      parent: 1,
      isActive: 1,
    });
    expect(indexes.get('category_subtree')).toEqual({
      ancestors: 1,
      isActive: 1,
    });
    expect(indexes.get('category_product_count_listing')).toEqual({
      productCount: 1,
      isActive: 1,
    });
    expect(indexes.get('category_text_search')).toEqual({
      name: 'text',
      description: 'text',
      'seo.keywords': 'text',
    });
    expect(indexes.size).toBe(6);
  });
});
