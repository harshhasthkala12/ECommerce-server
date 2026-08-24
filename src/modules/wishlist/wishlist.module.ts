import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ProductModule } from '../product/product.module';
import { WishlistController } from './controllers/wishlist.controller';
import { WishlistRepository } from './repositories/wishlist.repository';
import { Wishlist, WishlistSchema } from './schemas/wishlist.schema';
import { WishlistService } from './services/wishlist.service';

@Module({
  imports: [
    ProductModule,
    MongooseModule.forFeature([
      { name: Wishlist.name, schema: WishlistSchema },
    ]),
  ],
  controllers: [WishlistController],
  providers: [WishlistRepository, WishlistService],
})
export class WishlistModule {}
