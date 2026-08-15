import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';
import { PRODUCT_VALIDATION } from '../validation/product.validation';

export class ProductSlugParamDto {
  @ApiProperty({ example: 'wireless-headphones' })
  @IsString()
  @MaxLength(PRODUCT_VALIDATION.SLUG_MAX_LENGTH)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'slug must be a lowercase URL-safe slug',
  })
  slug!: string;
}
