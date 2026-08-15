import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { BaseRepository } from '../../shared/repositories/base.repository';
import { Category, CategoryDocument } from './schemas/category.schema';

export type PublicCategory = Omit<Category, 'isActive'> & {
  _id: Types.ObjectId;
};

const PUBLIC_CATEGORY_FIELDS = [
  '_id',
  'name',
  'slug',
  'description',
  'image',
  'seo',
  'parent',
  'ancestors',
  'level',
  'sortOrder',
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

  findPublicCategories(): Promise<PublicCategory[]> {
    return this.model
      .find({ isActive: true })
      .select(PUBLIC_CATEGORY_FIELDS)
      .sort({ level: 1, sortOrder: 1, name: 1 })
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

  findPublicChildren(parent: Types.ObjectId): Promise<PublicCategory[]> {
    return this.model
      .find({ parent, isActive: true })
      .select(PUBLIC_CATEGORY_FIELDS)
      .sort({ sortOrder: 1, name: 1 })
      .lean<PublicCategory[]>()
      .exec();
  }

  findPublicSubtreeIds(root: Types.ObjectId): Promise<Types.ObjectId[]> {
    return this.model
      .find({
        isActive: true,
        $or: [{ _id: root }, { ancestors: root }],
      })
      .distinct('_id')
      .exec();
  }
}
