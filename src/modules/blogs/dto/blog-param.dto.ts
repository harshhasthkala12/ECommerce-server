import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';

export class BlogSlugParamDto {
  @ApiProperty({ example: 'thoughtful-wedding-gift-ideas' })
  @IsString()
  @MaxLength(220)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'slug must be a lowercase URL-safe slug',
  })
  slug!: string;
}
