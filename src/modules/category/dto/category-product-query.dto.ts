import { OmitType } from '@nestjs/swagger';
import { ProductQueryDto } from '../../product/dto/product-query.dto';

export class CategoryProductQueryDto extends OmitType(ProductQueryDto, [
  'category',
] as const) {}
