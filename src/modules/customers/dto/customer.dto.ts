import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsMongoId,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;
const email = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;
export const normalizePhone = (value: string): string =>
  value.trim().replace(/[\s().-]/g, '');
const phone = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizePhone(value) : value;

export class CreateCustomerDto {
  @ApiProperty({ example: 'Asha Rao', minLength: 1, maxLength: 120 })
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  name!: string;

  @ApiPropertyOptional({ example: 'asha@example.com' })
  @IsOptional()
  @Transform(email)
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ example: '+919876543210' })
  @IsOptional()
  @Transform(phone)
  @IsString()
  @Matches(/^\+?[1-9]\d{6,14}$/, {
    message: 'phone must be a valid normalized phone number',
  })
  phone?: string;
}

export class UpdateCustomerDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 120 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(email)
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(phone)
  @IsString()
  @Matches(/^\+?[1-9]\d{6,14}$/, {
    message: 'phone must be a valid normalized phone number',
  })
  phone?: string;
}

export class CustomerIdParamDto {
  @ApiProperty()
  @IsMongoId()
  id!: string;
}

export class CustomerAddressParamDto {
  @ApiProperty()
  @IsMongoId()
  customerId!: string;

  @ApiProperty()
  @IsMongoId()
  addressId!: string;
}

export class CustomerAddressListParamDto {
  @ApiProperty()
  @IsMongoId()
  customerId!: string;
}
