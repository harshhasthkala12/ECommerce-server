import { BlogSchema } from './blog.schema';

describe('BlogSchema', () => {
  it('binds the Dashboard-owned blogs collection with its canonical fields', () => {
    expect(Object.keys(BlogSchema.paths).sort()).toEqual(
      [
        '_id',
        'author',
        'blogId',
        'comments',
        'content',
        'coverImage',
        'createdAt',
        'excerpt',
        'likes',
        'publishedAt',
        'seo',
        'slug',
        'status',
        'tags',
        'title',
        'updatedAt',
      ].sort(),
    );
    expect(BlogSchema.get('collection')).toBe('blogs');
    expect(BlogSchema.get('versionKey')).toBe(false);
  });

  it('keeps comments embedded without comment IDs', () => {
    const commentSchema = BlogSchema.path('comments').schema;
    expect(Object.keys(commentSchema?.paths ?? {})).toEqual([
      'name',
      'number',
      'comment',
    ]);
  });

  it('keeps likes numeric and non-negative', () => {
    expect(BlogSchema.path('likes').instance).toBe('Number');
    expect(BlogSchema.path('likes').options).toMatchObject({
      default: 0,
      min: 0,
    });
  });
});
