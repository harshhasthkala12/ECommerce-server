import type { NestExpressApplication } from '@nestjs/platform-express';
import { PAYMENT_JSON_BODY_LIMIT_BYTES } from '../constants/payment.constants';

/** Requires rawBody: true; webhook verification uses the parser-retained Buffer. */
export function configurePaymentBodyParser(app: NestExpressApplication): void {
  app.useBodyParser('json', { limit: PAYMENT_JSON_BODY_LIMIT_BYTES });
}
