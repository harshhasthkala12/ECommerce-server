import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { Review, ReviewDocument } from './schemas/review.schema';

@Injectable()
export class ReviewRepository {
  constructor(
    @InjectModel(Review.name) readonly model: Model<ReviewDocument>,
  ) {}

  async approvedSummary(productId: Types.ObjectId, session: ClientSession) {
    const groups = await this.model
      .aggregate<{ _id: number; count: number }>([
        { $match: { product_id: productId, status: 'approved' } },
        { $group: { _id: '$rating', count: { $sum: 1 } } },
      ])
      .session(session)
      .exec();
    const distribution: Record<string, number> = {
      '1': 0,
      '2': 0,
      '3': 0,
      '4': 0,
      '5': 0,
    };
    let total = 0;
    let sum = 0;
    for (const group of groups) {
      distribution[String(group._id)] = group.count;
      total += group.count;
      sum += group._id * group.count;
    }
    return {
      average: total ? Math.round((sum / total) * 10) / 10 : 0,
      distribution,
      count: total,
    };
  }
}
