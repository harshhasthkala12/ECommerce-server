import { HttpStatus, Injectable } from '@nestjs/common';
import { ApplicationException } from '../../common/exceptions/application.exception';
import { PaginatedResult } from '../../shared/helpers/pagination.helper';
import { ProductQueryDto } from '../product/dto/product-query.dto';
import { PublicProduct } from '../product/product.repository';
import { ProductService } from '../product/product.service';
import { CategoryRepository, PublicCategory } from './category.repository';

export type CategoryTreeNode = PublicCategory & {
  children: CategoryTreeNode[];
};

@Injectable()
export class CategoryService {
  constructor(
    private readonly repository: CategoryRepository,
    private readonly productService: ProductService,
  ) {}

  findAll(): Promise<PublicCategory[]> {
    return this.repository.findPublicCategories();
  }

  async findTree(): Promise<CategoryTreeNode[]> {
    const categories = await this.repository.findPublicCategories();
    const nodes = new Map<string, CategoryTreeNode>();

    for (const category of categories) {
      nodes.set(category._id.toString(), { ...category, children: [] });
    }

    const roots: CategoryTreeNode[] = [];
    for (const category of categories) {
      const node = nodes.get(category._id.toString())!;
      const parentId = category.parent?.toString();
      const parent = parentId ? nodes.get(parentId) : undefined;
      if (parent) parent.children.push(node);
      else if (!parentId) roots.push(node);
    }

    return roots;
  }

  async findBySlug(slug: string): Promise<PublicCategory> {
    const category = await this.getBySlug(slug);
    return category;
  }

  async findChildren(slug: string): Promise<PublicCategory[]> {
    const category = await this.getBySlug(slug);
    return this.repository.findPublicChildren(category._id);
  }

  async findProducts(
    slug: string,
    query: ProductQueryDto,
  ): Promise<PaginatedResult<PublicProduct>> {
    const category = await this.getBySlug(slug);
    const categoryIds = await this.repository.findPublicSubtreeIds(
      category._id,
    );
    return this.productService.findAll({
      ...query,
      category: categoryIds.map((id) => id.toString()),
    });
  }

  private async getBySlug(slug: string): Promise<PublicCategory> {
    const category = await this.repository.findPublicBySlug(slug.toLowerCase());
    if (!category) {
      throw new ApplicationException(
        'Category not found',
        'CATEGORY_NOT_FOUND',
        HttpStatus.NOT_FOUND,
      );
    }
    return category;
  }
}
