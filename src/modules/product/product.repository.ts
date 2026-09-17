import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { BaseRepository } from '../../shared/repositories/base.repository';
import { PRODUCT_STATUS } from '../../common/constants/product-status.constant';
import { ProductSort } from './enums/product-sort.enum';
import {
  ProductFindOptions,
  ProductListResult,
} from './interfaces/product-query.interface';
import { Product, ProductDocument } from './schemas/product.schema';

export type PublicProduct = Omit<Product, 'stockReference' | 'status'> & {
  _id: Types.ObjectId;
};

export const PUBLIC_PRODUCT_FIELDS = [
  '_id',
  'productId',
  'name',
  'slug',
  'shortDescription',
  'longDescription',
  'category',
  'images',
  'variants._id',
  'variants.sku',
  'variants.name',
  'variants.attributes',
  'variants.price',
  'variants.imageUrl',
  'variants.isActive',
  'variants.isAvailable',
  'attributes',
  'customization',
  'pricing',
  'seo',
  'tags',
  'ratings',
  'reviewCount',
  'isAvailable',
  'isFeatured',
  'createdAt',
  'updatedAt',
].join(' ');

@Injectable()
export class ProductRepository extends BaseRepository<ProductDocument> {
  constructor(@InjectModel(Product.name) productModel: Model<ProductDocument>) {
    super(productModel);
  }

  async findPublicProducts(
    options: ProductFindOptions,
  ): Promise<ProductListResult<PublicProduct>> {
    const filter = this.buildFilter(options);
    const skip = (options.page - 1) * options.limit;
    const [items, total] = await Promise.all([
      this.model
        .find(filter)
        .select(PUBLIC_PRODUCT_FIELDS)
        .sort(this.getSort(options.sort, Boolean(options.search)))
        .skip(skip)
        .limit(options.limit)
        .lean<PublicProduct[]>()
        .exec(),
      this.model.countDocuments(filter).exec(),
    ]);
    return { items: items.map((item) => this.orderImages(item)), total };
  }

  async findPublicBySlug(slug: string): Promise<PublicProduct | null> {
    const product = await this.model
      .findOne({ slug, status: PRODUCT_STATUS.ACTIVE })
      .select(PUBLIC_PRODUCT_FIELDS)
      .lean<PublicProduct>()
      .exec();
    return product ? this.orderImages(product) : null;
  }

  async findPublicById(id: string): Promise<PublicProduct | null> {
    const product = await this.model
      .findOne({ _id: new Types.ObjectId(id), status: PRODUCT_STATUS.ACTIVE })
      .select(PUBLIC_PRODUCT_FIELDS)
      .lean<PublicProduct>()
      .exec();
    return product ? this.orderImages(product) : null;
  }

  async findPublicByIds(ids: Types.ObjectId[]): Promise<PublicProduct[]> {
    const products = await this.model
      .find({ _id: { $in: ids }, status: PRODUCT_STATUS.ACTIVE })
      .select(PUBLIC_PRODUCT_FIELDS)
      .lean<PublicProduct[]>()
      .exec();
    return products.map((product) => this.orderImages(product));
  }

  findFeatured(limit: number): Promise<PublicProduct[]> {
    return this.findCurated({ isFeatured: true }, { createdAt: -1 }, limit);
  }

  findNewArrivals(limit: number): Promise<PublicProduct[]> {
    return this.findCurated({}, { createdAt: -1 }, limit);
  }

  async findRelated(
    id: string,
    limit: number,
  ): Promise<PublicProduct[] | null> {
    const source = await this.model
      .findOne({ _id: new Types.ObjectId(id), status: PRODUCT_STATUS.ACTIVE })
      .select('category tags')
      .lean<Pick<Product, 'category' | 'tags'>>()
      .exec();
    if (!source) return null;

    const products = await this.model
      .find({
        _id: { $ne: new Types.ObjectId(id) },
        status: PRODUCT_STATUS.ACTIVE,
        $or: [{ category: source.category }, { tags: { $in: source.tags } }],
      })
      .select(PUBLIC_PRODUCT_FIELDS)
      .sort({ 'ratings.average': -1, reviewCount: -1 })
      .limit(limit)
      .lean<PublicProduct[]>()
      .exec();
    return products.map((product) => this.orderImages(product));
  }

  private async findCurated(
    filter: Record<string, unknown>,
    sort: Record<string, 1 | -1>,
    limit: number,
  ): Promise<PublicProduct[]> {
    const products = await this.model
      .find({ ...filter, status: PRODUCT_STATUS.ACTIVE })
      .select(PUBLIC_PRODUCT_FIELDS)
      .sort(sort)
      .limit(limit)
      .lean<PublicProduct[]>()
      .exec();
    return products.map((product) => this.orderImages(product));
  }

  private orderImages(product: PublicProduct): PublicProduct {
    return {
      ...product,
      images: [...product.images].sort((a, b) => a.position - b.position),
    };
  }

  private buildFilter(options: ProductFindOptions): Record<string, unknown> {
    const filter: Record<string, unknown> = { status: PRODUCT_STATUS.ACTIVE };
    if (options.search) filter.$text = { $search: options.search };
    if (options.category) {
      filter.category = Array.isArray(options.category)
        ? { $in: options.category.map((id) => new Types.ObjectId(id)) }
        : new Types.ObjectId(options.category);
    }
    if (options.rating !== undefined) {
      filter['ratings.average'] = { $gte: options.rating };
    }
    if (options.available !== undefined) filter.isAvailable = options.available;
    if (options.minPrice !== undefined || options.maxPrice !== undefined) {
      filter.pricing = {
        ...(options.minPrice !== undefined ? { $gte: options.minPrice } : {}),
        ...(options.maxPrice !== undefined ? { $lte: options.maxPrice } : {}),
      };
    }
    return filter;
  }

  private getSort(
    sort: ProductSort,
    hasSearch: boolean,
  ): Record<string, 1 | -1 | { $meta: 'textScore' }> {
    if (hasSearch && sort === ProductSort.NEWEST) {
      return { score: { $meta: 'textScore' } };
    }
    const sorts: Record<ProductSort, Record<string, 1 | -1>> = {
      [ProductSort.NEWEST]: { createdAt: -1 },
      [ProductSort.PRICE_ASC]: { pricing: 1 },
      [ProductSort.PRICE_DESC]: { pricing: -1 },
      [ProductSort.RATING]: { 'ratings.average': -1, reviewCount: -1 },
    };
    return sorts[sort];
  }
}
