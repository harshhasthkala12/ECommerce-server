import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { OrdersModule } from '../orders/orders.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PhonePeClientService } from './phonepe-client.service';
import { PaymentService } from './payment.service';
import { PaymentOperationsService } from './operations/payment-operations.service';
import { PhonePeTokenService } from './phonepe-token.service';
import { PhonePeSignatureService } from './phonepe-signature.service';
import { PaymentController } from './controllers/payment.controller';
import { PhonePeWebhookController } from './controllers/phonepe-webhook.controller';
import { AdminPaymentController } from './controllers/admin-payment.controller';
import { PHONEPE_WEBHOOK_KEY_LOOKUP } from './interfaces/phonepe-webhook-key.interface';
import type { PhonePeConfig } from './interfaces/phonepe.interface';
import type { PhonePeWebhookKeyLookup } from './interfaces/phonepe-webhook-key.interface';
import { PaymentRepository } from './repositories/payment.repository';
import { WebhookEventRepository } from './repositories/webhook-event.repository';
import { Payment, PaymentSchema } from './schemas/payment.schema';
import {
  WebhookEvent,
  WebhookEventSchema,
} from './schemas/webhook-event.schema';

@Module({
  imports: [
    OrdersModule,
    NotificationsModule,
    MongooseModule.forFeature([
      { name: Payment.name, schema: PaymentSchema },
      { name: WebhookEvent.name, schema: WebhookEventSchema },
    ]),
  ],
  providers: [
    PaymentService,
    PaymentOperationsService,
    PaymentRepository,
    WebhookEventRepository,
    PhonePeTokenService,
    PhonePeClientService,
    PhonePeSignatureService,
    {
      provide: PHONEPE_WEBHOOK_KEY_LOOKUP,
      inject: [ConfigService],
      useFactory: (config: ConfigService): PhonePeWebhookKeyLookup => {
        const webhook = config.getOrThrow<PhonePeConfig>('phonepe').webhook;
        return {
          getSecret: (keyId: string) =>
            keyId === webhook.keyId ? webhook.secret : undefined,
        };
      },
    },
  ],
  controllers: [
    PaymentController,
    PhonePeWebhookController,
    AdminPaymentController,
  ],
  exports: [
    PaymentService,
    PaymentOperationsService,
    PhonePeClientService,
    PhonePeSignatureService,
  ],
})
export class PaymentsModule {}
