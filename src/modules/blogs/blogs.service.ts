import { HttpStatus, Injectable } from '@nestjs/common';
import { ApplicationException } from '../../common/exceptions/application.exception';
import {
  BlogsRepository,
  PublicBlog,
  PublicBlogListItem,
} from './blogs.repository';
import { BlogQueryDto } from './dto/blog-query.dto';
import { CreateBlogCommentDto } from './dto/create-blog-comment.dto';

@Injectable()
export class BlogsService {
  constructor(private readonly repository: BlogsRepository) {}

  async findAll(query: BlogQueryDto): Promise<{
    blogs: PublicBlogListItem[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
  }> {
    const result = await this.repository.findPublished(query);
    return {
      blogs: result.items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total: result.total,
        totalPages: Math.ceil(result.total / query.limit),
      },
    };
  }

  async findBySlug(slug: string): Promise<PublicBlog> {
    const blog = await this.repository.findPublishedBySlug(slug.toLowerCase());
    if (!blog) this.throwNotFound();
    return blog;
  }

  async incrementLikes(slug: string): Promise<{ likes: number }> {
    const blog = await this.repository.incrementLikes(slug.toLowerCase());
    if (!blog) this.throwNotFound();
    return { likes: blog.likes };
  }

  async addComment(
    slug: string,
    comment: CreateBlogCommentDto,
  ): Promise<{ commentCount: number }> {
    const blog = await this.repository.addComment(slug.toLowerCase(), comment);
    if (!blog) this.throwNotFound();
    return { commentCount: blog.comments.length };
  }

  private throwNotFound(): never {
    throw new ApplicationException(
      'Blog not found',
      'BLOG_NOT_FOUND',
      HttpStatus.NOT_FOUND,
    );
  }
}
