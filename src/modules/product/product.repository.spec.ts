import { ProductRepository, PUBLIC_PRODUCT_FIELDS } from './product.repository';
import { ProductSort } from './enums/product-sort.enum';

describe('ProductRepository rating queries', () => {
  const repository = new ProductRepository({} as never);

  it('projects the scalar rating and review references', () => {
    expect(PUBLIC_PRODUCT_FIELDS.split(' ')).toEqual(
      expect.arrayContaining(['rating', 'review_id']),
    );
    expect(PUBLIC_PRODUCT_FIELDS).not.toContain('ratings.');
  });

  it('filters and sorts by scalar rating', () => {
    expect(
      repository['buildFilter']({
        page: 1,
        limit: 20,
        sort: ProductSort.RATING,
        rating: 4,
      }),
    ).toMatchObject({ rating: { $gte: 4 } });
    expect(repository['getSort'](ProductSort.RATING, false)).toEqual({
      rating: -1,
    });
  });
});
