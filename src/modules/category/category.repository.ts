import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { BaseRepository } from '../../shared/repositories/base.repository';
import { Category, CategoryDocument } from './schemas/category.schema';

export type PublicCategory = Omit<Category, 'isActive'> & {
  _id: Types.ObjectId;
};

export type PublicCategoryChild = Pick<
  PublicCategory,
  '_id' | 'name' | 'slug' | 'image' | 'level'
>;

export type PublicCategoryWithChildren = Omit<PublicCategory, 'children'> & {
  children: PublicCategoryChild[];
};

const PUBLIC_CATEGORY_FIELDS = [
  '_id',
  'name',
  'slug',
  'description',
  'image',
  'seo',
  'parent',
  'children',
  'level',
  'productCount',
  'createdAt',
  'updatedAt',
].join(' ');

@Injectable()
export class CategoryRepository extends BaseRepository<CategoryDocument> {
  constructor(
    @InjectModel(Category.name) categoryModel: Model<CategoryDocument>,
  ) {
    super(categoryModel);
  }

  findPublicCategories(level?: number): Promise<PublicCategory[]> {
    return this.model
      .find({
        isActive: true,
        ...(level === undefined ? {} : { level }),
      })
      .select(PUBLIC_CATEGORY_FIELDS)
      .sort({ level: 1, name: 1 })
      .lean<PublicCategory[]>()
      .exec();
  }

  findPublicBySlug(slug: string): Promise<PublicCategory | null> {
    return this.model
      .findOne({ slug, isActive: true })
      .select(PUBLIC_CATEGORY_FIELDS)
      .lean<PublicCategory>()
      .exec();
  }

  findChildrenByIds(ids: Types.ObjectId[]): Promise<PublicCategory[]> {
    return this.model
      .find({ _id: { $in: ids }, isActive: true })
      .select(PUBLIC_CATEGORY_FIELDS)
      .sort({ name: 1 })
      .lean<PublicCategory[]>()
      .exec();
  }

  findBySlugWithChildren(
    slug: string,
  ): Promise<PublicCategoryWithChildren | null> {
    return this.model
      .findOne({ slug, isActive: true })
      .select(PUBLIC_CATEGORY_FIELDS)
      .populate({
        path: 'children',
        select: 'name slug image level',
      })
      .lean<PublicCategoryWithChildren>()
      .exec();
  }

  async findDescendantIds(rootId: Types.ObjectId): Promise<Types.ObjectId[]> {
    const visited = new Set<string>();
    const descendants: Types.ObjectId[] = [];
    let pending = [rootId];

    while (pending.length > 0) {
      const batch = pending.filter((id) => {
        const key = id.toString();
        if (visited.has(key)) return false;
        visited.add(key);
        return true;
      });

      if (batch.length === 0) break;

      const categories = await this.model
        .find({ _id: { $in: batch }, isActive: true })
        .select('_id children')
        .lean<Array<{ _id: Types.ObjectId; children: Types.ObjectId[] }>>()
        .exec();

      pending = [];
      for (const category of categories) {
        descendants.push(category._id);
        pending.push(...category.children);
      }
    }

    return descendants;
  }
}
