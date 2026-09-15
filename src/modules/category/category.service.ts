import { HttpStatus, Injectable } from '@nestjs/common';
import { ApplicationException } from '../../common/exceptions/application.exception';
import { ProductQueryDto } from '../product/dto/product-query.dto';
import { ProductService } from '../product/product.service';
import {
  CategoryRepository,
  PublicCategory,
  PublicCategoryWithChildren,
} from './category.repository';

export type CategoryTreeNode = Omit<PublicCategory, 'children'> & {
  children: CategoryTreeNode[];
};

@Injectable()
export class CategoryService {
  constructor(
    private readonly repository: CategoryRepository,
    private readonly productService: ProductService,
  ) {}

  findAll(level?: number): Promise<PublicCategory[]> {
    return this.repository.findPublicCategories(level);
  }

  async findTree(level?: number): Promise<CategoryTreeNode[]> {
    const categories = await this.repository.findPublicCategories();
    const nodes = new Map<string, CategoryTreeNode>();

    for (const category of categories) {
      nodes.set(category._id.toString(), {
        ...category,
        children: [],
      });
    }

    for (const category of categories) {
      const node = nodes.get(category._id.toString())!;
      node.children = category.children
        .map((childId) => nodes.get(childId.toString()))
        .filter((child): child is CategoryTreeNode => child !== undefined)
        .sort((left, right) => left.name.localeCompare(right.name));
    }

    return categories
      .filter((category) =>
        level === undefined ? !category.parent : category.level === level,
      )
      .map((category) => nodes.get(category._id.toString())!);
  }

  async findBySlug(slug: string): Promise<PublicCategory> {
    const category = await this.getBySlug(slug);
    return category;
  }

  async findChildren(slug: string): Promise<PublicCategory[]> {
    const category = await this.getBySlug(slug);
    if (category.children.length === 0) return [];
    return this.repository.findChildrenByIds(category.children);
  }

  async findDescendants(slug: string): Promise<PublicCategory[]> {
    const category = await this.getBySlug(slug);
    const categoryIds = await this.repository.findDescendantIds(category._id);
    const descendantIds = categoryIds.filter((id) => !id.equals(category._id));
    if (descendantIds.length === 0) return [];
    return this.repository.findChildrenByIds(descendantIds);
  }

  async findDetails(slug: string): Promise<PublicCategoryWithChildren> {
    const category = await this.repository.findBySlugWithChildren(
      slug.toLowerCase(),
    );
    if (!category) this.throwCategoryNotFound();
    return category;
  }

  async findProducts(
    slug: string,
    query: ProductQueryDto,
  ): ReturnType<ProductService['findAll']> {
    const category = await this.getBySlug(slug);
    const categoryIds = await this.repository.findDescendantIds(category._id);
    return this.productService.findAll({
      ...query,
      category: categoryIds.map((id) => id.toString()),
    });
  }

  private async getBySlug(slug: string): Promise<PublicCategory> {
    const category = await this.repository.findPublicBySlug(slug.toLowerCase());
    if (!category) this.throwCategoryNotFound();
    return category;
  }

  private throwCategoryNotFound(): never {
    throw new ApplicationException(
      'Category not found',
      'CATEGORY_NOT_FOUND',
      HttpStatus.NOT_FOUND,
    );
  }
}
