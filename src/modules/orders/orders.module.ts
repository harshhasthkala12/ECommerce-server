import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Product, ProductSchema } from '../product/schemas/product.schema';
import { OrderController } from './controllers/order.controller';
import { OrderRepository } from './repositories/order.repository';
import { Order, OrderSchema } from './schemas/order.schema';
import { OrderAccessService } from './services/order-access.service';
import { OrderService } from './services/order.service';
import { OrderDiscountService } from './services/order-discount.service';
import { CustomersModule } from '../customers/customers.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrderClaimService } from './services/order-claim.service';
@Module({
  imports: [
    CustomersModule,
    NotificationsModule,
    MongooseModule.forFeature([
      { name: Order.name, schema: OrderSchema },
      { name: Product.name, schema: ProductSchema },
    ]),
  ],
  controllers: [OrderController],
  providers: [
    OrderRepository,
    OrderAccessService,
    OrderDiscountService,
    OrderClaimService,
    OrderService,
  ],
  exports: [OrderClaimService, OrderService],
})
export class OrdersModule {}
