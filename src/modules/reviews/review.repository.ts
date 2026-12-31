import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { Review, ReviewDocument } from './schemas/review.schema';
import { calculateApprovedRating } from './approved-rating';

@Injectable()
export class ReviewRepository {
  constructor(
    @InjectModel(Review.name) readonly model: Model<ReviewDocument>,
  ) {}

  async approvedRating(productId: Types.ObjectId, session: ClientSession) {
    return calculateApprovedRating(this.model, productId, session);
  }
}
