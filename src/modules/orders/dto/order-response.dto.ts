import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
  OmitType,
} from '@nestjs/swagger';
import { AddressDto } from './create-order.dto';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../enums/order-status.enum';

export class OrderItemCustomizationResponseDto {
  @ApiPropertyOptional() text?: string;
  @ApiPropertyOptional({
    description: 'Uploaded image URL, preserved verbatim',
  })
  image?: string;
  @ApiPropertyOptional() spotifyLink?: string;
}

export class OrderVariantSnapshotResponseDto {
  @ApiProperty({ example: 'HHK-267-001' }) sku!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ description: 'Captured unit price in integer INR paise' })
  price!: number;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  attributes!: Record<string, string>;
  @ApiPropertyOptional({
    description: 'Only present if the selected variant has an image',
  })
  imageUrl?: string;
}

/** Historical ID snapshots only; new orders always return SKU snapshots. */
export class LegacyOrderVariantSnapshotResponseDto extends OmitType(
  OrderVariantSnapshotResponseDto,
  ['sku'] as const,
) {
  @ApiProperty({
    deprecated: true,
    description: 'Historical identifier; never accepted by checkout',
  })
  variantId!: string;
}

@ApiExtraModels(
  OrderVariantSnapshotResponseDto,
  LegacyOrderVariantSnapshotResponseDto,
)
export class OrderItemResponseDto {
  @ApiProperty({
    oneOf: [
      { $ref: getSchemaPath(OrderVariantSnapshotResponseDto) },
      { $ref: getSchemaPath(LegacyOrderVariantSnapshotResponseDto) },
    ],
  })
  variantSnapshot!:
    OrderVariantSnapshotResponseDto | LegacyOrderVariantSnapshotResponseDto;
  @ApiProperty() quantity!: number;
  @ApiProperty({ description: 'Line total in integer INR paise' })
  subtotal!: number;
  @ApiPropertyOptional({ type: OrderItemCustomizationResponseDto })
  customization?: OrderItemCustomizationResponseDto;
}

export class LegacyOrderItemCustomizationResponseDto {
  @ApiPropertyOptional() text?: string;
  @ApiPropertyOptional({ type: [String] }) images?: string[];
  @ApiPropertyOptional() spotifyLink?: string;
}

/** Existing historical records only; no new requests create this shape. */
export class LegacyOrderItemResponseDto {
  @ApiProperty() productId!: string;
  @ApiPropertyOptional() variantId?: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional() slug?: string;
  @ApiPropertyOptional() imageUrl?: string;
  @ApiProperty() quantity!: number;
  @ApiProperty() unitPrice!: number;
  @ApiProperty() subtotal!: number;
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  attributes?: Record<string, string>;
  @ApiPropertyOptional({ type: LegacyOrderItemCustomizationResponseDto })
  customization?: LegacyOrderItemCustomizationResponseDto;
}

export class OrderPricingResponseDto {
  @ApiProperty({ enum: ['INR'] }) currency!: 'INR';
  @ApiProperty({ description: 'Integer INR paise' }) subtotal!: number;
  @ApiProperty({ description: 'Integer INR paise' }) shippingFee!: number;
  @ApiProperty({ description: 'Integer INR paise' }) discount!: number;
  @ApiProperty({
    description: 'subtotal + shippingFee - discount, integer INR paise',
  })
  grandTotal!: number;
}
export class OrderPaymentResponseDto {
  @ApiProperty({ enum: PaymentMethod }) method!: PaymentMethod;
  @ApiProperty({ enum: PaymentStatus }) status!: PaymentStatus;
}
export class OrderTimelineResponseDto {
  @ApiProperty({ enum: OrderStatus }) status!: OrderStatus;
  @ApiProperty() timestamp!: Date;
}

@ApiExtraModels(OrderItemResponseDto, LegacyOrderItemResponseDto)
export class OrderResponseDto {
  @ApiProperty() orderNumber!: string;
  @ApiProperty({ enum: OrderStatus }) status!: OrderStatus;
  @ApiProperty({
    type: 'array',
    items: {
      oneOf: [
        { $ref: getSchemaPath(OrderItemResponseDto) },
        { $ref: getSchemaPath(LegacyOrderItemResponseDto) },
      ],
    },
    description: 'New variant snapshots or unchanged historical flat snapshots',
  })
  items!: Array<OrderItemResponseDto | LegacyOrderItemResponseDto>;
  @ApiProperty({ type: OrderPricingResponseDto })
  pricing!: OrderPricingResponseDto;
  @ApiProperty({ type: AddressDto }) shipping!: AddressDto;
  @ApiProperty({ type: AddressDto }) billing!: AddressDto;
  @ApiProperty({ type: OrderPaymentResponseDto })
  payment!: OrderPaymentResponseDto;
  @ApiProperty({ type: [OrderTimelineResponseDto] })
  timeline!: OrderTimelineResponseDto[];
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class CreateOrderResponseDto {
  @ApiProperty({ type: OrderResponseDto }) order!: OrderResponseDto;
  @ApiProperty({
    description: 'Returned by POST, including replay; persist securely.',
  })
  accessToken!: string;
}

export class OrderPaginationMetaResponseDto {
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() totalItems!: number;
  @ApiProperty() totalPages!: number;
  @ApiProperty() hasNextPage!: boolean;
  @ApiProperty() hasPreviousPage!: boolean;
}
export class OrderListResponseDto {
  @ApiProperty({ type: [OrderResponseDto] }) items!: OrderResponseDto[];
  @ApiProperty({ type: OrderPaginationMetaResponseDto })
  meta!: OrderPaginationMetaResponseDto;
}
class OrderSuccessEnvelopeDto {
  @ApiProperty({ example: true }) success!: true;
  @ApiProperty() timestamp!: string;
}
export class CreateOrderApiResponseDto extends OrderSuccessEnvelopeDto {
  @ApiProperty({ type: CreateOrderResponseDto }) data!: CreateOrderResponseDto;
}
export class OrderApiResponseDto extends OrderSuccessEnvelopeDto {
  @ApiProperty({ type: OrderResponseDto }) data!: OrderResponseDto;
}
export class OrderListApiResponseDto extends OrderSuccessEnvelopeDto {
  @ApiProperty({ type: OrderListResponseDto }) data!: OrderListResponseDto;
}
export class OrderHistoryApiResponseDto extends OrderSuccessEnvelopeDto {
  @ApiProperty({ type: [OrderResponseDto] }) data!: OrderResponseDto[];
}
export class OrderErrorResponseDto {
  @ApiProperty({ example: false }) success!: false;
  @ApiProperty() timestamp!: string;
  @ApiProperty() path!: string;
  @ApiProperty() statusCode!: number;
  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
  })
  message!: string | string[];
  @ApiProperty() errorCode!: string;
}
