import { ApiProperty } from '@nestjs/swagger';
import { IsMongoId } from 'class-validator';

export class WishlistProductParamDto {
  @ApiProperty({ description: 'Product ObjectId' })
  @IsMongoId()
  productId!: string;
}
