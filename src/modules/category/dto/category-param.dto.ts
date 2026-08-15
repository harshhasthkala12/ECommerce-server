import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';
import { CATEGORY_VALIDATION } from '../validation/category.validation';

export class CategorySlugParamDto {
  @ApiProperty({ example: 'mens-shoes' })
  @IsString()
  @MaxLength(CATEGORY_VALIDATION.SLUG_MAX_LENGTH)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i, {
    message: 'slug must contain only letters, numbers, and hyphens',
  })
  slug!: string;
}
