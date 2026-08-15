import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { PaginationDto } from '../../../shared/dto/pagination.dto';
import { OrderStatus } from '../enums/order-status.enum';
export enum OrderSort {
  NEWEST = 'newest',
  OLDEST = 'oldest',
}
export class OrderQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: OrderStatus })
  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;
  @ApiPropertyOptional({ enum: OrderSort, default: OrderSort.NEWEST })
  @IsOptional()
  @IsEnum(OrderSort)
  sort: OrderSort = OrderSort.NEWEST;
}
