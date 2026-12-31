import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { FirebaseStorageService } from '../auth/services/firebase-storage.service';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import {
  Customer,
  CustomerDocument,
} from '../customers/schemas/customer.schema';
import { Product, ProductDocument } from '../product/schemas/product.schema';
import {
  CreateReviewDto,
  ReviewQueryDto,
  UpdateReviewDto,
} from './dto/review.dto';
import { ReviewRepository } from './review.repository';
import { ReviewDocument, ReviewStatus } from './schemas/review.schema';

export interface ReviewUpload {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
}
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

@Injectable()
export class ReviewsService {
  private readonly logger = new Logger(ReviewsService.name);
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Product.name)
    private readonly products: Model<ProductDocument>,
    @InjectModel(Customer.name)
    private readonly customers: Model<CustomerDocument>,
    private readonly repository: ReviewRepository,
    private readonly storage: FirebaseStorageService,
  ) {}

  async create(
    dto: CreateReviewDto,
    user: AuthenticatedUser,
    files: ReviewUpload[] = [],
  ) {
    const productId = this.id(dto.product_id);
    const customerId = this.id(user.customerId);
    const uploaded = await this.upload(customerId, files);
    try {
      return await this.connection.transaction(async (session) => {
        const product = await this.products
          .findById(productId)
          .session(session)
          .exec();
        const customer = await this.customers
          .findById(customerId)
          .session(session)
          .exec();
        if (!product) throw new NotFoundException('Product not found');
        if (!customer || customer.firebaseUid !== user.firebaseUid)
          throw new ForbiddenException('Customer not found');
        const [review] = await this.repository.model.create(
          [
            {
              product_id: productId,
              customer_id: customerId,
              customer_name: customer.name,
              rating: dto.rating,
              comment: dto.comment.trim(),
              status: 'pending',
              images: uploaded.map((item) => item.url),
              image_paths: uploaded.map((item) => item.path),
            },
          ],
          { session },
        );
        if (!review) throw new Error('Review creation returned no document');
        await this.products
          .updateOne(
            { _id: productId },
            { $addToSet: { review_id: review._id } },
            { session },
          )
          .exec();
        await this.customers
          .updateOne(
            { _id: customerId },
            { $addToSet: { reviews: review._id } },
            { session },
          )
          .exec();
        // A pending review must never replace ratings already stored on an existing product.
        return this.response(review);
      });
    } catch (error) {
      await this.cleanup(uploaded.map((item) => item.path));
      if (this.isDuplicate(error))
        throw new ConflictException('You have already reviewed this product');
      throw error;
    }
  }

  async productReviews(productId: string, query: ReviewQueryDto) {
    const id = this.id(productId);
    if (!(await this.products.exists({ _id: id })))
      throw new NotFoundException('Product not found');
    const filter = { product_id: id, status: 'approved' as const };
    const [reviews, total] = await Promise.all([
      this.repository.model
        .find(filter)
        .select('product_id customer_name rating comment images createdAt')
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean()
        .exec(),
      this.repository.model.countDocuments(filter).exec(),
    ]);
    return { reviews, pagination: this.pagination(query, total) };
  }

  async mine(user: AuthenticatedUser, query: ReviewQueryDto) {
    const customerId = this.id(user.customerId);
    const filter = { customer_id: customerId };
    const [reviews, total] = await Promise.all([
      this.repository.model
        .find(filter)
        .select(
          'product_id customer_name rating comment images status createdAt updatedAt',
        )
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean()
        .exec(),
      this.repository.model.countDocuments(filter).exec(),
    ]);
    return { reviews, pagination: this.pagination(query, total) };
  }

  async update(
    reviewId: string,
    dto: UpdateReviewDto,
    user: AuthenticatedUser,
    files: ReviewUpload[] = [],
  ) {
    if (
      dto.rating === undefined &&
      dto.comment === undefined &&
      files.length === 0
    )
      throw new BadRequestException('Provide a rating, comment, or images');
    const id = this.id(reviewId);
    const customerId = this.id(user.customerId);
    const uploaded = await this.upload(customerId, files);
    let oldPaths: string[] = [];
    try {
      const result = await this.connection.transaction(async (session) => {
        const review = await this.repository.model
          .findById(id)
          .select('+image_paths')
          .session(session)
          .exec();
        if (!review) throw new NotFoundException('Review not found');
        await this.owner(review, user, session);
        const wasApproved = review.status === 'approved';
        if (dto.rating !== undefined) review.rating = dto.rating;
        if (dto.comment !== undefined) review.comment = dto.comment.trim();
        if (files.length) {
          oldPaths = review.image_paths ?? [];
          review.images = uploaded.map((item) => item.url);
          review.image_paths = uploaded.map((item) => item.path);
        }
        review.status = 'pending';
        await review.save({ session });
        if (wasApproved) await this.syncProduct(review.product_id, session);
        return this.response(review);
      });
      await this.cleanup(oldPaths);
      return result;
    } catch (error) {
      await this.cleanup(uploaded.map((item) => item.path));
      throw error;
    }
  }

  async remove(reviewId: string, user: AuthenticatedUser) {
    const id = this.id(reviewId);
    let paths: string[] = [];
    await this.connection.transaction(async (session) => {
      const review = await this.repository.model
        .findById(id)
        .select('+image_paths')
        .session(session)
        .exec();
      if (!review) throw new NotFoundException('Review not found');
      await this.owner(review, user, session);
      paths = review.image_paths ?? [];
      await this.repository.model.deleteOne({ _id: id }, { session }).exec();
      await this.products
        .updateOne(
          { _id: review.product_id },
          { $pull: { review_id: id } },
          { session },
        )
        .exec();
      await this.customers
        .updateOne(
          { _id: review.customer_id },
          { $pull: { reviews: id } },
          { session },
        )
        .exec();
      if (review.status === 'approved')
        await this.syncProduct(review.product_id, session);
    });
    await this.cleanup(paths);
    return { deleted: true, reviewId };
  }

  // Service-only moderation hook. Expose it when this backend gains a real admin guard.
  async moderate(
    reviewId: string,
    status: Extract<ReviewStatus, 'approved' | 'rejected'>,
  ) {
    const id = this.id(reviewId);
    return this.connection.transaction(async (session) => {
      const review = await this.repository.model
        .findById(id)
        .session(session)
        .exec();
      if (!review) throw new NotFoundException('Review not found');
      review.status = status;
      await review.save({ session });
      await this.syncProduct(review.product_id, session);
      return this.response(review);
    });
  }

  private async syncProduct(productId: Types.ObjectId, session: ClientSession) {
    const summary = await this.repository.approvedSummary(productId, session);
    await this.products
      .updateOne(
        { _id: productId },
        {
          $set: {
            'ratings.average': summary.average,
            'ratings.distribution': summary.distribution,
            reviewCount: summary.count,
          },
        },
        { session },
      )
      .exec();
  }

  private async owner(
    review: ReviewDocument,
    user: AuthenticatedUser,
    session: ClientSession,
  ) {
    if (!review.customer_id.equals(user.customerId))
      throw new ForbiddenException('Not your review');
    const customer = await this.customers
      .findById(user.customerId)
      .session(session)
      .exec();
    if (!customer || customer.firebaseUid !== user.firebaseUid)
      throw new ForbiddenException('Not your review');
  }

  private async upload(customerId: Types.ObjectId, files: ReviewUpload[]) {
    if (files.length > 5) throw new BadRequestException('Maximum 5 images');
    const uploaded: { url: string; path: string }[] = [];
    try {
      for (const file of files) {
        const ext = this.imageExtension(file);
        const path = `review_images/${customerId.toString()}/${randomUUID()}.${ext}`;
        const url = await this.storage.uploadFile(path, file.buffer, {
          contentType: file.mimetype,
        });
        uploaded.push({ url, path });
      }
      return uploaded;
    } catch (error) {
      await this.cleanup(uploaded.map((item) => item.path));
      throw error;
    }
  }

  private imageExtension(file: ReviewUpload) {
    if (
      !file?.buffer ||
      file.buffer.length > MAX_IMAGE_BYTES ||
      file.buffer.length === 0
    )
      throw new BadRequestException('Invalid image size');
    const b = file.buffer;
    if (
      file.mimetype === 'image/jpeg' &&
      b[0] === 0xff &&
      b[1] === 0xd8 &&
      b[2] === 0xff
    )
      return 'jpg';
    if (
      file.mimetype === 'image/png' &&
      b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    )
      return 'png';
    if (
      file.mimetype === 'image/gif' &&
      ['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString())
    )
      return 'gif';
    if (
      file.mimetype === 'image/webp' &&
      b.subarray(0, 4).toString() === 'RIFF' &&
      b.subarray(8, 12).toString() === 'WEBP'
    )
      return 'webp';
    throw new BadRequestException(
      'Only JPEG, PNG, GIF and WEBP images are allowed',
    );
  }

  private async cleanup(paths: string[]) {
    for (const path of paths) {
      try {
        await this.storage.deleteFile(path);
      } catch (error) {
        this.logger.warn(
          `Could not delete review image ${path}: ${String(error)}`,
        );
      }
    }
  }

  private id(value: string) {
    if (!Types.ObjectId.isValid(value))
      throw new BadRequestException('Invalid ID');
    return new Types.ObjectId(value);
  }

  private isDuplicate(error: unknown) {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    );
  }

  private pagination(query: ReviewQueryDto, total: number) {
    return {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    };
  }

  private response(review: ReviewDocument) {
    return {
      _id: review._id,
      product_id: review.product_id,
      customer_name: review.customer_name,
      rating: review.rating,
      comment: review.comment,
      images: review.images,
      status: review.status,
      createdAt: review.createdAt,
      updatedAt: review.updatedAt,
    };
  }
}
