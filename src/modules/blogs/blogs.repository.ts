import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { BlogQueryDto } from './dto/blog-query.dto';
import { CreateBlogCommentDto } from './dto/create-blog-comment.dto';
import { BLOG_STATUS, Blog, BlogDocument } from './schemas/blog.schema';

export type PublicBlogListItem = Pick<
  Blog,
  | 'blogId'
  | 'title'
  | 'slug'
  | 'excerpt'
  | 'coverImage'
  | 'author'
  | 'tags'
  | 'likes'
  | 'publishedAt'
>;

export type PublicBlog = PublicBlogListItem &
  Pick<Blog, 'content' | 'comments' | 'seo'>;

export const PUBLIC_BLOG_LIST_FIELDS = [
  'blogId',
  'title',
  'slug',
  'excerpt',
  'coverImage',
  'author',
  'tags',
  'likes',
  'publishedAt',
  '-_id',
].join(' ');

export const PUBLIC_BLOG_DETAIL_FIELDS = [
  'blogId',
  'title',
  'slug',
  'excerpt',
  'content',
  'coverImage',
  'author',
  'tags',
  'likes',
  'comments',
  'publishedAt',
  'seo',
  '-_id',
].join(' ');

@Injectable()
export class BlogsRepository {
  constructor(
    @InjectModel(Blog.name)
    private readonly model: Model<BlogDocument>,
  ) {}

  async findPublished(query: BlogQueryDto): Promise<{
    items: PublicBlogListItem[];
    total: number;
  }> {
    const filter = { status: BLOG_STATUS.PUBLISHED };
    const [items, total] = await Promise.all([
      this.model
        .find(filter)
        .select(PUBLIC_BLOG_LIST_FIELDS)
        .sort({ publishedAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean<PublicBlogListItem[]>()
        .exec(),
      this.model.countDocuments(filter).exec(),
    ]);

    return { items, total };
  }

  findPublishedBySlug(slug: string): Promise<PublicBlog | null> {
    return this.model
      .findOne({ slug, status: BLOG_STATUS.PUBLISHED })
      .select(PUBLIC_BLOG_DETAIL_FIELDS)
      .lean<PublicBlog>()
      .exec();
  }

  incrementLikes(slug: string): Promise<Pick<Blog, 'likes'> | null> {
    return this.model
      .findOneAndUpdate(
        { slug, status: BLOG_STATUS.PUBLISHED },
        { $inc: { likes: 1 } },
        { new: true, runValidators: true },
      )
      .select('likes -_id')
      .lean<Pick<Blog, 'likes'>>()
      .exec();
  }

  addComment(
    slug: string,
    comment: CreateBlogCommentDto,
  ): Promise<Pick<Blog, 'comments'> | null> {
    return this.model
      .findOneAndUpdate(
        { slug, status: BLOG_STATUS.PUBLISHED },
        { $push: { comments: comment } },
        { new: true, runValidators: true },
      )
      .select('comments -_id')
      .lean<Pick<Blog, 'comments'>>()
      .exec();
  }
}
