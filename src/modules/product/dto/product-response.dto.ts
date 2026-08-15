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
  @ApiProperty()
  sku!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  attributes!: Record<string, string>;

  @ApiPropertyOptional({ minimum: 0 })
  price?: number;

  @ApiPropertyOptional({ minimum: 0 })
  compareAtPrice?: number;

  @ApiPropertyOptional()
  imageUrl?: string;

  @ApiProperty()
  isActive!: boolean;
}

export class ProductAttributeResponseDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({ type: [String] })
  values!: string[];
}

export class ProductSpecificationResponseDto {
  @ApiProperty()
  name!: string;

  @ApiProperty()
  value!: string;

  @ApiPropertyOptional()
  group?: string;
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

  @ApiProperty({ type: [ProductSpecificationResponseDto] })
  specifications!: ProductSpecificationResponseDto[];

  @ApiProperty({ minimum: 0 })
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
