import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateBlogCommentDto } from './create-blog-comment.dto';

describe('CreateBlogCommentDto', () => {
  const validComment = {
    name: ' Rahul ',
    number: ' 9876543210 ',
    comment: ' Loved this article! ',
  };

  it('trims and accepts a valid comment', async () => {
    const dto = plainToInstance(CreateBlogCommentDto, validComment);
    await expect(validate(dto)).resolves.toHaveLength(0);
    expect(dto).toEqual({
      name: 'Rahul',
      number: '9876543210',
      comment: 'Loved this article!',
    });
  });

  it.each([
    [{ ...validComment, name: '   ' }, 'empty name'],
    [{ ...validComment, name: 'x'.repeat(101) }, 'long name'],
    [{ ...validComment, number: 'not-a-number' }, 'invalid number'],
    [{ ...validComment, number: '123' }, 'short number'],
    [{ ...validComment, comment: '   ' }, 'empty comment'],
    [{ ...validComment, comment: 'x'.repeat(1001) }, 'long comment'],
  ])('rejects %s (%s)', async (input) => {
    const dto = plainToInstance(CreateBlogCommentDto, input);
    await expect(validate(dto)).resolves.not.toHaveLength(0);
  });

  it('rejects arbitrary properties under the global pipe settings', async () => {
    const dto = plainToInstance(CreateBlogCommentDto, {
      ...validComment,
      isAdmin: true,
    });
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors.some(({ property }) => property === 'isAdmin')).toBe(true);
  });
});
