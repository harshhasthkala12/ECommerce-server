import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { ReviewsService } from './reviews.service';
import { ReviewRepository } from './review.repository';
import { CreateReviewDto } from './dto/review.dto';
import { ReviewSchema } from './schemas/review.schema';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

const productId = new Types.ObjectId();
const customerId = new Types.ObjectId();
const user = {
  customerId: customerId.toString(),
  firebaseUid: 'firebase-1',
  name: 'Alice',
  phone: '123',
};

function queryResult<T>(value: T) {
  const query = {
    exec: jest.fn().mockResolvedValue(value),
    session: jest.fn(),
    select: jest.fn(),
    sort: jest.fn(),
    skip: jest.fn(),
    limit: jest.fn(),
    lean: jest.fn(),
  };
  for (const key of [
    'session',
    'select',
    'sort',
    'skip',
    'limit',
    'lean',
  ] as const)
    query[key].mockReturnValue(query);
  return query;
}

describe('ReviewsService', () => {
  const session = {};
  const connection = {
    transaction: jest.fn(
      async (callback: (session: object) => Promise<unknown>) =>
        callback(session),
    ),
  };
  const products = {
    exists: jest.fn(),
    findById: jest.fn(),
    updateOne: jest.fn(),
  };
  const customers = { findById: jest.fn(), updateOne: jest.fn() };
  const model = {
    create: jest.fn(),
    find: jest.fn(),
    countDocuments: jest.fn(),
    findById: jest.fn(),
    deleteOne: jest.fn(),
  };
  const repository = { model, approvedRating: jest.fn() };
  const storage = { uploadFile: jest.fn(), deleteFile: jest.fn() };
  const service = new ReviewsService(
    connection as never,
    products as never,
    customers as never,
    repository as never,
    storage as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    products.updateOne.mockReturnValue(queryResult({ matchedCount: 1 }));
    customers.updateOne.mockReturnValue(queryResult({ matchedCount: 1 }));
    repository.approvedRating.mockResolvedValue(0);
  });

  it('validates rating, comment and product ID', () => {
    const dto = plainToInstance(CreateReviewDto, {
      product_id: 'bad',
      rating: 6,
      comment: '  ',
    });
    expect(validateSync(dto).length).toBe(3);
  });

  it('lists approved reviews only and projects no customer ID', async () => {
    products.exists.mockResolvedValue({ _id: productId });
    const find = queryResult([{ customer_name: 'Alice', rating: 5 }]);
    model.find.mockReturnValue(find);
    model.countDocuments.mockReturnValue(queryResult(1));
    const result = await service.productReviews(productId.toString(), {
      page: 1,
      limit: 20,
    });
    expect(model.find).toHaveBeenCalledWith({
      product_id: productId,
      status: 'approved',
    });
    expect(find.select).toHaveBeenCalledWith(
      'product_id customer_name rating comment images createdAt',
    );
    expect(result.pagination.total).toBe(1);
  });

  it('creates a pending review linked to both customer and product', async () => {
    products.findById.mockReturnValue(queryResult({ _id: productId }));
    customers.findById.mockReturnValue(
      queryResult({
        _id: customerId,
        name: 'Alice',
        firebaseUid: 'firebase-1',
      }),
    );
    const review = {
      _id: new Types.ObjectId(),
      product_id: productId,
      customer_id: customerId,
      customer_name: 'Alice',
      rating: 5,
      comment: 'Good',
      images: [],
      status: 'pending',
    };
    model.create.mockResolvedValue([review]);
    const result = await service.create(
      { product_id: productId.toString(), rating: 5, comment: 'Good' },
      user,
    );
    expect(result.status).toBe('pending');
    expect(model.create).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          customer_id: customerId,
          customer_name: 'Alice',
          status: 'pending',
        }),
      ],
      { session },
    );
    expect(products.updateOne).toHaveBeenCalledWith(
      { _id: productId },
      { $addToSet: { review_id: review._id } },
      { session },
    );
    expect(customers.updateOne).toHaveBeenCalledWith(
      { _id: customerId },
      { $addToSet: { reviews: review._id } },
      { session },
    );
    expect(repository.approvedRating).toHaveBeenCalledWith(productId, session);
    expect(products.updateOne).toHaveBeenCalledWith(
      { _id: productId },
      { $set: { rating: 0 } },
      { session },
    );
  });

  it('rejects edits by another customer', async () => {
    const review = {
      _id: new Types.ObjectId(),
      customer_id: new Types.ObjectId(),
      status: 'pending',
    };
    model.findById.mockReturnValue(queryResult(review));
    await expect(
      service.update(review._id.toString(), { comment: 'Changed' }, user),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each(['approved', 'rejected'] as const)(
    'recalculates rating when moderation sets %s',
    async (status) => {
      const review = {
        _id: new Types.ObjectId(),
        product_id: productId,
        customer_id: customerId,
        status: 'pending',
        rating: 5,
        comment: 'Good',
        images: [],
        save: jest.fn().mockResolvedValue(undefined),
      };
      model.findById.mockReturnValue(queryResult(review));
      repository.approvedRating.mockResolvedValue(
        status === 'approved' ? 5 : 0,
      );
      const result = await service.moderate(review._id.toString(), status);
      expect(result.status).toBe(status);
      expect(review.save).toHaveBeenCalledWith({ session });
      expect(products.updateOne).toHaveBeenCalledWith(
        { _id: productId },
        { $set: { rating: status === 'approved' ? 5 : 0 } },
        { session },
      );
    },
  );

  it('returns an edited approved review to pending and recalculates rating', async () => {
    const review = {
      _id: new Types.ObjectId(),
      product_id: productId,
      customer_id: customerId,
      status: 'approved',
      rating: 5,
      comment: 'Good',
      images: [],
      save: jest.fn().mockResolvedValue(undefined),
    };
    model.findById.mockReturnValue(queryResult(review));
    customers.findById.mockReturnValue(
      queryResult({ _id: customerId, firebaseUid: user.firebaseUid }),
    );
    repository.approvedRating.mockResolvedValue(0);
    const result = await service.update(
      review._id.toString(),
      { rating: 3 },
      user,
    );
    expect(result.status).toBe('pending');
    expect(review.rating).toBe(3);
    expect(repository.approvedRating).toHaveBeenCalledWith(productId, session);
  });

  it('deletes an owned review and pulls both references', async () => {
    const review = {
      _id: new Types.ObjectId(),
      product_id: productId,
      customer_id: customerId,
      status: 'approved',
      rating: 5,
      comment: 'Good',
      images: [],
      image_paths: [],
    };
    model.findById.mockReturnValue(queryResult(review));
    model.deleteOne.mockReturnValue(queryResult({ deletedCount: 1 }));
    customers.findById.mockReturnValue(
      queryResult({ _id: customerId, firebaseUid: user.firebaseUid }),
    );
    repository.approvedRating.mockResolvedValue(0);
    await service.remove(review._id.toString(), user);
    expect(products.updateOne).toHaveBeenCalledWith(
      { _id: productId },
      { $pull: { review_id: review._id } },
      { session },
    );
    expect(customers.updateOne).toHaveBeenCalledWith(
      { _id: customerId },
      { $pull: { reviews: review._id } },
      { session },
    );
    expect(repository.approvedRating).toHaveBeenCalledWith(productId, session);
  });

  it('rejects invalid image bytes and formats', () => {
    expect(() =>
      service['imageExtension']({
        buffer: Buffer.from('bad'),
        mimetype: 'image/jpeg',
        originalname: 'x.jpg',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      service['imageExtension']({
        buffer: Buffer.alloc(10 * 1024 * 1024 + 1),
        mimetype: 'image/png',
        originalname: 'x.png',
      }),
    ).toThrow(BadRequestException);
    expect(
      service['imageExtension']({
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        mimetype: 'image/jpeg',
        originalname: 'x.jpg',
      }),
    ).toBe('jpg');
  });
});

describe('ReviewRepository', () => {
  it('enforces one registered review per product while allowing guest reviews', () => {
    const index = ReviewSchema.indexes().find(
      ([, options]) => options.name === 'review_product_customer_unique',
    );
    expect(index).toBeDefined();
    expect(index?.[0]).toEqual({ product_id: 1, customer_id: 1 });
    expect(index?.[1]).toMatchObject({
      unique: true,
      partialFilterExpression: { customer_id: { $exists: true } },
    });
    expect(ReviewSchema.path('customer_id').options.required).toBeUndefined();
  });
  it('uses the shared reviews collection and returns zero when none are approved', async () => {
    expect(ReviewSchema.get('collection')).toBe('reviews');
    const aggregate = {
      session: jest.fn(),
      exec: jest.fn().mockResolvedValue([]),
    };
    aggregate.session.mockReturnValue(aggregate);
    const repository = new ReviewRepository({
      aggregate: jest.fn().mockReturnValue(aggregate),
    } as never);
    expect(await repository.approvedRating(productId, {} as never)).toBe(0);
  });
  it('calculates the rounded average from approved reviews', async () => {
    const aggregate = {
      session: jest.fn(),
      exec: jest.fn().mockResolvedValue([{ average: 13 / 3 }]),
    };
    aggregate.session.mockReturnValue(aggregate);
    const model = { aggregate: jest.fn().mockReturnValue(aggregate) };
    const repository = new ReviewRepository(model as never);
    const result = await repository.approvedRating(productId, {} as never);
    expect(result).toBe(4.3);
    expect(model.aggregate).toHaveBeenCalledWith([
      { $match: { product_id: productId, status: 'approved' } },
      { $group: { _id: null, average: { $avg: '$rating' } } },
    ]);
  });
});
