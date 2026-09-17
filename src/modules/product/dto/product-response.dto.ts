import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ProductImageResponseDto {
  @ApiProperty()
  url!: string;

  @ApiPropertyOptional()
  altText?: string;

  @ApiProperty({ minimum: 0 })
  position!: number;
}

export class ProductVariantResponseDto {
  @ApiProperty({ description: 'Persistent MongoDB variant ID for checkout' })
  _id!: string;
  @ApiProperty()
  sku!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  attributes!: Record<string, string>;

  @ApiProperty({ minimum: 0, description: 'Price in INR rupees' })
  price!: number;

  @ApiPropertyOptional()
  imageUrl?: string;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ default: true })
  isAvailable!: boolean;
}

export class ProductAttributeResponseDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({ type: [String] })
  values!: string[];
}

export class ProductCustomizationResponseDto {
  @ApiProperty({ default: false })
  text!: boolean;

  @ApiProperty({ default: false })
  images!: boolean;

  @ApiProperty({ default: false })
  spotifyLink!: boolean;
}

export class ProductSeoResponseDto {
  @ApiPropertyOptional()
  title?: string;

  @ApiPropertyOptional()
  description?: string;

  @ApiProperty({ type: [String] })
  keywords!: string[];

  @ApiPropertyOptional()
  canonicalUrl?: string;
}

export class ProductRatingResponseDto {
  @ApiProperty({ minimum: 0, maximum: 5 })
  average!: number;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  distribution!: Record<string, number>;
}

export class ProductResponseDto {
  @ApiProperty()
  _id!: string;

  @ApiProperty({ pattern: '^[A-Za-z0-9]{10}$', example: 'AbC123xyz0' })
  productId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiPropertyOptional()
  shortDescription?: string;

  @ApiPropertyOptional()
  longDescription?: string;

  @ApiProperty()
  category!: string;

  @ApiProperty({ type: [ProductImageResponseDto] })
  images!: ProductImageResponseDto[];

  @ApiProperty({ type: [ProductVariantResponseDto] })
  variants!: ProductVariantResponseDto[];

  @ApiProperty({ type: [ProductAttributeResponseDto] })
  attributes!: ProductAttributeResponseDto[];

  @ApiProperty({ type: ProductCustomizationResponseDto })
  customization!: ProductCustomizationResponseDto;

  @ApiProperty({
    minimum: 0,
    type: Number,
    example: 1499,
    description:
      'Catalog base price in INR rupees; not used by variant-first checkout',
  })
  pricing!: number;

  @ApiProperty({ type: ProductSeoResponseDto })
  seo!: ProductSeoResponseDto;

  @ApiProperty({ type: [String] })
  tags!: string[];

  @ApiProperty({ type: ProductRatingResponseDto })
  ratings!: ProductRatingResponseDto;

  @ApiProperty({ minimum: 0 })
  reviewCount!: number;

  @ApiProperty()
  isAvailable!: boolean;

  @ApiProperty()
  isFeatured!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class ProductPaginationResponseDto {
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
}

export class ProductListDataResponseDto {
  @ApiProperty({ type: [ProductResponseDto] }) products!: ProductResponseDto[];
  @ApiProperty({ type: ProductPaginationResponseDto })
  pagination!: ProductPaginationResponseDto;
}

export class ProductListApiResponseDto {
  @ApiProperty({ example: true }) success!: true;
  @ApiProperty({ example: '2026-08-23T12:00:00.000Z' }) timestamp!: string;
  @ApiProperty({ type: ProductListDataResponseDto })
  data!: ProductListDataResponseDto;
}

export class ProductApiResponseDto {
  @ApiProperty({ example: true }) success!: true;
  @ApiProperty({ example: '2026-08-23T12:00:00.000Z' }) timestamp!: string;
  @ApiProperty({ type: ProductResponseDto }) data!: ProductResponseDto;
}

export class ProductArrayApiResponseDto {
  @ApiProperty({ example: true }) success!: true;
  @ApiProperty({ example: '2026-08-23T12:00:00.000Z' }) timestamp!: string;
  @ApiProperty({ type: [ProductResponseDto] }) data!: ProductResponseDto[];
}

export class ProductErrorResponseDto {
  @ApiProperty({ example: false }) success!: false;
  @ApiProperty({ example: '2026-08-23T12:00:00.000Z' }) timestamp!: string;
  @ApiProperty({
    example: { code: 'PRODUCT_NOT_FOUND', message: 'Product not found' },
  })
  error!: { code: string; message: string };
}
