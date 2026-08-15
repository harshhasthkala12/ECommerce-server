import { createSearchFilter } from '../helpers/search.helper';
import { createSortOptions } from '../helpers/sorting.helper';
import { generateSlug } from './slug.util';
import { maskEmail, maskPhone } from './masking.util';
import { generateOrderNumber } from './order-number.util';

interface SortableEntity {
  name: string;
  createdAt: Date;
}

describe('shared utilities', () => {
  it('generates normalized slugs', () => {
    expect(generateSlug('  Crème & Coffee  ')).toBe('creme-coffee');
  });

  it('masks contact information', () => {
    expect(maskEmail('customer@example.com')).toBe('cu******@example.com');
    expect(maskPhone('+91 98765 43210')).toBe('********3210');
  });

  it('generates an order number with the date and random suffix', () => {
    expect(generateOrderNumber(new Date('2026-08-04T00:00:00.000Z'))).toMatch(
      /^ORD-20260804-[A-F0-9]{12}$/,
    );
  });

  it('allows only explicitly supported sort fields', () => {
    expect(
      createSortOptions<SortableEntity>('-createdAt,password,name', [
        'createdAt',
        'name',
      ]),
    ).toEqual({ createdAt: -1, name: 1 });
  });

  it('escapes user input before creating search expressions', () => {
    const filter = createSearchFilter<SortableEntity>('coffee.*', ['name']);
    expect('$or' in filter && filter.$or[0]?.name?.source).toBe('coffee\\.\\*');
  });
});
