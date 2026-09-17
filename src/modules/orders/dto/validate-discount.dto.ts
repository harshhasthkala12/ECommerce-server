import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import type { TransformFnParams } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsString,
  IsUUID,
  Length,
  ValidateNested,
} from 'class-validator';
import { CreateOrderItemDto } from './create-order.dto';
import { MAX_ORDER_ITEMS } from '../constants/order.constants';

export class ValidateDiscountDto {
  @ApiProperty({
    example: 'TEAMHHK3176',
    description: 'Exact case-sensitive discount title',
  })
  @Transform(
    ({ obj, key }: TransformFnParams) => (obj as Record<string, unknown>)[key],
  )
  @IsString()
  @Length(1, 200)
  discountCode!: string;

  @ApiProperty({
    description: 'Client-generated checkout UUID; retain through retries',
  })
  @IsUUID('4')
  checkoutSessionId!: string;

  @ApiProperty({ type: [CreateOrderItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ORDER_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => CreateOrderItemDto)
  items!: CreateOrderItemDto[];
}
