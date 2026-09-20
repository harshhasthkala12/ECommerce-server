import { HttpStatus } from '@nestjs/common';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import type { PaymentAttemptResult } from '../interfaces/payment.interface';
import { PaymentAttemptState } from '../enums/payment-attempt-state.enum';
import type {
  InitiatePaymentResponseDto,
  PaymentStatusResponseDto,
} from '../dto/payment-status-response.dto';

export class PaymentMapper {
  static status(value: PaymentAttemptResult): PaymentStatusResponseDto {
    if (value.expireAt && !Number.isFinite(value.expireAt.getTime()))
      this.invalid();
    return {
      merchantOrderId: value.merchantOrderId,
      amount: value.amount,
      currency: value.currency,
      ...(value.expireAt ? { expireAt: value.expireAt.toISOString() } : {}),
      state: value.state,
      paymentStatus: value.paymentStatus,
    };
  }
  static initiate(value: PaymentAttemptResult): InitiatePaymentResponseDto {
    if (
      value.state !== PaymentAttemptState.PENDING ||
      !value.tokenUrl ||
      !value.expireAt
    )
      this.invalid();
    return {
      ...this.status(value),
      expireAt: value.expireAt.toISOString(),
      tokenUrl: value.tokenUrl,
    };
  }
  private static invalid(): never {
    throw new ApplicationException(
      'Payment response is unavailable',
      ERROR_CODES.PAYMENT_PERSISTENCE_CONFLICT,
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
