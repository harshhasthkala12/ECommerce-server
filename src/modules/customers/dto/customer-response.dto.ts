import { ApiProperty } from '@nestjs/swagger';

export class CustomerResponseDto {
  @ApiProperty({ example: 'Customer' })
  name!: string;

  @ApiProperty({ example: '+919876543210' })
  phone!: string;
}
