import { HttpStatus } from '@nestjs/common';
import { BlogsService } from './blogs.service';

describe('BlogsService', () => {
  const publishedBlog = {
    blogId: 'BLG-000001',
    title: 'Wedding Gift Ideas',
    slug: 'wedding-gift-ideas',
    excerpt: 'Thoughtful wedding gifts',
    content: 'Complete article',
    coverImage: { url: 'https://example.com/cover.jpg', altText: 'Gifts' },
    author: 'Harsh Hasthkala',
    tags: ['wedding', 'gifts'],
    likes: 4,
    comments: [],
    publishedAt: new Date('2026-09-20T00:00:00.000Z'),
    seo: {
      metaTitle: 'Wedding Gift Ideas',
      metaDescription: 'Thoughtful wedding gift ideas',
      keywords: ['wedding gifts'],
    },
  };
  const repository = {
    findPublished: jest.fn(),
    findPublishedBySlug: jest.fn(),
    incrementLikes: jest.fn(),
    addComment: jest.fn(),
  };
  const service = new BlogsService(repository as never);

  beforeEach(() => jest.clearAllMocks());

  it('returns the established catalog pagination shape', async () => {
    repository.findPublished.mockResolvedValueOnce({
      items: [publishedBlog],
      total: 21,
    });

    await expect(service.findAll({ page: 2, limit: 20 })).resolves.toEqual({
      blogs: [publishedBlog],
      pagination: { page: 2, limit: 20, total: 21, totalPages: 2 },
    });
  });

  it('returns full public data for the requested published slug', async () => {
    repository.findPublishedBySlug.mockResolvedValueOnce(publishedBlog);

    await expect(service.findBySlug(publishedBlog.slug)).resolves.toEqual(
      publishedBlog,
    );
    expect(repository.findPublishedBySlug).toHaveBeenCalledWith(
      publishedBlog.slug,
    );
  });

  it.each(['draft-blog', 'unknown-blog'])(
    'returns the standard 404 for unavailable slug %s',
    async (slug) => {
      repository.findPublishedBySlug.mockResolvedValueOnce(null);

      await expect(service.findBySlug(slug)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: {
          message: 'Blog not found',
          errorCode: 'BLOG_NOT_FOUND',
        },
      });
    },
  );

  it('returns the updated like count', async () => {
    repository.incrementLikes.mockResolvedValueOnce({ likes: 5 });
    await expect(service.incrementLikes(publishedBlog.slug)).resolves.toEqual({
      likes: 5,
    });
  });

  it.each(['draft-blog', 'unknown-blog'])(
    'does not like unavailable slug %s',
    async (slug) => {
      repository.incrementLikes.mockResolvedValueOnce(null);
      await expect(service.incrementLikes(slug)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
      });
    },
  );

  it('returns the updated comment count', async () => {
    const comment = {
      name: 'Rahul',
      number: '9876543210',
      comment: 'Loved this article!',
    };
    repository.addComment.mockResolvedValueOnce({ comments: [comment] });

    await expect(
      service.addComment(publishedBlog.slug, comment),
    ).resolves.toEqual({ commentCount: 1 });
  });

  it.each(['draft-blog', 'unknown-blog'])(
    'does not comment on unavailable slug %s',
    async (slug) => {
      repository.addComment.mockResolvedValueOnce(null);
      await expect(
        service.addComment(slug, {
          name: 'Rahul',
          number: '9876543210',
          comment: 'Loved this article!',
        }),
      ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
    },
  );
});
