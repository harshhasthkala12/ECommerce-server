import { ClientSession, Model, Types } from 'mongoose';
import { ReviewDocument } from './schemas/review.schema';

/** The shared reviews collection is the source of truth for product ratings. */
export async function calculateApprovedRating(
  reviews: Model<ReviewDocument>,
  productId: Types.ObjectId,
  session: ClientSession,
): Promise<number> {
  const groups = await reviews
    .aggregate<{ average: number }>([
      { $match: { product_id: productId, status: 'approved' } },
      { $group: { _id: null, average: { $avg: '$rating' } } },
    ])
    .session(session)
    .exec();
  return Math.round((groups[0]?.average ?? 0) * 10) / 10;
}
