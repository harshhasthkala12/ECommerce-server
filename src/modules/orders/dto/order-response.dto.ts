import { ApiProperty } from '@nestjs/swagger';
export class CreateOrderResponseDto {
  @ApiProperty() order!: unknown;
  @ApiProperty({ description: 'Returned only by POST; persist securely.' })
  accessToken!: string;
}
export class OrderResponseDto {
  @ApiProperty() orderNumber!: string;
  @ApiProperty() status!: string;
  @ApiProperty() items!: unknown[];
  @ApiProperty() pricing!: unknown;
  @ApiProperty() shipping!: unknown;
  @ApiProperty() payment!: unknown;
  @ApiProperty() timeline!: unknown[];
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}
