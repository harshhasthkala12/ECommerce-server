import { HttpStatus } from '@nestjs/common';
import { Types } from 'mongoose';
import { WishlistService } from './wishlist.service';

const productId = new Types.ObjectId();
const product = { _id: productId, name: 'Tea', slug: 'tea' };

function setup(existing: Types.ObjectId[] = []) {
  let ids = [...existing];
  const wishlists = {
    findOrCreate: jest.fn(() => Promise.resolve({ products: [...ids] })),
    addProduct: jest.fn((_customerId: string, id: string) => {
      if (!ids.some((item) => item.toString() === id)) {
        ids.push(new Types.ObjectId(id));
      }
      return Promise.resolve();
    }),
    removeProduct: jest.fn((_customerId: string, id: string) => {
      ids = ids.filter((item) => item.toString() !== id);
      return Promise.resolve();
    }),
  };
  const products = {
    findPublicById: jest.fn().mockResolvedValue(product),
    findPublicByIds: jest.fn((requested: Types.ObjectId[]) =>
      Promise.resolve(
        requested
          .filter((id) => id.toString() === productId.toString())
          .map(() => product),
      ),
    ),
  };
  return {
    wishlists,
    products,
    service: new WishlistService(wishlists as never, products as never),
  };
}

describe('WishlistService', () => {
  it('gets, adds, and removes products using public Product projections', async () => {
    const context = setup();
    await expect(context.service.get('customer')).resolves.toEqual({
      products: [],
    });
    await expect(
      context.service.add('customer', productId.toString()),
    ).resolves.toEqual({ products: [product] });
    await expect(
      context.service.remove('customer', productId.toString()),
    ).resolves.toEqual({ products: [] });
    expect(context.products.findPublicByIds).toHaveBeenCalled();
  });

  it('prevents duplicate wishlist products with a conflict', async () => {
    const context = setup([productId]);
    await expect(
      context.service.add('customer', productId.toString()),
    ).rejects.toMatchObject({ status: HttpStatus.CONFLICT });
    expect(context.wishlists.addProduct).not.toHaveBeenCalled();
  });
});
