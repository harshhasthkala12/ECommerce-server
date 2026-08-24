import { HttpStatus, Injectable } from '@nestjs/common';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import {
  ProductRepository,
  PublicProduct,
} from '../../product/product.repository';
import { WishlistRepository } from '../repositories/wishlist.repository';

@Injectable()
export class WishlistService {
  constructor(
    private readonly wishlists: WishlistRepository,
    private readonly products: ProductRepository,
  ) {}

  async get(customerId: string): Promise<{ products: PublicProduct[] }> {
    const wishlist = await this.wishlists.findOrCreate(customerId);
    const products = await this.products.findPublicByIds(wishlist.products);
    const positions = new Map(
      wishlist.products.map((id, index) => [id.toString(), index]),
    );
    products.sort(
      (left, right) =>
        positions.get(left._id.toString())! -
        positions.get(right._id.toString())!,
    );
    return { products };
  }

  async add(
    customerId: string,
    productId: string,
  ): Promise<{ products: PublicProduct[] }> {
    const product = await this.products.findPublicById(productId);
    if (!product) {
      throw new ApplicationException(
        'Product not found',
        'PRODUCT_NOT_FOUND',
        HttpStatus.NOT_FOUND,
      );
    }
    const wishlist = await this.wishlists.findOrCreate(customerId);
    if (wishlist.products.some((id) => id.toString() === productId)) {
      throw new ApplicationException(
        'Product is already in the wishlist',
        'WISHLIST_PRODUCT_EXISTS',
        HttpStatus.CONFLICT,
      );
    }
    await this.wishlists.addProduct(customerId, productId);
    return this.get(customerId);
  }

  async remove(
    customerId: string,
    productId: string,
  ): Promise<{ products: PublicProduct[] }> {
    await this.wishlists.removeProduct(customerId, productId);
    return this.get(customerId);
  }
}
