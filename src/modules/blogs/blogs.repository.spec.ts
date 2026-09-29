import { BLOG_STATUS } from './schemas/blog.schema';
import {
  BlogsRepository,
  PUBLIC_BLOG_DETAIL_FIELDS,
  PUBLIC_BLOG_LIST_FIELDS,
} from './blogs.repository';

function queryResult<T>(result: T) {
  const query = {
    select: jest.fn(),
    sort: jest.fn(),
    skip: jest.fn(),
    limit: jest.fn(),
    lean: jest.fn(),
    exec: jest.fn().mockResolvedValue(result),
  };
  query.select.mockReturnValue(query);
  query.sort.mockReturnValue(query);
  query.skip.mockReturnValue(query);
  query.limit.mockReturnValue(query);
  query.lean.mockReturnValue(query);
  return query;
}

describe('BlogsRepository', () => {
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
  const model = {
    find: jest.fn(),
    countDocuments: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
  };
  const repository = new BlogsRepository(model as never);

  beforeEach(() => jest.clearAllMocks());

  describe('findPublished', () => {
    it('filters out drafts, projects card fields, and paginates', async () => {
      const findQuery = queryResult([publishedBlog]);
      model.find.mockReturnValueOnce(findQuery);
      model.countDocuments.mockReturnValueOnce(queryResult(25));

      await expect(
        repository.findPublished({ page: 2, limit: 10 }),
      ).resolves.toEqual({ items: [publishedBlog], total: 25 });

      expect(model.find).toHaveBeenCalledWith({
        status: BLOG_STATUS.PUBLISHED,
      });
      expect(model.countDocuments).toHaveBeenCalledWith({
        status: BLOG_STATUS.PUBLISHED,
      });
      expect(findQuery.select).toHaveBeenCalledWith(PUBLIC_BLOG_LIST_FIELDS);
      expect(PUBLIC_BLOG_LIST_FIELDS.split(' ')).not.toEqual(
        expect.arrayContaining(['content', 'comments']),
      );
      expect(findQuery.sort).toHaveBeenCalledWith({ publishedAt: -1 });
      expect(findQuery.skip).toHaveBeenCalledWith(10);
      expect(findQuery.limit).toHaveBeenCalledWith(10);
    });
  });

  describe('findPublishedBySlug', () => {
    it('queries the correct published slug with the complete public projection', async () => {
      const findQuery = queryResult(publishedBlog);
      model.findOne.mockReturnValueOnce(findQuery);

      await expect(
        repository.findPublishedBySlug(publishedBlog.slug),
      ).resolves.toBe(publishedBlog);

      expect(model.findOne).toHaveBeenCalledWith({
        slug: publishedBlog.slug,
        status: BLOG_STATUS.PUBLISHED,
      });
      expect(findQuery.select).toHaveBeenCalledWith(PUBLIC_BLOG_DETAIL_FIELDS);
      expect(PUBLIC_BLOG_DETAIL_FIELDS.split(' ')).toEqual(
        expect.arrayContaining(['content', 'comments', 'seo']),
      );
      expect(PUBLIC_BLOG_DETAIL_FIELDS.split(' ')).not.toContain('status');
    });
  });

  describe('incrementLikes', () => {
    it('atomically increments likes by exactly one for a published blog', async () => {
      const updateQuery = queryResult({ likes: 5 });
      model.findOneAndUpdate.mockReturnValueOnce(updateQuery);

      await expect(
        repository.incrementLikes(publishedBlog.slug),
      ).resolves.toEqual({ likes: 5 });

      expect(model.findOneAndUpdate).toHaveBeenCalledWith(
        { slug: publishedBlog.slug, status: BLOG_STATUS.PUBLISHED },
        { $inc: { likes: 1 } },
        { new: true, runValidators: true },
      );
      expect(updateQuery.select).toHaveBeenCalledWith('likes -_id');
    });
  });

  describe('addComment', () => {
    it('atomically pushes an embedded comment to a published blog', async () => {
      const comment = {
        name: 'Rahul',
        number: '9876543210',
        comment: 'Loved this article!',
      };
      const updateQuery = queryResult({ comments: [comment] });
      model.findOneAndUpdate.mockReturnValueOnce(updateQuery);

      await expect(
        repository.addComment(publishedBlog.slug, comment),
      ).resolves.toEqual({ comments: [comment] });

      expect(model.findOneAndUpdate).toHaveBeenCalledWith(
        { slug: publishedBlog.slug, status: BLOG_STATUS.PUBLISHED },
        { $push: { comments: comment } },
        { new: true, runValidators: true },
      );
      expect(updateQuery.select).toHaveBeenCalledWith('comments -_id');
    });
  });
});
