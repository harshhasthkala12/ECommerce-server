import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ProductResponseDto } from '../../product/dto/product-response.dto';

export class CategoryImageResponseDto {
  @ApiProperty()
  url!: string;

  @ApiPropertyOptional()
  altText?: string;
}

export class CategorySeoResponseDto {
  @ApiPropertyOptional()
  title?: string;

  @ApiPropertyOptional()
  description?: string;

  @ApiProperty({ type: [String] })
  keywords!: string[];

  @ApiPropertyOptional()
  canonicalUrl?: string;
}

export class CategoryResponseDto {
  @ApiProperty()
  _id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiPropertyOptional()
  description?: string;

  @ApiPropertyOptional({ type: CategoryImageResponseDto })
  image?: CategoryImageResponseDto;

  @ApiProperty({ type: CategorySeoResponseDto })
  seo!: CategorySeoResponseDto;

  @ApiPropertyOptional({ nullable: true })
  parent?: string | null;

  @ApiProperty({ type: [String] })
  ancestors!: string[];

  @ApiProperty({ minimum: 0 })
  level!: number;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class CategoryTreeResponseDto extends CategoryResponseDto {
  @ApiProperty({ type: () => [CategoryTreeResponseDto] })
  children!: CategoryTreeResponseDto[];
}

export class PaginationMetaResponseDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 42 })
  totalItems!: number;

  @ApiProperty({ example: 3 })
  totalPages!: number;

  @ApiProperty({ example: true })
  hasNextPage!: boolean;

  @ApiProperty({ example: false })
  hasPreviousPage!: boolean;
}

export class PaginatedCategoryProductsResponseDto {
  @ApiProperty({ type: [ProductResponseDto] })
  items!: ProductResponseDto[];

  @ApiProperty({ type: PaginationMetaResponseDto })
  meta!: PaginationMetaResponseDto;
}

export class CategoryListApiResponseDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiProperty({ example: '2026-08-05T12:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ type: [CategoryResponseDto] })
  data!: CategoryResponseDto[];
}

export class CategoryTreeApiResponseDto extends CategoryListApiResponseDto {
  @ApiProperty({ type: [CategoryTreeResponseDto] })
  declare data: CategoryTreeResponseDto[];
}

export class CategoryDetailApiResponseDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiProperty({ example: '2026-08-05T12:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ type: CategoryResponseDto })
  data!: CategoryResponseDto;
}

export class CategoryProductsApiResponseDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiProperty({ example: '2026-08-05T12:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ type: PaginatedCategoryProductsResponseDto })
  data!: PaginatedCategoryProductsResponseDto;
}

export class CategoryErrorResponseDto {
  @ApiProperty({ example: false })
  success!: boolean;

  @ApiProperty({ example: '2026-08-05T12:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ example: '/categories/unknown' })
  path!: string;

  @ApiProperty({ example: 404 })
  statusCode!: number;

  @ApiProperty({
    example: 'Category not found',
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
  })
  message!: string | string[];

  @ApiProperty({ example: 'CATEGORY_NOT_FOUND' })
  errorCode!: string;
}
