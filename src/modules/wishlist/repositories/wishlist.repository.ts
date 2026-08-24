import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Wishlist, WishlistDocument } from '../schemas/wishlist.schema';

@Injectable()
export class WishlistRepository {
  constructor(
    @InjectModel(Wishlist.name)
    private readonly model: Model<WishlistDocument>,
  ) {}

  findByCustomer(customerId: string): Promise<WishlistDocument | null> {
    return this.model
      .findOne({ customer: new Types.ObjectId(customerId) })
      .exec();
  }

  findOrCreate(customerId: string): Promise<WishlistDocument> {
    return this.model
      .findOneAndUpdate(
        { customer: new Types.ObjectId(customerId) },
        {
          $setOnInsert: {
            customer: new Types.ObjectId(customerId),
            products: [],
          },
        },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      )
      .exec();
  }

  async addProduct(customerId: string, productId: string): Promise<void> {
    await this.model
      .updateOne(
        { customer: new Types.ObjectId(customerId) },
        { $addToSet: { products: new Types.ObjectId(productId) } },
        { upsert: true },
      )
      .exec();
  }

  async removeProduct(customerId: string, productId: string): Promise<void> {
    await this.model
      .updateOne(
        { customer: new Types.ObjectId(customerId) },
        { $pull: { products: new Types.ObjectId(productId) } },
      )
      .exec();
  }
}
