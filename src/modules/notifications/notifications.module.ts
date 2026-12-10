import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Order, OrderSchema } from '../orders/schemas/order.schema';
import { EmailOutboxRepository } from './repositories/email-outbox.repository';
import { EmailOutbox, EmailOutboxSchema } from './schemas/email-outbox.schema';
import { OrderEmailService } from './services/order-email.service';
import { SmtpMailerService } from './services/smtp-mailer.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: EmailOutbox.name, schema: EmailOutboxSchema },
      { name: Order.name, schema: OrderSchema },
    ]),
  ],
  providers: [EmailOutboxRepository, SmtpMailerService, OrderEmailService],
  exports: [OrderEmailService],
})
export class NotificationsModule {}
