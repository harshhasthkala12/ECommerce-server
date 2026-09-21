import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentAttemptState } from '../enums/payment-attempt-state.enum';
import { PaymentStatus } from '../../orders/enums/order-status.enum';

/** Inner data only; ResponseInterceptor supplies the existing outer envelope. */
export class PaymentStatusResponseDto {
  @ApiProperty({ example: 'ORD-20260918-000000000001-1' })
  merchantOrderId!: string;
  @ApiProperty({
    description: 'Integer INR paise; Order totals remain rupees.',
    example: 63900,
  })
  amount!: number;
  @ApiProperty({ enum: ['INR'] }) currency!: 'INR';
  @ApiPropertyOptional({ type: String, format: 'date-time' }) expireAt?: string;
  @ApiProperty({ enum: PaymentAttemptState }) state!: PaymentAttemptState;
  @ApiProperty({
    enum: PaymentStatus,
    description:
      'Canonical Order payment status. Partial COD becomes partially_paid after the 30% online charge succeeds.',
  })
  paymentStatus!: PaymentStatus;
}
export class InitiatePaymentResponseDto extends PaymentStatusResponseDto {
  @ApiProperty({ type: String, format: 'date-time', required: true })
  declare expireAt: string;
  @ApiProperty({ description: 'Temporary private checkout URL. Never log it.' })
  tokenUrl!: string;
}
export class WebhookAcknowledgementDto {
  @ApiProperty({
    example: true,
    description: 'Durable receipt; reconciliation may be pending.',
  })
  received!: true;
}
