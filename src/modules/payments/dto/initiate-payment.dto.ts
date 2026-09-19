import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';
import { ORDER_NUMBER_PATTERN } from '../constants/payment.constants';

export class InitiatePaymentDto {
  @ApiProperty({
    example: 'ORD-20260918-000000000001',
    description: 'Persisted Order number; amounts cannot be supplied.',
  })
  @IsString()
  @Matches(ORDER_NUMBER_PATTERN)
  orderNumber!: string;
}
export class PaymentOrderNumberParamDto extends InitiatePaymentDto {}
