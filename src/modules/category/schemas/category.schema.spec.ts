import { CategorySchema } from './category.schema';

describe('CategorySchema', () => {
  it('indexes the active category tree in its listing order', () => {
    const treeIndex = CategorySchema.indexes().find(
      ([, options]) => options.name === 'category_tree_listing',
    );

    expect(treeIndex?.[0]).toEqual({
      isActive: 1,
      level: 1,
      sortOrder: 1,
      name: 1,
    });
  });

  it('indexes direct children in their complete listing order', () => {
    const childrenIndex = CategorySchema.indexes().find(
      ([, options]) => options.name === 'category_children_listing',
    );

    expect(childrenIndex?.[0]).toEqual({
      parent: 1,
      isActive: 1,
      sortOrder: 1,
      name: 1,
    });
  });
});
