import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import type { TransformFnParams } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsDefined,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsPhoneNumber,
  IsString,
  IsUrl,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  ValidateIf,
} from 'class-validator';
import {
  MAX_ORDER_ITEMS,
  MAX_ORDER_QUANTITY,
  SPOTIFY_LINK_PATTERN,
  UPLOADED_IMAGE_URL_OPTIONS,
} from '../constants/order.constants';
import { PaymentMethod } from '../enums/order-status.enum';

// Counter global implicit String conversion for personalization; keep exact input.
function originalInput({ obj, key }: TransformFnParams): unknown {
  return (obj as Record<string, unknown>)[key];
}

export class CustomerDto {
  @ApiProperty() @IsString() @Length(1, 120) name!: string;
  @ApiProperty() @IsPhoneNumber() phone!: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
}
export class AddressDto {
  @ApiProperty() @IsString() @Length(1, 120) fullName!: string;
  @ApiProperty() @IsPhoneNumber() phone!: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
  @ApiProperty() @IsString() @Length(1, 200) addressLine1!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressLine2?: string;
  @ApiProperty() @IsString() @Length(1, 100) city!: string;
  @ApiProperty() @IsString() @Length(1, 100) state!: string;
  @ApiProperty()
  @IsString()
  @Matches(/^[A-Za-z0-9 -]{3,12}$/)
  postalCode!: string;
  @ApiProperty({ example: 'IN' })
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  country!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  landmark?: string;
}
export class OrderItemCustomizationDto {
  @ApiPropertyOptional({ example: 'Happy Birthday' })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(originalInput, { toClassOnly: true })
  @IsString()
  text?: string;

  @ApiPropertyOptional({
    example:
      'https://firebasestorage.googleapis.com/v0/b/example/o/custom.png?alt=media&token=download-token',
  })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(originalInput, { toClassOnly: true })
  @IsString({
    message: 'Image upload missing: provide an uploaded HTTPS image URL',
  })
  @IsUrl(UPLOADED_IMAGE_URL_OPTIONS, {
    message: 'Image upload missing: provide an uploaded HTTPS image URL',
  })
  image?: string;

  @ApiPropertyOptional({
    example: 'https://open.spotify.com/track/123456',
  })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(originalInput, { toClassOnly: true })
  @IsString()
  @Matches(SPOTIFY_LINK_PATTERN, { message: 'Invalid Spotify link' })
  @IsUrl(UPLOADED_IMAGE_URL_OPTIONS, { message: 'Invalid Spotify link' })
  spotifyLink?: string;
}
export class CreateOrderItemDto {
  @ApiProperty({
    description: 'Permanent globally unique catalog variant SKU',
    example: 'HHK-267-001',
  })
  @Transform(originalInput, { toClassOnly: true })
  @IsString()
  @Length(1, 120)
  @Matches(/^\S+$/, { message: 'variantSku must not contain whitespace' })
  variantSku!: string;
  @ApiProperty({ minimum: 1, maximum: MAX_ORDER_QUANTITY })
  @IsInt()
  @Min(1)
  @Max(MAX_ORDER_QUANTITY)
  quantity!: number;

  @ApiPropertyOptional({ type: OrderItemCustomizationDto })
  @ValidateNested()
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsObject()
  @Type(() => OrderItemCustomizationDto)
  customization?: OrderItemCustomizationDto;
}
export class CreateOrderDto {
  @ApiPropertyOptional({
    description: 'Exact case-sensitive title of the applied discount',
  })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(originalInput, { toClassOnly: true })
  @IsString()
  @Length(1, 200)
  discountCode?: string;

  @ApiPropertyOptional({
    description: 'Server-issued quote from POST /orders/validate-discount',
  })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(originalInput, { toClassOnly: true })
  @IsString()
  @MaxLength(100)
  discountQuote?: string;
  @ApiProperty({ type: CustomerDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => CustomerDto)
  customer!: CustomerDto;
  @ApiProperty({ type: AddressDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => AddressDto)
  shipping!: AddressDto;
  @ApiPropertyOptional({ type: AddressDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AddressDto)
  billing?: AddressDto;
  @ApiProperty({ type: [CreateOrderItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ORDER_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => CreateOrderItemDto)
  items!: CreateOrderItemDto[];
  @ApiPropertyOptional({
    enum: PaymentMethod,
    default: PaymentMethod.COD,
    description:
      'UPI pays the full amount online through PhonePe. Partial COD charges 30% online through PhonePe and collects the remaining 70% on delivery.',
  })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsEnum(PaymentMethod)
  paymentMethod: PaymentMethod = PaymentMethod.COD;
  // Unknown client totals/prices are rejected by the global whitelist pipe.
  @ApiPropertyOptional() @IsOptional() @IsObject() metadata?: Record<
    string,
    unknown
  >;
}
