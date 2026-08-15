import { HttpStatus, Injectable } from '@nestjs/common';
import { ApplicationException } from '../../common/exceptions/application.exception';
import {
  paginate,
  PaginatedResult,
} from '../../shared/helpers/pagination.helper';
import { ProductLimitQueryDto } from './dto/product-query.dto';
import { ProductFindOptions } from './interfaces/product-query.interface';
import { PublicProduct, ProductRepository } from './product.repository';

@Injectable()
export class ProductService {
  constructor(private readonly repository: ProductRepository) {}

  async findAll(
    query: ProductFindOptions,
  ): Promise<PaginatedResult<PublicProduct>> {
    const result = await this.repository.findPublicProducts(query);
    return paginate(result.items, result.total, query);
  }

  async findBySlug(slug: string): Promise<PublicProduct> {
    const product = await this.repository.findPublicBySlug(slug.toLowerCase());
    if (!product) this.throwNotFound();
    return product;
  }

  findFeatured(query: ProductLimitQueryDto): Promise<PublicProduct[]> {
    return this.repository.findFeatured(query.limit);
  }

  findNewArrivals(query: ProductLimitQueryDto): Promise<PublicProduct[]> {
    return this.repository.findNewArrivals(query.limit);
  }

  async findRelated(
    id: string,
    query: ProductLimitQueryDto,
  ): Promise<PublicProduct[]> {
    const products = await this.repository.findRelated(id, query.limit);
    if (!products) this.throwNotFound();
    return products;
  }

  private throwNotFound(): never {
    throw new ApplicationException(
      'Product not found',
      'PRODUCT_NOT_FOUND',
      HttpStatus.NOT_FOUND,
    );
  }
}
