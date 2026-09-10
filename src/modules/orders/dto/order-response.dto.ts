import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class OrderItemCustomizationResponseDto {
  @ApiPropertyOptional({ example: 'Happy Birthday' })
  text?: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['https://firebasestorage.googleapis.com/v0/b/example/custom.png'],
  })
  images?: string[];

  @ApiPropertyOptional({
    example: 'https://open.spotify.com/track/123456',
  })
  spotifyLink?: string;
}

export class OrderItemResponseDto {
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
  @ApiPropertyOptional({ type: OrderItemCustomizationResponseDto })
  customization?: OrderItemCustomizationResponseDto;
}

export class OrderResponseDto {
  @ApiProperty() orderNumber!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ type: [OrderItemResponseDto] })
  items!: OrderItemResponseDto[];
  @ApiProperty() pricing!: unknown;
  @ApiProperty() shipping!: unknown;
  @ApiProperty() payment!: unknown;
  @ApiProperty() timeline!: unknown[];
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class CreateOrderResponseDto {
  @ApiProperty({ type: OrderResponseDto }) order!: OrderResponseDto;
  @ApiProperty({ description: 'Returned only by POST; persist securely.' })
  accessToken!: string;
}
