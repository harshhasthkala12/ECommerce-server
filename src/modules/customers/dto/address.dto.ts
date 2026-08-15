import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { normalizePhone } from './customer.dto';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;
const upper = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;
const phone = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizePhone(value) : value;

export class CreateAddressDto {
  @ApiProperty({ example: 'Home' })
  @Transform(trim)
  @IsString()
  @Length(1, 50)
  label!: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 120) fullName!: string;
  @ApiProperty({ example: '+919876543210' })
  @Transform(phone)
  @Matches(/^\+?[1-9]\d{6,14}$/)
  phone!: string;
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Length(1, 200)
  addressLine1!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  addressLine2?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  landmark?: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 100) city!: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 100) state!: string;
  @ApiProperty()
  @Transform(trim)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 -]{1,10}[A-Za-z0-9]$/)
  postalCode!: string;
  @ApiProperty({ example: 'IN' })
  @Transform(upper)
  @Matches(/^[A-Z]{2}$/)
  country!: string;
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isDefault = false;
}

export class UpdateAddressDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 50)
  label?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  fullName?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(phone)
  @Matches(/^\+?[1-9]\d{6,14}$/)
  phone?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 200)
  addressLine1?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  addressLine2?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  landmark?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  city?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  state?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 -]{1,10}[A-Za-z0-9]$/)
  postalCode?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(upper)
  @Matches(/^[A-Z]{2}$/)
  country?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
}
